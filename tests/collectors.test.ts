import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AntigravityCollector, ClaudeCodeCollector, OpenAICodexCollector } from "../src/collectors/index.js";
import { PollingScheduler, SnapshotStore } from "../src/core/index.js";
import { ProviderRegistry } from "../src/domain/index.js";
import { buildOverviewSvg } from "../src/renderer/index.js";

const now = new Date("2026-04-10T12:00:00Z");
const secret = "fixture-secret";
let dir: string;
let auth: string;
let file: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "quota-spec05-"));
  auth = join(dir, "credentials.json");
  file = join(dir, "statusline.json");
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
const write = (path: string, value: unknown) => writeFile(path, JSON.stringify(value));
const codex = (fetch: typeof globalThis.fetch) => new OpenAICodexCollector({ fetch, authPath: auth, sessionsDir: dir });
const claude = (fetch: typeof globalThis.fetch) => new ClaudeCodeCollector({ fetch, credentialsPath: auth, passiveFile: file });
const creds = () => write(auth, { accessToken: secret, tokens: { access_token: secret, account_id: "account" } });
const limits = { five_hour: { utilization: 12 }, seven_day: { utilization: 45 } };

describe.each([["Codex", codex], ["Claude", claude]] as const)("%s", (_name, collector) => {
  it("sinaliza ausência da credencial antes do transporte", async () => {
    const fetch = vi.fn();
    await expect(collector(fetch).collect(now)).rejects.toMatchObject({ status: "auth_missing" });
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([[401, "http_401"], [302, "redirect_rejected"]] as const)("trata HTTP %i", async (status, errorCode) => {
    await creds();
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(secret, { status, headers: { Location: "https://example.invalid" } }));
    const error = await collector(fetch).collect(now).catch((e: unknown) => e);
    expect(error).toMatchObject({ errorCode });
    expect(JSON.stringify(error) + String(error)).not.toContain(secret);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[1]?.redirect).toBe("manual");
  });
});

it("normaliza plano e janelas do Codex", async () => {
  await creds();
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({
    plan_type: "plus", secret, rate_limit: { primary_window: { used_percent: 90, limit_window_seconds: 604800 },
      secondary_window: { used_percent: 10, limit_window_seconds: 18000, reset_at: 1700000000 } },
  }));
  const snapshot = await codex(fetch).collect(now);
  expect(snapshot).toMatchObject({ source: "api", planLabel: "plus", primaryWindow: { name: "5h", usedPercent: 10,
    resetsAt: "2023-11-14T22:13:20.000Z", windowSeconds: 18000 },
  secondaryWindow: { name: "7d", usedPercent: 90, windowSeconds: 604800 } });
  expect(fetch.mock.calls[0]?.[1]?.headers).toMatchObject({ "ChatGPT-Account-ID": "account", originator: "Codex Desktop",
    Authorization: "Bearer " + secret });
  expect(JSON.stringify(snapshot)).not.toContain(secret);
});

it("mostra a cota semanal da API na Action 7d quando ela é a única disponível", async () => {
  await creds();
  const reset = new Date(+now + 60_000);
  const collector = codex(async () => Response.json({
    rate_limit: { primary_window: { used_percent: 39, limit_window_seconds: 604800, reset_at: +reset / 1000 } },
  }));

  const snapshot = await collector.collect(now);
  expect(snapshot).toMatchObject({ primaryWindow: null,
    secondaryWindow: { name: "7d", usedPercent: 39, resetsAt: reset.toISOString(), windowSeconds: 604800 } });
  const data = { providers: { [collector.providerId]: snapshot }, generatedAt: now };
  const options = { registry: ProviderRegistry.default(), mode: "sessionBars" as const, now };
  expect(buildOverviewSvg(data, { ...options, quota: "7d" })).toContain(">39%</text>");
  expect(buildOverviewSvg(data, options)).not.toContain(">39%</text>");
});

it("preserva o percentual da API com rótulo neutro quando a duração não foi informada", async () => {
  await creds();
  const collector = codex(async () => Response.json({ rate_limit: { primary_window: { used_percent: 10 } } }));
  expect(await collector.collect(now)).toMatchObject({ primaryWindow: { name: "Cota", usedPercent: 10 }, secondaryWindow: null });
});

it("recupera o último evento válido na cauda JSONL após 403", async () => {
  await creds();
  const event = { timestamp: "2026-04-10T11:29:59Z", payload: { type: "token_count",
    rate_limits: { primary: { used_percent: 80, window_minutes: 10080 } } } };
  await writeFile(join(dir, "log.jsonl"), "x".repeat(270000) + "\n" + JSON.stringify(event) + "\n{");
  const snapshot = await codex(async () => new Response(null, { status: 403 })).collect(now);
  expect(snapshot).toMatchObject({ source: "passive_log", status: "stale", primaryWindow: null,
    secondaryWindow: { name: "7d", usedPercent: 80, windowSeconds: 604800 } });
});

it.each([[codex, "27", 27], [claude, "7", 120], [claude, "210", 210]] as const)(
  "propaga o Retry-After ao scheduler", async (collector, retry, expected) => {
    await creds();
    const c = collector(async () => new Response(null, { status: 429, headers: { "Retry-After": retry } }));
    const scheduler = new PollingScheduler({ store: new SnapshotStore(), collectors: { [c.providerId]: c }, clock: () => 0, wallClock: () => now });
    const outcome = (await scheduler.refresh(c.providerId))[c.providerId];
    expect(outcome).toMatchObject({ status: "rate_limited", errorCode: "http_429", nextEligibleAt: new Date(+now + expected * 1000).toISOString() });
  });

it.each([limits.five_hour, null])("aceita janela de cinco horas opcional do Claude", async (five) => {
  await write(auth, { claudeAiOauth: { accessToken: secret } });
  const snapshot = await claude(async () => Response.json({ ...limits, five_hour: five, secret })).collect(now);
  expect(snapshot.primaryWindow?.usedPercent ?? null).toBe(five?.utilization ?? null);
  expect(snapshot.secondaryWindow?.usedPercent).toBe(45);
  expect(JSON.stringify(snapshot)).not.toContain(secret);
});

it("prioriza statusLine recente e usa a leitura antiga quando offline", async () => {
  await creds();
  await write(file, { timestamp: now.toISOString(), rate_limits: { five_hour: { used_percentage: 32 } } });
  const fetch = vi.fn(async () => { throw Error(secret); });
  expect(await claude(fetch).collect(now)).toMatchObject({ source: "passive_log", status: "ok" });
  expect(fetch).not.toHaveBeenCalled();
  expect(await claude(fetch).collect(new Date(+now + 120001))).toMatchObject({ source: "passive_log", status: "stale" });
  expect(fetch).toHaveBeenCalledTimes(1);
});

const metadata = (host: string) => write(join(dir, "daemon.json"), { port: 9123, host, csrf_token: secret });
const models = [{ label: "Gemini", quotaInfo: { remainingFraction: 0.6, resetTime: now.toISOString() } },
  { label: "Claude", quotaInfo: { remainingFraction: 0.9 } }];
it.each([true, false])("normaliza o RPC e tenta GetUserStatus quando necessário", async (fallback) => {
  await metadata("127.0.0.1");
  const rpc = vi.fn(async (url: URL, headers: Record<string, string>) => {
    expect(url.hostname).toBe("127.0.0.1");
    expect(headers["x-codeium-csrf-token"]).toBe(secret);
    if (fallback && url.pathname.endsWith("RetrieveUserQuotaSummary")) throw Error(secret);
    return { models, csrf_token: secret };
  });
  const c = new AntigravityCollector({ daemonDir: dir, rpc });
  const cachePath = join(dir, "cache.json");
  const store = new SnapshotStore({ cachePath });
  const scheduler = new PollingScheduler({ store, collectors: { [c.providerId]: c } });
  await scheduler.runDuePolls();
  expect(scheduler.getSnapshot().providers[c.providerId]).toMatchObject({ source: "local_rpc",
    primaryWindow: { name: "Gemini", usedPercent: 40, resetsAt: now.toISOString() }, secondaryWindow: { name: "Pool", usedPercent: 10 } });
  expect(rpc.mock.calls.map(([url]) => url.pathname.split("/").pop())).toEqual(fallback
    ? ["RetrieveUserQuotaSummary", "GetUserStatus"] : ["RetrieveUserQuotaSummary"]);
  const disk = await readFile(cachePath, "utf8");
  expect(disk).not.toContain(secret);
  expect(disk).not.toContain("csrf_token");
});

it.each([true, false])("usa o período explícito do Gemini no resumo, com 5h disponível: %s", async (hasFiveHour) => {
  await metadata("127.0.0.1");
  const weeklyReset = new Date(+now + 3 * 86400_000).toISOString();
  const fiveHourReset = new Date(+now + 2 * 3600_000).toISOString();
  const weekly = { displayName: "Weekly Limit Remaining", window: "weekly", remainingFraction: 0.14, resetTime: weeklyReset };
  const fiveHour = { displayName: "Five Hour Limit Remaining", window: "5h", remainingFraction: 1, resetTime: fiveHourReset };
  const rpc = vi.fn(async (_url: URL) => ({
    response: { groups: [
      { displayName: "Gemini Models", buckets: hasFiveHour ? [weekly, fiveHour] : [weekly] },
      { displayName: "Claude and GPT models", buckets: [
        { ...weekly, remainingFraction: 0.64 },
        { ...fiveHour, resetTime: undefined },
      ] },
    ] },
  }));
  const collector = new AntigravityCollector({ daemonDir: dir, rpc });

  const snapshot = await collector.collect(now);
  const weeklyWindow = hasFiveHour ? { name: "7d", usedPercent: 86, resetsAt: weeklyReset, windowSeconds: 604800 } : null;
  expect(snapshot).toMatchObject({
    primaryWindow: hasFiveHour
      ? { name: "5h", usedPercent: 0, resetsAt: fiveHourReset, windowSeconds: 18000 }
      : { name: "7d", usedPercent: 86, resetsAt: weeklyReset, windowSeconds: 604800 },
    secondaryWindow: { name: "Pool", usedPercent: 36, resetsAt: weeklyReset },
    weeklyWindow,
  });
  expect(rpc.mock.calls.map(([url]) => url.pathname.split("/").pop())).toEqual(["RetrieveUserQuotaSummary"]);

  const cachePath = join(dir, "cache.json");
  const store = new SnapshotStore({ cachePath });
  store.recordSuccess(snapshot, now);
  if (snapshot.weeklyWindow) {
    const changed = store.recordSuccess({ ...snapshot, weeklyWindow: { ...snapshot.weeklyWindow, usedPercent: 90 } }, now);
    expect(changed.changed).toBe(true);
    store.recordSuccess(snapshot, now);
  }
  const restored = new SnapshotStore({ cachePath });
  expect(restored.getProvider(collector.providerId)).toMatchObject({ status: "stale", weeklyWindow });
  restored.recordFailure({ providerId: collector.providerId, status: "offline", errorCode: "process_offline", now });
  expect(restored.getProvider(collector.providerId)).toMatchObject({ weeklyWindow });
});

it("trata daemon ausente, host externo e conexão recusada", async () => {
  const rpc = vi.fn(async (_url: URL) => { throw Error(secret); });
  const c = new AntigravityCollector({ daemonDir: dir, rpc });
  const offline = { status: "offline", errorCode: "process_offline" };
  await expect(c.collect(now)).rejects.toMatchObject(offline);
  await metadata("example.invalid");
  await expect(c.collect(now)).rejects.toMatchObject(offline);
  expect(rpc).not.toHaveBeenCalled();
  await metadata("127.0.0.1");
  await expect(c.collect(now)).rejects.toMatchObject(offline);
  expect(rpc).toHaveBeenCalled();
  expect(rpc.mock.calls.every(([url]) => url.protocol === "https:")).toBe(true);
});

it("rejeita endpoint não-HTTPS ou de origem externa e aplica piso de 120s no 429 do Claude sem Retry-After", async () => {
  await creds();
  const spy = vi.fn();
  await expect(new OpenAICodexCollector({ fetch: spy, authPath: auth, sessionsDir: dir, endpoint: "http://chatgpt.com/backend-api/wham/usage" }).collect(now))
    .rejects.toMatchObject({ status: "error", errorCode: "invalid_endpoint" });
  await expect(new ClaudeCodeCollector({ fetch: spy, credentialsPath: auth, passiveFile: file, endpoint: "https://example.invalid/api/oauth/usage" }).collect(now))
    .rejects.toMatchObject({ status: "error", errorCode: "invalid_endpoint" });
  expect(spy).not.toHaveBeenCalled();

  const c = claude(async () => new Response(null, { status: 429 }));
  const scheduler = new PollingScheduler({ store: new SnapshotStore(), collectors: { [c.providerId]: c }, clock: () => 0, wallClock: () => now });
  const outcome = (await scheduler.refresh(c.providerId))[c.providerId];
  expect(outcome).toMatchObject({ status: "rate_limited", errorCode: "http_429", nextEligibleAt: new Date(+now + 120_000).toISOString() });
});

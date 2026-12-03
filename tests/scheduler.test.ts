import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { BackoffPolicy, CollectorError, PollingScheduler, SnapshotStore } from "../src/core/index.js";
import { CLAUDE_CODE_ID, GOOGLE_ANTIGRAVITY_ID, OPENAI_CODEX_ID, type ProviderSnapshot } from "../src/domain/index.js";

const START = Date.parse("2026-12-02T12:00:00Z");

function clockFixture() {
  let elapsedMs = 0;
  let wallOffsetMs = 0;
  return {
    clock: () => elapsedMs,
    wallClock: () => new Date(START + elapsedMs + wallOffsetMs),
    advance: (seconds: number) => { elapsedMs += seconds * 1000; },
    moveWallClock: (seconds: number) => { wallOffsetMs += seconds * 1000; },
  };
}

function snapshotFor(providerId: string, now: Date): ProviderSnapshot {
  return {
    providerId,
    status: "ok",
    source: "local_rpc",
    planLabel: "Pro",
    collectedAt: now,
    primaryWindow: { name: "5h", usedPercent: 32, resetsAt: "2026-12-02T17:00:00Z", windowSeconds: 18000 },
    secondaryWindow: { name: "7d", usedPercent: 57, resetsAt: "2026-12-09T12:00:00Z", windowSeconds: 604800 },
  };
}

function deferredSnapshot() {
  let resolve!: (snapshot: ProviderSnapshot) => void;
  const promise = new Promise<ProviderSnapshot>((complete) => { resolve = complete; });
  return { promise, resolve };
}

describe("PollingScheduler", () => {
  it("compartilha a coleta entre polling e refresh sem bloquear outro provedor", async () => {
    const time = clockFixture();
    const store = new SnapshotStore();
    const pending = deferredSnapshot();
    const openai = vi.fn(() => pending.promise);
    const claude = vi.fn(async (now: Date) => snapshotFor(CLAUDE_CODE_ID, now));
    const scheduler = new PollingScheduler({
      ...time, store,
      collectors: new Map([
        [OPENAI_CODEX_ID, { providerId: OPENAI_CODEX_ID, collect: openai }],
        [CLAUDE_CODE_ID, { providerId: CLAUDE_CODE_ID, collect: claude }],
      ]),
    });

    const poll = scheduler.runDuePolls();
    const waiter1 = scheduler.refresh(OPENAI_CODEX_ID);
    const waiter2 = scheduler.refresh(OPENAI_CODEX_ID, { ignoreCooldown: true });
    const otherProvider = await scheduler.refresh(CLAUDE_CODE_ID);
    expect(otherProvider[CLAUDE_CODE_ID]?.outcome).toBe("coalesced");
    expect(store.getProvider(CLAUDE_CODE_ID)?.status).toBe("ok");
    expect(store.getProvider(OPENAI_CODEX_ID)).toBeUndefined();

    pending.resolve(snapshotFor(OPENAI_CODEX_ID, time.wallClock()));
    const [leader, ...waiters] = await Promise.all([poll, waiter1, waiter2]);
    expect(leader[OPENAI_CODEX_ID]?.outcome).toBe("refreshed");
    expect(leader[CLAUDE_CODE_ID]?.outcome).toBe("refreshed");
    expect(leader[GOOGLE_ANTIGRAVITY_ID]?.outcome).toBe("missing_collector");
    for (const waiter of waiters) {
      expect(waiter[OPENAI_CODEX_ID]).toEqual({ ...leader[OPENAI_CODEX_ID], outcome: "coalesced" });
    }
    expect(openai).toHaveBeenCalledTimes(1);
    expect(claude).toHaveBeenCalledTimes(1);
  });

  it("aplica cooldown monotônico ao refresh e devolve a revisão pela UsageSource", async () => {
    const time = clockFixture();
    const store = new SnapshotStore();
    const collect = vi.fn(async (now: Date) => snapshotFor(OPENAI_CODEX_ID, now));
    const scheduler = new PollingScheduler({ ...time, store, collectors: {
      [OPENAI_CODEX_ID]: { providerId: OPENAI_CODEX_ID, collect },
    } });

    await expect(scheduler.triggerRefresh(OPENAI_CODEX_ID)).resolves.toBe(1);
    time.moveWallClock(3600);
    expect((await scheduler.refresh())[OPENAI_CODEX_ID]).toEqual({
      providerId: OPENAI_CODEX_ID,
      outcome: "cooldown",
      status: "ok",
      nextEligibleAt: "2026-12-02T12:00:30.000Z",
      errorCode: null,
    });
    expect(collect).toHaveBeenCalledTimes(1);
    time.advance(30);
    expect((await scheduler.runDuePolls())[OPENAI_CODEX_ID]).toBeUndefined();
    expect((await scheduler.refresh(OPENAI_CODEX_ID))[OPENAI_CODEX_ID]?.outcome).toBe("refreshed");
    expect(collect).toHaveBeenCalledTimes(2);
    expect(scheduler.getSnapshot().generatedAt).toBe(time.wallClock().toISOString());
    await expect(scheduler.refresh("unregistered")).rejects.toThrow("ID de provedor desconhecido");
  });

  it("respeita Retry-After a partir da falha, preserva as cotas e reinicia o backoff após recuperação", async () => {
    const time = clockFixture();
    const store = new SnapshotStore();
    const onSnapshot = vi.fn();
    const limited = new CollectorError("Limite de requisições atingido", {
      status: "rate_limited", errorCode: "http_429", retryAfterSeconds: 180,
    });
    const collect = vi.fn(async (now: Date) => snapshotFor(CLAUDE_CODE_ID, now))
      .mockImplementationOnce(async (now) => snapshotFor(CLAUDE_CODE_ID, now))
      .mockImplementationOnce(async () => { time.advance(10); throw limited; })
      .mockImplementationOnce(async (now) => snapshotFor(CLAUDE_CODE_ID, now))
      .mockRejectedValueOnce(new Error("secret-in-raw-error"));
    const scheduler = new PollingScheduler({ ...time, store, onSnapshot, collectors: {
      [CLAUDE_CODE_ID]: { providerId: CLAUDE_CODE_ID, collect },
    } });

    await scheduler.refresh(CLAUDE_CODE_ID);
    const previous = store.getProvider(CLAUDE_CODE_ID)!;
    time.advance(60);
    const failure = (await scheduler.refresh(CLAUDE_CODE_ID))[CLAUDE_CODE_ID];
    const nextEligibleAt = "2026-12-02T12:04:10.000Z";
    expect(failure).toMatchObject({ outcome: "failed", status: "rate_limited", errorCode: "http_429", nextEligibleAt });
    expect(store.getProvider(CLAUDE_CODE_ID)).toEqual({
      ...previous, status: "rate_limited", errorCode: "http_429", errorMessage: limited.message,
      nextRefreshAt: nextEligibleAt,
    });

    scheduler.updatePollIntervals({ [CLAUDE_CODE_ID]: 90 });
    time.advance(179);
    expect((await scheduler.runDuePolls())[CLAUDE_CODE_ID]).toBeUndefined();
    expect((await scheduler.refresh(CLAUDE_CODE_ID))[CLAUDE_CODE_ID]).toMatchObject({ outcome: "cooldown", nextEligibleAt });
    expect(collect).toHaveBeenCalledTimes(2);
    time.advance(1);
    expect((await scheduler.runDuePolls())[CLAUDE_CODE_ID]).toMatchObject({ outcome: "refreshed", status: "ok", errorCode: null });
    expect(store.getProvider(CLAUDE_CODE_ID)?.nextRefreshAt).toBeUndefined();

    time.advance(60);
    expect((await scheduler.refresh(CLAUDE_CODE_ID))[CLAUDE_CODE_ID]).toMatchObject({
      outcome: "failed", status: "error", errorCode: "unexpected_error", nextEligibleAt: "2026-12-02T12:05:25.000Z",
    });
    expect(store.getProvider(CLAUDE_CODE_ID)?.errorMessage).toBe("Falha inesperada na coleta");
    expect(onSnapshot.mock.calls.map(([summary, ids]) => [summary.providers[CLAUDE_CODE_ID].status, ids])).toEqual([
      ["ok", [CLAUDE_CODE_ID]], ["rate_limited", [CLAUDE_CODE_ID]],
      ["ok", [CLAUDE_CODE_ID]], ["error", [CLAUDE_CODE_ID]],
    ]);
  });

  it("reagenda uma coleta bem-sucedida sem adiantar o cooldown", async () => {
    const time = clockFixture();
    const collect = vi.fn(async (now: Date) => snapshotFor(OPENAI_CODEX_ID, now));
    const scheduler = new PollingScheduler({ ...time, store: new SnapshotStore(), collectors: {
      [OPENAI_CODEX_ID]: { providerId: OPENAI_CODEX_ID, collect },
    } });
    await scheduler.runDuePolls();
    scheduler.updatePollIntervals({ [OPENAI_CODEX_ID]: 60 });
    time.advance(59);
    expect((await scheduler.runDuePolls())[OPENAI_CODEX_ID]).toBeUndefined();
    time.advance(1);
    expect((await scheduler.runDuePolls())[OPENAI_CODEX_ID]?.outcome).toBe("refreshed");
    expect(collect).toHaveBeenCalledTimes(2);
  });

  it("avança a revisão de coletas iguais sem repetir a notificação", async () => {
    const time = clockFixture();
    const store = new SnapshotStore();
    const onSnapshot = vi.fn();
    const scheduler = new PollingScheduler({ ...time, store, onSnapshot, collectors: {
      [OPENAI_CODEX_ID]: {
        providerId: OPENAI_CODEX_ID, collect: async (now) => snapshotFor(OPENAI_CODEX_ID, now),
      },
    } });
    await scheduler.refresh(OPENAI_CODEX_ID);
    time.advance(30);
    await expect(scheduler.triggerRefresh(OPENAI_CODEX_ID)).resolves.toBe(2);
    expect(onSnapshot).toHaveBeenCalledTimes(1);
    expect(store.getProvider(OPENAI_CODEX_ID)?.collectedAt).toEqual(time.wallClock());
  });

  it("reagenda polling após falhas consecutivas com crescimento até o teto", async () => {
    const time = clockFixture();
    const collect = vi.fn().mockRejectedValue(new CollectorError("Provedor indisponível", {
      status: "offline", errorCode: "unavailable",
    }));
    const scheduler = new PollingScheduler({
      ...time,
      store: new SnapshotStore(),
      backoffPolicy: new BackoffPolicy({ baseSeconds: 10, maxSeconds: 25 }),
      collectors: { [OPENAI_CODEX_ID]: { providerId: OPENAI_CODEX_ID, collect } },
    });

    for (const delay of [10, 20, 25, 25]) {
      const nextEligibleAt = new Date(time.wallClock().getTime() + delay * 1000).toISOString();
      expect((await scheduler.runDuePolls())[OPENAI_CODEX_ID]).toMatchObject({ outcome: "failed", nextEligibleAt });
      time.advance(delay - 1);
      expect((await scheduler.runDuePolls())[OPENAI_CODEX_ID]).toBeUndefined();
      time.advance(1);
    }
    expect(collect).toHaveBeenCalledTimes(4);
  });

  it("aguarda a conclusão do tick mesmo quando um callback falha e cancela o timer ao parar", async () => {
    vi.useFakeTimers();
    const time = clockFixture();
    const pending = deferredSnapshot();
    const openai = vi.fn(async (now: Date) => snapshotFor(OPENAI_CODEX_ID, now));
    const claude = vi.fn(() => pending.promise);
    const scheduler = new PollingScheduler({
      ...time,
      store: new SnapshotStore(),
      collectors: {
        [OPENAI_CODEX_ID]: { providerId: OPENAI_CODEX_ID, collect: openai },
        [CLAUDE_CODE_ID]: { providerId: CLAUDE_CODE_ID, collect: claude },
      },
      onSnapshot: vi.fn().mockImplementationOnce(() => { throw new Error("Falha no callback"); }),
    });
    try {
      scheduler.start();
      await vi.advanceTimersByTimeAsync(1000);
      expect(openai).toHaveBeenCalledTimes(1);
      expect(claude).toHaveBeenCalledTimes(1);
      time.advance(120);
      await vi.advanceTimersByTimeAsync(1000);
      expect(openai).toHaveBeenCalledTimes(1);
      pending.resolve(snapshotFor(CLAUDE_CODE_ID, time.wallClock()));
      await vi.advanceTimersByTimeAsync(1000);
      expect(openai).toHaveBeenCalledTimes(2);
      scheduler.stop();
      time.advance(120);
      await vi.advanceTimersByTimeAsync(2000);
      expect(openai).toHaveBeenCalledTimes(2);
    } finally {
      scheduler.stop();
      vi.useRealTimers();
    }
  });
});

describe("BackoffPolicy", () => {
  it("limita o exponencial e aplica Retry-After acima do teto", () => {
    const policy = new BackoffPolicy({ baseSeconds: 15, maxSeconds: 50, factor: 2 });
    expect([1, 2, 3, 4, 100].map((failures) => policy.computeDelaySeconds(failures))).toEqual([15, 30, 50, 50, 50]);
    expect(policy.computeDelaySeconds(3, 180)).toBe(180);
    expect(policy.computeDelaySeconds(3, 10)).toBe(50);
    for (const invalid of [null, NaN, Infinity, 0, -1]) {
      expect(policy.computeDelaySeconds(1, invalid)).toBe(15);
    }
    expect(() => new BackoffPolicy({ baseSeconds: 0 })).toThrow(RangeError);
    expect(() => new BackoffPolicy({ maxSeconds: 10 })).toThrow(RangeError);
    expect(() => new BackoffPolicy({ factor: 0.5 })).toThrow(RangeError);
  });
});

describe("SnapshotStore", () => {
  it("persiste apenas campos permitidos, restaura como stale e tolera dados corrompidos", () => {
    const directory = mkdtempSync(join(tmpdir(), "ai-usage-monitor-"));
    try {
      const cachePath = join(directory, "cache.json");
      const now = clockFixture().wallClock;
      const store = new SnapshotStore({ cachePath, now });
      expect(store.getSnapshot()).toEqual({ providers: {}, generatedAt: now().toISOString() });
      const source = snapshotFor(OPENAI_CODEX_ID, now());
      expect(store.recordSuccess({
        ...source,
        ...{ accessToken: "snapshot-secret" },
        primaryWindow: { ...source.primaryWindow!, ...{ authorization: "window-secret" } },
      })).toMatchObject({ revision: 1, changed: true });
      const result = store.recordFailure({
        providerId: CLAUDE_CODE_ID, status: "error", errorCode: "test_failure", errorMessage: "message-secret", now: now(),
      });
      expect(result.summary.providers[CLAUDE_CODE_ID]).toMatchObject({
        primaryWindow: null, secondaryWindow: null, collectedAt: now().toISOString(), source: "api",
      });
      expect(result.revision).toBe(2);
      expect(readdirSync(directory)).toEqual(["cache.json"]);
      const disk = readFileSync(cachePath, "utf8");
      expect(disk).not.toMatch(/secret|accessToken|authorization|errorMessage/);

      const restored = new SnapshotStore({ cachePath, now });
      expect(restored.getProvider(OPENAI_CODEX_ID)).toMatchObject({
        status: "stale", collectedAt: now().toISOString(), primaryWindow: source.primaryWindow,
        secondaryWindow: source.secondaryWindow, planLabel: "Pro", source: "local_rpc",
      });
      expect(restored.revision).toBe(0);
      const cache = JSON.parse(disk);
      cache.providers[CLAUDE_CODE_ID].primaryWindow = { name: "5h", usedPercent: 101, resetsAt: null };
      writeFileSync(cachePath, JSON.stringify(cache));
      const partial = new SnapshotStore({ cachePath });
      expect(Object.keys(partial.getSnapshot().providers)).toEqual([OPENAI_CODEX_ID]);
      writeFileSync(cachePath, "{corrupt");
      expect(new SnapshotStore({ cachePath }).getSnapshot().providers).toEqual({});
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

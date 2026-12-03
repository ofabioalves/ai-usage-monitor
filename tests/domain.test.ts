import { describe, expect, it } from "vitest";
import {
  CLAUDE_CODE_ID,
  GOOGLE_ANTIGRAVITY_ID,
  OPENAI_CODEX_ID,
  ProviderRegistry,
  computeSeverity,
  contentHash,
  createDefaultConfig,
  criticalWindow,
  formatCountdown,
  formatPercent,
  orderedSnapshots,
  remainingPercent,
  resetInSeconds,
  snapshotSeverity,
  validateProviderSpec,
  validateQuotaWindow,
  type ProviderSnapshot,
  type ProviderSpec,
  type QuotaWindow,
  type SeverityLevel,
  type UsageSummarySnapshot,
} from "../src/domain/index.js";

const grok: ProviderSpec = {
  id: "xai_grok",
  displayName: "Grok",
  shortCode: "GRK",
  accentColor: "#202020",
  actionSuffix: "grok",
  defaultPollIntervalSeconds: 90,
  minRefreshCooldownSeconds: 45,
  windowLabels: ["5h", "7d"],
};

const collectedAt = "2026-12-02T12:00:00Z";

function quota(usedPercent: number | null, values: Partial<QuotaWindow> = {}): QuotaWindow {
  return { name: "5h", usedPercent, resetsAt: "2026-12-02T12:05:00Z", ...values };
}

function snapshot(values: Partial<ProviderSnapshot> = {}): ProviderSnapshot {
  return { providerId: OPENAI_CODEX_ID, status: "ok", source: "mock", collectedAt, ...values };
}

function summary(...snapshots: ProviderSnapshot[]): UsageSummarySnapshot {
  return {
    providers: Object.fromEntries(snapshots.map((item) => [item.providerId, item])),
    generatedAt: collectedAt,
  };
}

describe("ProviderRegistry", () => {
  it("lista os provedores nativos e seus metadados em ordem", () => {
    const registry = ProviderRegistry.default();
    expect(registry.orderedIds()).toEqual([OPENAI_CODEX_ID, CLAUDE_CODE_ID, GOOGLE_ANTIGRAVITY_ID]);
    expect(registry.listSpecs()).toEqual([
      {
        id: "openai_codex", displayName: "OpenAI / Codex", shortCode: "OAI", accentColor: "#10A37F",
        actionSuffix: "codex", defaultPollIntervalSeconds: 120, minRefreshCooldownSeconds: 30,
        windowLabels: ["5h", "7d"],
      },
      {
        id: "claude_code", displayName: "Claude Code", shortCode: "CLD", accentColor: "#D97757",
        actionSuffix: "claude", defaultPollIntervalSeconds: 240, minRefreshCooldownSeconds: 60,
        windowLabels: ["5h", "7d"],
      },
      {
        id: "google_antigravity", displayName: "Antigravity", shortCode: "AGY", accentColor: "#4285F4",
        actionSuffix: "antigravity", defaultPollIntervalSeconds: 60, minRefreshCooldownSeconds: 30,
        windowLabels: ["5h", "Pool"],
      },
    ]);
    expect(registry.getByActionSuffix("codex")).toBe(registry.require(OPENAI_CODEX_ID));
  });

  it("aceita registros vazios ou próprios e estende os padrões com Grok", () => {
    expect(new ProviderRegistry(undefined, { includeDefaults: false }).orderedIds()).toEqual([]);
    expect(new ProviderRegistry(new Set([grok])).orderedIds()).toEqual([grok.id]);

    const registry = ProviderRegistry.default();
    registry.register(grok);
    expect(registry.get(grok.id)).toEqual(grok);
    expect(registry.getByActionSuffix("grok")).toBe(registry.require(grok.id));
    expect(registry.orderedIds()).toEqual([OPENAI_CODEX_ID, CLAUDE_CODE_ID, GOOGLE_ANTIGRAVITY_ID, grok.id]);
    expect(ProviderRegistry.default().get(grok.id)).toBeUndefined();
    expect(registry.getByActionSuffix("inexistente")).toBeUndefined();
    expect(() => registry.require("inexistente")).toThrow(/inexistente/);
  });

  it("rejeita colisões de ID e sufixo sem modificar o registro", () => {
    const registry = new ProviderRegistry([grok]);
    expect(() => registry.register({ ...grok, actionSuffix: "grok2" })).toThrow(/ID/);
    expect(() => registry.register({ ...grok, id: "outro" })).toThrow(/Sufixo/);
    expect(registry.listSpecs()).toEqual([grok]);
  });

  it("aceita substituir o mesmo ID, inclusive quando muda o sufixo", () => {
    const registry = ProviderRegistry.default();
    registry.register(grok);
    registry.register({ ...grok, displayName: "xAI / Grok" }, true);
    expect(registry.getByActionSuffix("grok")?.displayName).toBe("xAI / Grok");
    registry.register({ ...grok, actionSuffix: "grok2" }, true);
    expect(registry.getByActionSuffix("grok")).toBeUndefined();
    expect(registry.orderedIds()).toEqual([OPENAI_CODEX_ID, CLAUDE_CODE_ID, GOOGLE_ANTIGRAVITY_ID, grok.id]);
  });

  it("transfere um sufixo e remove a especificação do dono anterior", () => {
    const registry = ProviderRegistry.default();
    registry.register(grok);
    registry.register({ ...grok, actionSuffix: "claude" }, true);
    expect(registry.get(CLAUDE_CODE_ID)).toBeUndefined();
    expect(registry.getByActionSuffix("claude")?.id).toBe(grok.id);
    expect(registry.getByActionSuffix("grok")).toBeUndefined();
    expect(registry.orderedIds()).toEqual([OPENAI_CODEX_ID, GOOGLE_ANTIGRAVITY_ID, grok.id]);

    registry.register({ ...grok, id: "novo", actionSuffix: "codex" }, true);
    expect(registry.get(OPENAI_CODEX_ID)).toBeUndefined();
    expect(registry.getByActionSuffix("codex")?.id).toBe("novo");
    expect(registry.orderedIds()).toEqual([GOOGLE_ANTIGRAVITY_ID, grok.id, "novo"]);
  });
});

describe("validação do domínio", () => {
  it("congela a especificação e uma cópia independente dos rótulos", () => {
    const windowLabels: [string, string] = ["5h", "7d"];
    const input = { ...grok, windowLabels };
    const validated = validateProviderSpec(input);
    windowLabels[0] = "1h";
    expect(validated).not.toBe(input);
    expect(validated.windowLabels).toEqual(["5h", "7d"]);
    expect(Object.isFrozen(validated)).toBe(true);
    expect(Object.isFrozen(validated.windowLabels)).toBe(true);
  });

  it.each<[keyof ProviderSpec, unknown]>([
    ["id", ""],
    ["displayName", " "],
    ["shortCode", ""],
    ["actionSuffix", ""],
    ["accentColor", "#123"],
    ["accentColor", "#XYZXYZ"],
    ["defaultPollIntervalSeconds", 0],
    ["defaultPollIntervalSeconds", 1.5],
    ["defaultPollIntervalSeconds", Infinity],
    ["minRefreshCooldownSeconds", -1],
    ["minRefreshCooldownSeconds", NaN],
    ["windowLabels", ["5h"]],
    ["windowLabels", ["5h", "7d", "30d"]],
    ["windowLabels", ["5h", " "]],
    ["windowLabels", [1, "7d"]],
  ])("rejeita valor inválido em %s (%j)", (field, value) => {
    expect(() => validateProviderSpec({ ...grok, [field]: value })).toThrow(field);
  });

  it.each([0, 100, 12.35, null])("aceita o uso %s", (used) => {
    const window = quota(used, { windowSeconds: 3600 });
    expect(validateQuotaWindow(window)).toBe(window);
  });

  it.each([-0.1, 100.1, NaN, Infinity])("rejeita o uso %s", (used) => {
    expect(() => validateQuotaWindow(quota(used))).toThrow(/usedPercent/);
  });

  it.each([0, -1, NaN, Infinity])("rejeita a duração %s", (windowSeconds) => {
    expect(() => validateQuotaWindow(quota(null, { windowSeconds }))).toThrow(/windowSeconds/);
  });

  it("aceita duração nula ou ausente", () => {
    expect(validateQuotaWindow(quota(null, { windowSeconds: null })).windowSeconds).toBeNull();
    expect(validateQuotaWindow(quota(null)).windowSeconds).toBeUndefined();
  });
});

describe("janelas de cota e snapshots", () => {
  it("calcula o restante com arredondamento e preserva ausência de uso", () => {
    expect(remainingPercent(quota(17.876))).toBe(82.12);
    expect(remainingPercent(quota(0))).toBe(100);
    expect(remainingPercent(quota(100))).toBe(0);
    expect(remainingPercent(quota(null))).toBeNull();
  });

  it.each([
    "2026-12-02T12:00:59.999Z",
    "2026-12-02T09:00:59.999-03:00",
    "2026-12-02T12:00:59.999",
    new Date("2026-12-02T12:00:59.999Z"),
  ])("interpreta %s em UTC e arredonda o reset para baixo", (resetsAt) => {
    expect(resetInSeconds(quota(0, { resetsAt }), new Date(collectedAt))).toBe(59);
  });

  it("limita resets passados e trata datas ausentes ou inválidas", () => {
    const now = new Date(collectedAt);
    expect(resetInSeconds(quota(0, { resetsAt: "2026-12-02" }), now)).toBe(0);
    expect(resetInSeconds(quota(0, { resetsAt: null }), now)).toBeNull();
    expect(resetInSeconds(quota(0, { resetsAt: "inválido" }), now)).toBeNull();
    expect(resetInSeconds(quota(0, { resetsAt: new Date(NaN) }), now)).toBeNull();
  });

  it("seleciona a janela com maior uso conhecido e prioriza a primária no empate", () => {
    const primary = quota(70);
    const secondary = quota(70, { name: "7d" });
    const higher = quota(90, { name: "7d" });
    const unknown = quota(null);
    expect(criticalWindow(snapshot({ primaryWindow: primary, secondaryWindow: secondary }))).toBe(primary);
    expect(criticalWindow(snapshot({ primaryWindow: primary, secondaryWindow: higher }))).toBe(higher);
    expect(criticalWindow(snapshot({ primaryWindow: unknown, secondaryWindow: secondary }))).toBe(secondary);
    expect(criticalWindow(snapshot({ primaryWindow: unknown, secondaryWindow: quota(null) }))).toBe(unknown);
    expect(criticalWindow(snapshot({ secondaryWindow: unknown }))).toBe(unknown);
    expect(criticalWindow(snapshot())).toBeNull();
  });

  it.each<[number | null, SeverityLevel]>([
    [null, "unknown"],
    [69.9, "normal"],
    [70, "warning"],
    [89.9, "warning"],
    [90, "critical"],
    [100, "critical"],
  ])("classifica uso %s como %s", (used, severity) => {
    expect(snapshotSeverity(snapshot({ primaryWindow: quota(used) }))).toBe(severity);
  });

  it("aplica os limiares configurados à janela mais crítica", () => {
    const item = snapshot({ primaryWindow: quota(40), secondaryWindow: quota(60) });
    expect(snapshotSeverity(item, 40, 60)).toBe("critical");
    expect(computeSeverity(undefined)).toBe("unknown");
  });

  it("ordena snapshots pelos IDs informados e omite ausentes e chaves herdadas", () => {
    const first = snapshot();
    const second = snapshot({ providerId: CLAUDE_CODE_ID });
    const usage = summary(first, second);
    expect(orderedSnapshots(usage, [CLAUDE_CODE_ID, GOOGLE_ANTIGRAVITY_ID, "constructor", OPENAI_CODEX_ID]))
      .toEqual([second, first]);
    expect(orderedSnapshots(usage, [])).toEqual([]);
  });
});

describe("contentHash", () => {
  const first = snapshot({
    planLabel: "Plus",
    primaryWindow: quota(20.01),
    secondaryWindow: quota(null, { name: "7d", resetsAt: null }),
  });
  const second = snapshot({ providerId: CLAUDE_CODE_ID, status: "offline" });
  const usage = summary(first, second);
  const options = { now: new Date("2026-12-02T12:00:01Z") };

  it("produz SHA-256 estável com outra ordem, metadados ou arredondamento equivalente", () => {
    const changed = snapshot({
      ...first,
      source: "api",
      collectedAt: new Date("2026-12-02T12:00:10Z"),
      nextRefreshAt: "2026-12-02T12:02:00Z",
      errorMessage: "Detalhe",
      primaryWindow: quota(20.04, { windowSeconds: 18_000 }),
    });
    const reordered = { ...summary(second, changed), generatedAt: changed.collectedAt };
    const hash = contentHash(usage, options);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(contentHash(reordered, options)).toBe(hash);
    expect(contentHash(usage, { now: new Date("2026-12-02T12:01:00Z") })).toBe(hash);
    expect(contentHash(usage, { now: new Date("2026-12-02T12:01:01Z") })).not.toBe(hash);
  });

  it.each<Partial<ProviderSnapshot>>([
    { status: "stale" },
    { planLabel: "Pro" },
    { errorCode: "timeout" },
    { primaryWindow: quota(20.1) },
    { secondaryWindow: quota(null, { name: "Pool", resetsAt: null }) },
  ])("muda quando um campo visual muda (%j)", (change) => {
    expect(contentHash(summary(snapshot({ ...first, ...change }), second), options))
      .not.toBe(contentHash(usage, options));
  });

  it("usa o instante ISO normalizado ao desabilitar buckets", () => {
    const exact = { ...options, minuteBucket: false };
    const equivalentReset = quota(20.01, { resetsAt: new Date("2026-12-02T09:05:00-03:00") });
    const changedReset = quota(20.01, { resetsAt: "2026-12-02T12:05:01Z" });
    const hash = contentHash(usage, exact);
    expect(contentHash(usage, { ...exact, now: new Date("2026-12-02T12:30:00Z") })).toBe(hash);
    expect(contentHash(summary(snapshot({ ...first, primaryWindow: equivalentReset }), second), exact)).toBe(hash);
    expect(contentHash(summary(snapshot({ ...first, primaryWindow: changedReset }), second), exact)).not.toBe(hash);
  });
});

describe("configuração e formatação", () => {
  it("usa os intervalos nativos e deriva os valores de um registro próprio", () => {
    expect(createDefaultConfig()).toEqual({
      warningThreshold: 70,
      criticalThreshold: 90,
      defaultDisplayMode: "overview",
      pollIntervalsSeconds: { openai_codex: 120, claude_code: 240, google_antigravity: 60 },
      refreshCooldownsSeconds: { openai_codex: 30, claude_code: 60, google_antigravity: 30 },
    });
    expect(createDefaultConfig(new ProviderRegistry([grok]))).toMatchObject({
      pollIntervalsSeconds: { xai_grok: 90 },
      refreshCooldownsSeconds: { xai_grok: 45 },
    });
  });

  it.each<[number | null | undefined, string]>([
    [null, "--"],
    [undefined, "--"],
    [0, "0%"],
    [12.49, "12%"],
    [12.5, "13%"],
    [100, "100%"],
  ])("formata o percentual %s como %s", (value, expected) => {
    expect(formatPercent(value)).toBe(expected);
  });

  it.each<[number | null | undefined, string, string]>([
    [null, "--", "--"],
    [undefined, "--", "--"],
    [-1, "now", "0m"],
    [0, "now", "0m"],
    [59, "<1m", "59s"],
    [60, "1m", "1m"],
    [3599, "59m", "59m"],
    [3600, "1h00", "1h 0m"],
    [3900, "1h05", "1h 5m"],
    [86_399, "23h59", "23h 59m"],
    [86_400, "1d0h", "1d 0h"],
    [183_600, "2d3h", "2d 3h"],
  ])("formata o countdown de %s segundos", (seconds, compact, expanded) => {
    expect(formatCountdown(seconds)).toBe(compact);
    expect(formatCountdown(seconds, false)).toBe(expanded);
  });
});

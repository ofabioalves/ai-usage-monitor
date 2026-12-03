import { Resvg } from "@resvg/resvg-wasm";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createDefaultConfig, OPENAI_CODEX_ID, ProviderRegistry, type ProviderSnapshot, type UsageSummarySnapshot,
} from "../src/domain/index.js";
import { MockUsageSource } from "../src/plugin/mockSource.js";
import { PLUGIN_UUID } from "../src/plugin/routes.js";
import {
  buildOverviewSvg, buildProviderDetailSvg, buildStatusCardSvg, DARK_THEME, KeyImageRenderer, loadSystemFonts,
  pngToDataUri,
} from "../src/renderer/index.js";

const now = new Date("2026-12-02T12:00:00Z");
const after = (seconds: number) => new Date(now.getTime() + seconds * 1000);
const registry = ProviderRegistry.default();
const codex = registry.require(OPENAI_CODEX_ID);
const source = new MockUsageSource({ clock: () => now.getTime() });
const summary = source.getSnapshot();
const healthy = summary.providers[OPENAI_CODEX_ID]!;
const resetWindow = { name: "5h", usedPercent: 75, resetsAt: after(150) };

function withCodex(provider: Partial<ProviderSnapshot>): UsageSummarySnapshot {
  return { ...summary, providers: { ...summary.providers, [OPENAI_CODEX_ID]: { ...healthy, ...provider } } };
}

describe("SVG das teclas", () => {
  it("pagina na ordem do registro e limita o índice ao intervalo disponível", () => {
    const extended = ProviderRegistry.default();
    extended.register({
      ...codex, id: "xai_grok", displayName: "xAI Grok", shortCode: "GRK", actionSuffix: "grok",
    });
    const first = buildOverviewSvg(summary, { registry: extended, now });
    const second = buildOverviewSvg(summary, { registry: extended, now, page: 1, syncActive: true });
    for (const code of ["OAI", "CLD", "AGY"]) expect(first).toContain(`>${code}</text>`);
    expect(first).toContain(">1/2</text>");
    expect(first).not.toContain(">GRK</text>");
    expect(second).toContain(">2/2</text>");
    expect(second).toContain(">GRK</text>");
    expect(second).toContain(">OFF</text>");
    expect(second).toContain(">SYNC</text>");
    expect(buildOverviewSvg(summary, { registry: extended, now, page: -50 })).toBe(first);
    expect(buildOverviewSvg(summary, { registry: extended, now, page: NaN })).toBe(first);
    expect(buildOverviewSvg(summary, { registry: extended, now, page: Infinity, syncActive: true })).toBe(second);
  });

  it("aplica limiares de severidade personalizados e escapa XML", () => {
    const config = createDefaultConfig(registry);
    const data = withCodex({ primaryWindow: resetWindow, secondaryWindow: null });
    const overview = (warningThreshold: number, criticalThreshold: number) => buildOverviewSvg(data, {
      registry, now, config: { ...config, warningThreshold, criticalThreshold },
    });
    expect(overview(75, 80)).toContain(`width="81" height="5" rx="2.5" fill="${DARK_THEME.warning}"`);
    expect(overview(50, 75)).toContain(`width="81" height="5" rx="2.5" fill="${DARK_THEME.critical}"`);
    expect(overview(76, 90)).toContain(`width="81" height="5" rx="2.5" fill="${codex.accentColor}"`);

    const svg = buildStatusCardSvg(`&<>"'`, "A".repeat(30) + "👨‍👩‍👧‍👦", DARK_THEME.warning);
    expect(svg).toContain("&amp;&lt;&gt;&quot;&apos;");
    expect(svg).toContain(`${"A".repeat(19)}…`);
  });

  it.each([
    ["stale", "!", "Sem dados"],
    ["rate_limited", "429", "Limite (429)"],
    ["auth_missing", "AUTH", "Login necessário"],
    ["offline", "OFF", "Indisponível"],
    ["error", "ERR", "Indisponível"],
  ] as const)("sinaliza %s com e sem janelas coletadas", (status, badge, unavailable) => {
    const provider = { ...healthy, status, primaryWindow: resetWindow, secondaryWindow: healthy.secondaryWindow };
    const options = { now, syncActive: true };
    const overview = buildOverviewSvg(withCodex(provider), { registry, ...options });
    expect(overview).toContain(`>${badge}</text>`);
    expect(overview).toContain('opacity="0.56"');
    const cached = buildProviderDetailSvg(provider, codex, options);
    expect(cached).toContain(`>${badge}</text>`);
    expect(cached).toContain('fill="#94A3B8">75%</text>');
    expect(cached).toContain(">SYNC</text>");
    expect(cached).toContain(">Plus</text>");
    const missing = buildProviderDetailSvg({ ...provider, primaryWindow: null, secondaryWindow: null }, codex, options);
    expect(missing).toContain(unavailable);
    expect(missing).toContain(">--</text>");
  });

  it("mostra retry de 429 e preserva o countdown de cada janela em cache", () => {
    const provider = { ...healthy, status: "rate_limited" as const, primaryWindow: resetWindow, nextRefreshAt: after(40) };
    const cached = buildProviderDetailSvg(provider, codex, { now });
    expect(cached).toContain(">Retry &lt;1m</text>");
    expect(cached).toContain(">2m</text>");
    const missing = buildProviderDetailSvg({ ...provider, primaryWindow: null, secondaryWindow: null }, codex, { now });
    expect(missing).toContain("Limite (429)");
    expect(missing).toContain(">Retry &lt;1m</text>");
    expect(buildProviderDetailSvg({ ...provider, nextRefreshAt: null }, codex, { now })).not.toContain("Retry ");
  });

  it("preenche os placeholders quando o snapshot ou uma janela está ausente", () => {
    const missing = buildProviderDetailSvg(undefined, codex, { now });
    expect(missing).toContain("Sem dados");
    expect(missing).toContain("Provedor offline");
    for (const view of ["primary", "secondary"] as const) {
      const provider = view === "primary" ? { ...healthy, primaryWindow: null } : { ...healthy, secondaryWindow: null };
      const detail = buildProviderDetailSvg(provider, codex, { now, view });
      expect(detail).toContain(view === "primary" ? ">5h</text>" : ">7d</text>");
      expect(detail).toContain(">--</text>");
    }
  });
});

describe("PNG e cache LRU", () => {
  it("gera PNG de 196 px, usa SHA-256 nos etags e rasteriza o texto TrueType", async () => {
    const renderer = new KeyImageRenderer({ registry });
    await Promise.all([renderer.init(), renderer.init()]);
    const frame = await renderer.renderOverview(summary, { now });
    const bytes = Buffer.from(frame.pngBytes);
    expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(bytes.toString("ascii", 12, 16)).toBe("IHDR");
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20), frame.width, frame.height]).toEqual([196, 196, 196, 196]);
    expect(bytes.byteLength).toBeLessThan(32768);
    expect(frame.dataUri).toBe(pngToDataUri(bytes));
    expect(frame.etag).toBe(createHash("sha256").update(bytes).digest("hex").slice(0, 16));

    const font = loadSystemFonts();
    if (process.platform === "win32") expect(["Segoe UI", "Arial"]).toContain(font.defaultFontFamily);
    const output = new Resvg(buildStatusCardSvg("Teste TrueType", "", DARK_THEME.syncAccent, undefined,
      DARK_THEME, font.defaultFontFamily), { font });
    const image = output.render();
    try {
      const rgba = image.pixels;
      let visiblePixels = 0;
      for (let y = 82; y < 108; y++) {
        for (let x = 20; x < 176; x++) {
          const pixel = (y * 196 + x) * 4;
          if (rgba[pixel]! > 60) visiblePixels++;
        }
      }
      expect(visiblePixels).toBeGreaterThan(100);
    } finally {
      image.free();
      output.free();
    }
  });

  it("roteia Actions e rejeita Action, provedor ou visão desconhecida", async () => {
    const renderer = new KeyImageRenderer({ registry });
    const overview = await renderer.renderOverview(summary, { now });
    expect(await renderer.renderForAction(summary, { action: `${PLUGIN_UUID}.unified`, view: "overview", now }))
      .toMatchObject({ etag: overview.etag, cacheHit: true });
    const detail = await renderer.renderProviderDetail(summary, OPENAI_CODEX_ID, { now });
    expect(await renderer.renderForAction(summary, { action: "unified", view: OPENAI_CODEX_ID, now }))
      .toMatchObject({ etag: detail.etag, cacheHit: true });
    expect(await renderer.renderForAction(summary, { action: "codex", now })).toMatchObject({ etag: detail.etag });
    const secondary = await renderer.renderForAction(summary, { action: "antigravity", view: "secondary", now });
    expect(secondary.etag).not.toBe(detail.etag);
    await expect(renderer.renderForAction(summary, { action: "missing" })).rejects.toThrow("Action desconhecida");
    await expect(renderer.renderForAction(summary, { action: "unified", view: "missing" })).rejects.toThrow("ID de provedor desconhecido");
    await expect(renderer.renderForAction(summary, { action: "codex", view: "overview" })).rejects.toThrow("Visão de provedor desconhecida");
  });

  it("usa buffers TrueType fornecidos explicitamente", async () => {
    const renderer = new KeyImageRenderer({ registry, ...loadSystemFonts() });
    const text = await renderer.renderStatusCard("Teste", "", DARK_THEME.syncAccent);
    const blank = await renderer.renderStatusCard("", "", DARK_THEME.syncAccent);
    expect(text.etag).not.toBe(blank.etag);
  });

  it("reutiliza somente os inputs visuais e os buckets de reset e retry", async () => {
    const renderer = new KeyImageRenderer({ registry });
    const detail = (data: UsageSummarySnapshot, options = {}) => renderer.renderProviderDetail(data, OPENAI_CODEX_ID, {
      now, view: "primary", ...options,
    });
    const data = withCodex({ primaryWindow: resetWindow });
    const first = await detail(data);
    const same = await detail(withCodex({ primaryWindow: resetWindow, collectedAt: after(10), errorMessage: "Detalhe interno" }), { now: after(10) });
    expect(same.cacheHit).toBe(true);
    expect(same.pngBytes).toBe(first.pngBytes);
    expect(same.etag).toBe(first.etag);
    expect(await detail(data, { now: after(60) })).toMatchObject({ cacheHit: false });
    expect(await detail(data, { syncActive: true })).toMatchObject({ cacheHit: false });
    expect(await detail(data, { view: "summary" })).toMatchObject({ cacheHit: false });
    expect(await detail(withCodex({ primaryWindow: { ...resetWindow, usedPercent: 76 } }))).toMatchObject({ cacheHit: false });
    const limited = withCodex({ status: "rate_limited", nextRefreshAt: after(65), primaryWindow: resetWindow });
    expect(await detail(limited)).toMatchObject({ cacheHit: false });
    expect(await detail(limited, { now: after(3) })).toMatchObject({ cacheHit: true });
    expect(await detail(limited, { now: after(10) })).toMatchObject({ cacheHit: false });
  });

  it("promove hits e remove a entrada menos recente, com contadores cumulativos", async () => {
    const renderer = new KeyImageRenderer({ registry, cacheSize: 2 });
    const card = (title: string) => renderer.renderStatusCard(title, "", DARK_THEME.syncAccent);
    expect((await card("A")).cacheHit).toBe(false);
    expect((await card("B")).cacheHit).toBe(false);
    expect((await card("A")).cacheHit).toBe(true);
    expect((await card("C")).cacheHit).toBe(false);
    expect((await card("A")).cacheHit).toBe(true);
    expect((await card("B")).cacheHit).toBe(false);
    expect([renderer.cacheHits, renderer.cacheMisses]).toEqual([2, 4]);
    renderer.clearCache();
    expect((await card("A")).cacheHit).toBe(false);
  });
});

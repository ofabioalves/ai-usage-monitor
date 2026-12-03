import { Resvg } from "@resvg/resvg-wasm";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createDefaultConfig, GOOGLE_ANTIGRAVITY_ID, OPENAI_CODEX_ID, ProviderRegistry,
  type ProviderSnapshot, type UsageSummarySnapshot,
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
    expect(overview(75, 80)).toContain(`width="123" height="10" rx="5" fill="${DARK_THEME.warning}"`);
    expect(overview(50, 75)).toContain(`width="123" height="10" rx="5" fill="${DARK_THEME.critical}"`);
    expect(overview(76, 90)).toContain(`width="123" height="10" rx="5" fill="${codex.accentColor}"`);

    const svg = buildStatusCardSvg(`&<>"'`, "A".repeat(30) + "👨‍👩‍👧‍👦", DARK_THEME.warning);
    expect(svg).toContain("&amp;&lt;&gt;&quot;&apos;");
    expect(svg).toContain(`${"A".repeat(19)}…`);
  });

  it.each(["sessionBars", "sessionRings"] as const)("mostra só a janela primária no modo %s", (mode) => {
    const secondaryWindow = { ...resetWindow, name: "7d", usedPercent: 95 };
    const session = (primaryWindow: ProviderSnapshot["primaryWindow"]) =>
      buildOverviewSvg(withCodex({ primaryWindow, secondaryWindow }), { registry, mode });

    const used = session(resetWindow);
    expect(used).toContain(">SESSÃO 5H</text>");
    expect(used).toContain(">75%</text>");
    expect(used).not.toContain(">95%</text>");
    expect(session({ ...resetWindow, usedPercent: 0 })).toContain(">0%</text>");
    expect(session({ ...resetWindow, usedPercent: null })).toContain(">—</text>");
    expect(session(null)).toContain(">—</text>");
    expect(session(null)).not.toContain(">95%</text>");
  });

  it.each([
    ["7d", 604800, "7d", false],
    ["Gemini", undefined, "Gemini", false],
    ["5h", undefined, "Gemini", false],
    ["5h", 18000, "5h", true],
  ] as const)("renderiza a cota Gemini %s de duração %s", (name, windowSeconds, detailName, inSession) => {
    const spec = registry.require(GOOGLE_ANTIGRAVITY_ID);
    const provider = {
      ...summary.providers[spec.id]!,
      primaryWindow: { name, usedPercent: 93, resetsAt: after(150), windowSeconds },
    };
    const data = { ...summary, providers: { ...summary.providers, [spec.id]: provider } };
    for (const view of ["summary", "primary", "highest"] as const) {
      const detail = buildProviderDetailSvg(provider, spec, { view, now });
      expect(detail).toContain(`>${detailName}</text>`);
      expect(detail).toContain(">93%</text>");
    }
    for (const mode of ["sessionBars", "sessionRings"] as const) {
      const session = buildOverviewSvg(data, { registry, mode, now });
      expect(session.includes(">93%</text>")).toBe(inSession);
    }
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

  it("mostra o horário local da janela exibida e inclui a data após a meia-noite", () => {
    const evening = new Date(2026, 11, 2, 21);
    const data = withCodex({
      primaryWindow: { ...resetWindow, usedPercent: 80, resetsAt: new Date(2026, 11, 2, 23, 49).toISOString() },
      secondaryWindow: { ...resetWindow, name: "7d", usedPercent: 95, resetsAt: new Date(2026, 11, 3, 0, 30) },
    });
    const overview = buildOverviewSvg(data, { registry, now: evening });
    expect(overview).toContain(">95%</text>");
    expect(overview).not.toContain(">23:49</text>");
    expect(overview).not.toContain(">03/12 00:30</text>");
    const detail = buildProviderDetailSvg(data.providers[OPENAI_CODEX_ID], codex, { now: evening });
    expect(detail).toContain(">23:49</text>");
    expect(detail).toContain(">03/12 00:30</text>");
    const focus = buildProviderDetailSvg(data.providers[OPENAI_CODEX_ID], codex, {
      now: new Date(2026, 11, 3, 0), view: "secondary",
    });
    expect(focus).toContain('font-size="34" font-weight="700" text-anchor="start" fill="#F8FAFC">00:30</text>');
  });

  it("mostra retry de 429 e preserva a hora de reset das janelas em cache", () => {
    const evening = new Date(2026, 11, 2, 21);
    const provider = {
      ...healthy, status: "rate_limited" as const, secondaryWindow: null,
      primaryWindow: { ...resetWindow, resetsAt: new Date(2026, 11, 2, 23, 49) },
      nextRefreshAt: new Date(2026, 11, 2, 21, 0, 40),
    };
    const cached = buildProviderDetailSvg(provider, codex, { now: evening });
    expect(cached).toContain(">Retry &lt;1m</text>");
    expect(cached).toContain(">23:49</text>");
    const missingSnapshot = { ...provider, primaryWindow: null };
    const missing = buildProviderDetailSvg(missingSnapshot, codex, { now: evening });
    expect(missing).toContain("Limite (429)");
    expect(missing).toContain(">Retry &lt;1m</text>");
    expect(cached).not.toContain(">7d</text>");
    expect(buildProviderDetailSvg({ ...provider, nextRefreshAt: null }, codex, { now: evening })).not.toContain("Retry ");
  });

  it("desenha os anéis por provedor e escolhe o maior uso de todas as páginas", () => {
    const extended = ProviderRegistry.default();
    extended.register({ ...codex, id: "xai_grok", shortCode: "GRK", actionSuffix: "grok" });
    const data = { ...summary, providers: {
      ...summary.providers, xai_grok: { ...healthy, providerId: "xai_grok", primaryWindow: { ...resetWindow, usedPercent: 100 } },
    } };
    const rings = buildOverviewSvg(data, { registry: extended, mode: "rings" });
    for (const code of ["OAI", "CLD", "AGY"]) expect(rings).toContain(`>${code}</text>`);
    expect(rings).toContain(">1/2</text>");
    expect(rings).toContain("stroke-dasharray");
    expect(rings).not.toContain(">GRK</text>");
    const secondPage = buildOverviewSvg(data, { registry: extended, mode: "rings", page: 1 });
    expect(secondPage).toContain(">GRK</text>");
    expect(secondPage).toContain(">100%</text>");
    const highest = buildOverviewSvg(data, { registry: extended, mode: "highest" });
    expect(highest).toContain(">GRK</text>");
    expect(highest).toContain(">100%</text>");
    expect(highest).not.toContain("stroke-dasharray");
  });

  it("agrupa as cotas em uma única tela e preserva 0%", () => {
    const spec = registry.require(GOOGLE_ANTIGRAVITY_ID);
    const provider = {
      ...summary.providers[spec.id]!,
      primaryWindow: { ...resetWindow, usedPercent: 0, windowSeconds: 18000 },
      weeklyWindow: { ...resetWindow, name: "7d", usedPercent: 86 },
      secondaryWindow: { ...resetWindow, name: "Pool", usedPercent: 36 },
    };
    const data = { ...summary, providers: { [spec.id]: provider } };
    const rings = buildOverviewSvg(data, { registry, mode: "rings", now });
    const details = buildProviderDetailSvg(provider, spec, { now });
    for (const caption of ["5h", "0%", "7d", "86%", "Pool", "36%"]) {
      expect(details).toContain(`>${caption}</text>`);
    }
    for (const caption of ["OAI", "CLD", "AGY", "7d", "86%", "5h 0%", "Pool 36%"]) {
      expect(rings).toContain(`>${caption}</text>`);
    }
    expect(rings).not.toContain(">1/3</text>");
    expect(rings.match(/<circle/g)).toHaveLength(4);
    for (const view of ["highest", "weekly"] as const) {
      const weekly = buildProviderDetailSvg(provider, spec, { view, now });
      expect(weekly).toContain(">7d</text>");
      expect(weekly).toContain(">86%</text>");
      expect(weekly).not.toContain(">36%</text>");
    }
    expect(buildProviderDetailSvg(provider, spec, { view: "highest", now }))
      .toBe(buildProviderDetailSvg(provider, spec, { view: "weekly", now }));
    const missing = { ...data, providers: { [spec.id]: { ...provider, primaryWindow: null, weeklyWindow: null } } };
    const available = buildOverviewSvg(missing, { registry, mode: "rings", now });
    expect(available).toContain(">Pool</text>");
    expect(available).toContain(">7d —</text>");
    expect(available).toContain(">5h —</text>");
    for (const mode of ["sessionBars", "sessionRings"] as const) {
      const weekly = buildOverviewSvg(data, { registry, mode, quota: "7d", now });
      expect(weekly).toContain(">SEMANAL 7D</text>");
      expect(weekly).toContain(">86%</text>");
      expect(weekly).toContain(">—</text>");
      expect(weekly).not.toContain(">36%</text>");
      expect(weekly).not.toContain(">0%</text>");
    }
    const pool = buildProviderDetailSvg(provider, spec, { view: "secondary", now });
    expect(pool).toContain("<circle");
    expect(pool).toContain(">Pool</text>");
    expect(pool).toContain(">36%</text>");
    expect(pool).toContain(new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" }).format(after(150)));
    const claude = registry.require("claude_code");
    const claudeDetail = buildProviderDetailSvg({ ...provider, primaryWindow: resetWindow }, claude, { view: "primary", now });
    expect(claudeDetail).toContain("<circle");
    expect(claudeDetail).toContain(">75%</text>");
  });

  it("mostra o maior uso da LLM, preservando 0% e distinguindo ausência de leitura", () => {
    const pool = { ...resetWindow, name: "Pool", usedPercent: 0 };
    const provider = { ...healthy, primaryWindow: null, secondaryWindow: pool };
    const highest = buildProviderDetailSvg(provider, codex, { now, view: "highest" });
    expect(highest).toContain(">0%</text>");
    expect(highest).toContain(">Pool</text>");
    expect(highest).not.toContain("stroke-dasharray");
    expect(buildProviderDetailSvg(undefined, codex, { now, view: "highest" })).toContain(">--</text>");
    const current = { ...provider, primaryWindow: resetWindow };
    expect(buildProviderDetailSvg(current, codex, { now, view: "highest" })).toContain(">75%</text>");
    expect(buildOverviewSvg({ ...summary, providers: {} }, { registry, mode: "highest" })).toContain(">Sem dados</text>");
    const onlyZero = { ...summary, providers: { [codex.id]: provider } };
    expect(buildOverviewSvg(onlyZero, { registry, mode: "highest" })).toContain(">0%</text>");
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
      expect(detail).toContain(">—</text>");
    }
  });

  it.each([
    ["5h", new Date(2026, 11, 3, 15, 20), "15:20"],
    ["7d", new Date(2026, 11, 10, 9, 15), "10/12 09:15"],
  ] as const)("exibe o reset de %s no anel Maior uso do Codex", (name, resetsAt, expected) => {
    const quota = { name, usedPercent: 41, resetsAt };
    const provider = {
      ...healthy,
      primaryWindow: name === "5h" ? quota : null,
      secondaryWindow: name === "7d" ? quota : null,
    };
    const detail = buildProviderDetailSvg(provider, codex, { view: "highest", now: new Date(2026, 11, 3, 13) });
    expect(detail).toContain(`>${name}</text>`);
    expect(detail).toContain(`>${expected}</text>`);
  });

  it.each([null, "inválido", new Date(now.getTime() - 1000)])("omite o horário de reset indisponível (%s)", (resetsAt) => {
    const provider = { ...healthy, primaryWindow: { ...resetWindow, resetsAt } };
    const detail = buildProviderDetailSvg(provider, codex, { now, view: "primary" });
    expect(detail).toContain(">—</text>");
    expect(detail).toContain(">75%</text>");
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
    const rings = await renderer.renderForAction(summary, { action: "unified", view: "overview", mode: "rings", now });
    const highest = await renderer.renderForAction(summary, { action: "unified", view: "overview", mode: "highest", now });
    const codexHighest = await renderer.renderForAction(summary, { action: "codex", view: "highest", now });
    const sessionFrames = await Promise.all((["sessionBars", "sessionRings"] as const).map((mode) =>
      renderer.renderForAction(summary, { action: "unified", view: "overview", mode, now })));
    expect(new Set([overview, rings, highest, codexHighest, ...sessionFrames].map(({ etag }) => etag)).size).toBe(6);
    for (const { width, height } of sessionFrames) expect([width, height]).toEqual([196, 196]);
    const detail = await renderer.renderProviderDetail(summary, OPENAI_CODEX_ID, { now });
    expect(await renderer.renderForAction(summary, { action: "unified", view: OPENAI_CODEX_ID, now }))
      .toMatchObject({ etag: detail.etag, cacheHit: true });
    expect(await renderer.renderForAction(summary, { action: "codex", now })).toMatchObject({ etag: detail.etag });
    const secondary = await renderer.renderForAction(summary, { action: "antigravity", view: "secondary", now });
    expect(secondary.etag).not.toBe(detail.etag);
    expect(await renderer.renderForAction(summary, { action: "pool", now })).toMatchObject({ etag: secondary.etag });
    expect(await renderer.renderForAction(summary, { action: "session", mode: "rings", now }))
      .toMatchObject({ etag: sessionFrames[1]!.etag });
    const weekly = await renderer.renderForAction(summary, { action: "weekly", mode: "rings", now });
    expect(weekly.etag).not.toBe(sessionFrames[1]!.etag);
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

  it("reutiliza a imagem enquanto a hora de reset e os demais campos visíveis não mudam", async () => {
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
    expect(await detail(data, { now: after(60) })).toMatchObject({ cacheHit: true });
    expect(await detail(data, { now: after(150) })).toMatchObject({ cacheHit: false });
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

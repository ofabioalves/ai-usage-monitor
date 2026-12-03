import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { CLAUDE_CODE_ID, GOOGLE_ANTIGRAVITY_ID, OPENAI_CODEX_ID, ProviderRegistry } from "../src/domain/index.js";
import { PluginController, type ImageCommand, type UlanziTransport } from "../src/plugin/controller.js";
import { MockUsageSource } from "../src/plugin/mockSource.js";
import { ACTION_ROUTES, PLUGIN_UUID } from "../src/plugin/routes.js";
import type { KeyImageRenderer } from "../src/renderer/index.js";
import en from "../ulanzi-plugin/com.ulanzi.aiusagemonitor.ulanziPlugin/en.json";
import manifest from "../ulanzi-plugin/com.ulanzi.aiusagemonitor.ulanziPlugin/manifest.json";
import pt from "../ulanzi-plugin/com.ulanzi.aiusagemonitor.ulanziPlugin/pt_PT.json";

const uuid = (suffix: string) => `${PLUGIN_UUID}.${suffix}`;

describe("Pacote do Ulanzi Studio", () => {
  it("declara as sete Actions híbridas, uma entrada de estado e os locales na mesma ordem", () => {
    expect(manifest.UUID.split(".")).toHaveLength(4);
    expect(manifest.UUID).toBe(PLUGIN_UUID);
    expect(manifest.Type).toBe("JavaScript");
    expect(manifest.CodePath).toBe("dist/app.js");
    expect(manifest.PrivateAPI).toBe(false);
    expect(manifest.Software.MinVersion).toBe("3.3.0");
    const ids = ["unified", "codex", "claude", "antigravity", "session", "weekly", "pool"].map(uuid);
    expect(manifest.Actions.map(({ UUID }) => UUID)).toEqual(ids);
    expect(Object.keys(ACTION_ROUTES)).toEqual(ids);
    for (const action of manifest.Actions) {
      expect(action.UUID.split(".")).toHaveLength(5);
      expect(action.Icon.trim()).toBeTruthy();
      expect(action.PropertyInspectorPath).toBe("property-inspector/index.html");
      expect(action.Controllers).toEqual(["Keypad"]);
      expect(action.Devices).toEqual(["D200", "D200H", "D200X"]);
      expect(action.state).toBe(0);
      expect(action.DisableAutomaticStates).toBe(true);
      expect(action.SupportedInMultiActions).toBe(false);
      expect(action.States).toHaveLength(1);
      expect(action.States[0]?.Name.trim()).toBeTruthy();
    }
    for (const locale of [en, pt]) {
      expect(locale.Actions.map(({ UUID }) => UUID)).toEqual(ids);
      expect(locale.Name && locale.Description && locale.Detail).toBeTruthy();
      expect(locale.Localization.Ready).toBeTruthy();
      expect(locale.Localization.sessionBars && locale.Localization.sessionRings).toBeTruthy();
      expect(locale.Actions.every(({ Name, Description }) => Name.trim() && Description.trim())).toBe(true);
    }
  });

  it("inclui os sete ícones PNG de 196 × 196 px", () => {
    const resources = [
      manifest.Icon,
      manifest.CategoryIcon,
      ...manifest.Actions.map(({ Icon }) => Icon),
      ...manifest.Actions.map(({ States }) => States[0]!.Image),
      "resources/offline.png",
    ];
    expect(new Set(resources).size).toBe(7);
    for (const resource of resources) {
      const file = new URL(`../ulanzi-plugin/com.ulanzi.aiusagemonitor.ulanziPlugin/${resource}`, import.meta.url);
      const bytes = readFileSync(file);
      expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
      expect(bytes.toString("ascii", 12, 16)).toBe("IHDR");
      expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([196, 196]);
    }
  });
});

function createController(imageCmd?: ImageCommand, registry = ProviderRegistry.default()) {
  let now = 0;
  const clock = () => now;
  const mock = new MockUsageSource({ clock });
  const source = {
    getSnapshot: vi.fn(() => mock.getSnapshot()),
    triggerRefresh: vi.fn((provider?: string | null) => mock.triggerRefresh(provider)),
  };
  const renderForAction = vi.fn<KeyImageRenderer["renderForAction"]>(async (snapshot, options) => {
    const { action, view, page, mode, syncActive } = options;
    const etag = JSON.stringify([action, view, page, mode, syncActive, Object.values(snapshot.providers).map((p) => p.primaryWindow?.usedPercent)]);
    return { pngBytes: new Uint8Array(), dataUri: `data:image/png;base64,${etag}`, etag, width: 196, height: 196, cacheHit: false };
  });
  const transport = {
    setImage: vi.fn<UlanziTransport["setImage"]>(),
    setBaseDataIcon: vi.fn<UlanziTransport["setBaseDataIcon"]>(),
  };
  const controller = new PluginController({ clock, registry, source, renderer: { renderForAction }, transport, imageCmd });
  const add = (context: string, suffix = "unified") => controller.handleAdd({ context, uuid: uuid(suffix) });
  const advanceTime = (duration: number) => { now += duration; };
  const press = async (context: string, duration: number) => {
    controller.handleKeyDown({ context });
    advanceTime(duration);
    await controller.handleKeyUp({ context });
  };
  return { controller, source, transport, renderForAction, add, press, advanceTime };
}

describe("PluginController", () => {
  it("aplica o modo inicial restaurado e atualiza só a tecla configurada", async () => {
    const { controller, press, renderForAction } = createController();
    await controller.handleAdd({ context: "a", uuid: uuid("unified"), settings: { initialMode: "rings" } });
    await controller.handleAdd({ context: "b", uuid: uuid("unified"), settings: { initialMode: "highest" } });
    expect(renderForAction.mock.calls.map(([, options]) => options.mode)).toEqual(["rings", "bars"]);
    await controller.handleSettings({ context: "a", settings: { initialMode: "sessionBars" } });
    await controller.handleSettings({ context: "a", settings: { initialMode: "summary" } });
    await press("a", 50);
    await controller.handleSettings({ context: "a", settings: { initialMode: "sessionBars" } });
    expect(renderForAction.mock.calls.map(([, options]) => options.mode)).toEqual(["rings", "bars", "sessionBars", "sessionRings"]);
    await controller.handleAdd({ context: "c", uuid: uuid("codex"), settings: { initialMode: "summary" } });
    expect(renderForAction.mock.lastCall?.[1].view).toBe("summary");
  });

  it.each(["sessionBars", "sessionRings"])("restaura %s como visualização inicial da tecla unificada", async (mode) => {
    const { controller, renderForAction } = createController();
    await controller.handleAdd({ context: "u", uuid: uuid("unified"), settings: { initialMode: mode } });
    expect(renderForAction.mock.lastCall?.[1]).toMatchObject({ view: "overview", mode, page: 0 });
  });

  it("envia o frame inicial e alterna a visão de duas instâncias de forma independente", async () => {
    const { add, press, transport, renderForAction } = createController("setImage");
    await add("a", "codex");
    await add("b", "codex");
    await press("a", 599);
    await press("a", 80);
    await press("b", 70);
    await press("a", 40);
    expect(transport.setImage.mock.calls.map(([context]) => context)).toEqual(["a", "b", "a", "a", "b", "a"]);
    expect(renderForAction.mock.calls.map(([, options]) => options.view)).toEqual([
      "highest", "highest", "summary", "primary", "summary", "secondary",
    ]);
    expect(transport.setImage.mock.calls[0]?.[1]).toEqual({
      isDefault: false, icons: { source: "base64", base64: expect.stringMatching(/^data:image\/png;base64,/) },
    });
    expect(transport.setBaseDataIcon).not.toHaveBeenCalled();
  });

  it("exibe SYNC antes do refresh e atualiza todos ou o provedor da Action dedicada", async () => {
    const { add, press, controller, source, renderForAction, transport } = createController();
    await add("u");
    await press("u", 600);
    expect(source.triggerRefresh).toHaveBeenLastCalledWith(null);
    const syncCall = transport.setImage.mock.invocationCallOrder[1]!;
    const refreshCall = source.triggerRefresh.mock.invocationCallOrder[0]!;
    const finalCall = transport.setImage.mock.invocationCallOrder[2]!;
    expect(syncCall).toBeLessThan(refreshCall);
    expect(refreshCall).toBeLessThan(finalCall);
    expect(renderForAction.mock.calls.slice(-2).map(([, options]) => options.syncActive)).toEqual([true, false]);
    await controller.handleRun({ context: "u" });
    expect(renderForAction).toHaveBeenCalledTimes(3);
    for (const mode of ["rings", "sessionBars", "sessionRings"]) {
      await press("u", 101);
      expect(renderForAction.mock.lastCall?.[1].mode).toBe(mode);
      await press("u", 700);
      expect(source.triggerRefresh).toHaveBeenLastCalledWith(null);
    }
    await press("u", 101);
    expect(renderForAction.mock.lastCall?.[1].mode).toBe("bars");
    await press("u", 700);
    expect(source.triggerRefresh).toHaveBeenLastCalledWith(null);
    await add("c", "claude");
    await press("c", 600);
    expect(source.triggerRefresh).toHaveBeenLastCalledWith(CLAUDE_CODE_ID);
    expect(source.triggerRefresh).toHaveBeenCalledTimes(6);
  });

  it("ignora keyup isolado e usa run só antes de receber keydown no contexto", async () => {
    const { add, press, controller, source, renderForAction } = createController();
    await add("a", "antigravity");
    await controller.handleKeyUp({ context: "a" });
    expect(renderForAction).toHaveBeenCalledTimes(1);
    await controller.handleRun({ context: "a" });
    await press("a", 30);
    await controller.handleRun({ context: "a" });
    await controller.handleKeyUp({ context: "a" });
    expect(renderForAction.mock.calls.map(([, options]) => options.view)).toEqual(["highest", "summary", "primary"]);
    expect(source.triggerRefresh).not.toHaveBeenCalled();
  });

  it("percorre a cota semanal do Antigravity quando também há uma cota de 5h", async () => {
    const { add, press, controller, source, renderForAction } = createController();
    const snapshot = source.getSnapshot();
    const antigravity = snapshot.providers[GOOGLE_ANTIGRAVITY_ID]!;
    antigravity.primaryWindow = { ...antigravity.primaryWindow!, usedPercent: 90 };
    source.getSnapshot.mockReturnValue(snapshot);
    await add("a", "antigravity");
    for (let step = 0; step < 3; step++) await press("a", 50);
    expect(renderForAction.mock.calls.map(([, options]) => options.view)).toEqual(["highest", "summary", "weekly", "secondary"]);

    antigravity.primaryWindow = antigravity.weeklyWindow;
    antigravity.weeklyWindow = null;
    await controller.pollActiveInstances();
    renderForAction.mockClear();
    for (let step = 0; step < 3; step++) await press("a", 50);
    expect(renderForAction.mock.calls.map(([, options]) => options.view)).toEqual(["highest", "summary", "secondary"]);
  });

  it.each([
    ["claude", CLAUDE_CODE_ID, "secondary"],
    ["antigravity", GOOGLE_ANTIGRAVITY_ID, "weekly"],
  ] as const)("pula a cota mais usada de %s e devolve seu detalhe ao ciclo quando a maior muda", async (action, id, weeklyView) => {
    const { add, press, source, renderForAction } = createController();
    const snapshot = source.getSnapshot();
    const provider = snapshot.providers[id]!;
    source.getSnapshot.mockReturnValue(snapshot);
    await add("a", action);
    for (let step = 0; step < 3; step++) await press("a", 50);
    const initial = renderForAction.mock.calls.map(([, options]) => options.view);
    expect(initial).toEqual(["highest", "summary", "primary", action === "claude" ? "highest" : "secondary"]);
    if (action === "antigravity") await press("a", 50);
    provider.primaryWindow = { ...provider.primaryWindow!, usedPercent: 100 };
    renderForAction.mockClear();
    await press("a", 50);
    await press("a", 50);
    expect(renderForAction.mock.calls.map(([, options]) => options.view)).toEqual(["summary", weeklyView]);
  });

  it("pula a janela ausente, permite uma janela com 0% e sai dela se deixar de existir", async () => {
    const { add, press, controller, source, renderForAction } = createController();
    const snapshot = source.getSnapshot();
    const codex = snapshot.providers[OPENAI_CODEX_ID]!;
    codex.secondaryWindow = null;
    source.getSnapshot.mockReturnValue(snapshot);
    await add("a", "codex");
    for (let step = 0; step < 2; step++) await press("a", 50);
    expect(renderForAction.mock.calls.map(([, options]) => options.view)).toEqual(["highest", "primary", "highest"]);
    codex.secondaryWindow = { name: "7d", usedPercent: 0, resetsAt: null };
    for (let step = 0; step < 3; step++) await press("a", 50);
    expect(renderForAction.mock.calls.slice(-3).map(([, options]) => options.view)).toEqual(["summary", "primary", "secondary"]);
    codex.secondaryWindow = null;
    await controller.pollActiveInstances();
    expect(renderForAction.mock.lastCall?.[1].view).toBe("highest");
  });

  it.each([
    ["highest", "primaryWindow", ["highest", "secondary", "highest"]],
    ["summary", "primaryWindow", ["summary", "highest", "summary"]],
    ["summary", "secondaryWindow", ["summary", "highest", "summary"]],
  ] as const)("evita duplicação no Codex com modo inicial %s e sem %s", async (initialMode, missing, views) => {
    const { press, controller, source, renderForAction } = createController();
    const snapshot = source.getSnapshot();
    snapshot.providers[OPENAI_CODEX_ID]![missing] = null;
    source.getSnapshot.mockReturnValue(snapshot);
    await controller.handleAdd({ context: "a", uuid: uuid("codex"), settings: { initialMode } });
    await press("a", 50);
    await press("a", 50);
    expect(renderForAction.mock.calls.map(([, options]) => options.view)).toEqual(views);
  });

  it("deduplica o polling, limpa a pressão ao desativar, força re-sync e remove contextos", async () => {
    const { add, advanceTime, controller, source, transport, renderForAction } = createController();
    const context = "a";
    await add(context, "claude");
    await controller.pollActiveInstances();
    expect(transport.setImage).toHaveBeenCalledTimes(1);
    controller.handleKeyDown({ context });
    await controller.handleSetActive({ context, active: false });
    const before = renderForAction.mock.calls.length;
    await controller.pollActiveInstances();
    expect(renderForAction).toHaveBeenCalledTimes(before);
    await controller.handleSetActive({ context, active: true });
    expect(transport.setImage).toHaveBeenCalledTimes(2);
    advanceTime(5000);
    await controller.handleKeyUp({ context });
    expect(source.triggerRefresh).not.toHaveBeenCalled();
    expect(renderForAction).toHaveBeenCalledTimes(before + 1);
    await controller.pollActiveInstances();
    expect(transport.setImage).toHaveBeenCalledTimes(3);
    controller.handleClear({ param: [{ context }] });
    await controller.pollActiveInstances();
    await controller.handleSetActive({ context, active: true });
    expect(transport.setImage).toHaveBeenCalledTimes(3);
  });

  it("descarta um frame que termina após o contexto ser desativado", async () => {
    const { add, controller, transport, renderForAction } = createController();
    let finish!: (frame: Awaited<ReturnType<KeyImageRenderer["renderForAction"]>>) => void;
    renderForAction.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const pending = add("a", "codex");
    await controller.handleSetActive({ context: "a", active: false });
    finish({ pngBytes: new Uint8Array(), dataUri: "", etag: "", width: 196, height: 196, cacheHit: false });
    await pending;
    expect(transport.setImage).not.toHaveBeenCalled();
  });

  it("usa setBaseDataIcon por opção ou variável de ambiente, enviando texto vazio", async () => {
    const explicit = createController("setBaseDataIcon");
    await explicit.add("a");
    expect(explicit.transport.setBaseDataIcon).toHaveBeenCalledWith("a", expect.stringContaining("data:image/png;base64,"), "");
    expect(explicit.transport.setImage).not.toHaveBeenCalled();
    vi.stubEnv("ULANZI_IMAGE_CMD", "setBaseDataIcon");
    try {
      const environment = createController();
      await environment.add("b");
      expect(environment.transport.setBaseDataIcon).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("alterna pelas páginas das quatro visualizações da Visão Geral", async () => {
    const registry = ProviderRegistry.default();
    registry.register({ ...registry.require(OPENAI_CODEX_ID), id: "xai_grok", actionSuffix: "grok" });
    const { add, press, renderForAction } = createController("setImage", registry);
    await add("u");
    for (let step = 0; step < 8; step++) await press("u", 42);
    expect(renderForAction.mock.calls.map(([, { view, page, mode }]) => [view, page, mode])).toEqual([
      ["overview", 0, "bars"], ["overview", 1, "bars"], ["overview", 0, "rings"], ["overview", 1, "rings"],
      ["overview", 0, "sessionBars"], ["overview", 1, "sessionBars"],
      ["overview", 0, "sessionRings"], ["overview", 1, "sessionRings"], ["overview", 0, "bars"],
    ]);
  });

  it.each(["session", "weekly"])("alterna barras e anéis e atualiza todos na Action %s", async (action) => {
    const { controller, press, renderForAction, source } = createController();
    await controller.handleAdd({ context: "w", uuid: uuid(action), settings: { initialMode: "rings" } });
    await press("w", 40);
    await press("w", 40);
    expect(renderForAction.mock.calls.map(([, { mode }]) => mode)).toEqual(["rings", "bars", "rings"]);
    await press("w", 600);
    expect(source.triggerRefresh).toHaveBeenCalledWith(null);
  });

  it("mantém a Action Pool no gráfico e atualiza o Antigravity", async () => {
    const { add, press, transport, source } = createController("setImage");
    await add("p", "pool");
    await press("p", 40);
    expect(transport.setImage).toHaveBeenCalledTimes(1);
    await press("p", 600);
    expect(source.triggerRefresh).toHaveBeenCalledWith(GOOGLE_ANTIGRAVITY_ID);
  });
});

describe("MockUsageSource", () => {
  it("avança a cada 5 s, preserva resets e aplica cooldown de 1 s por provedor", () => {
    let now = 0;
    const source = new MockUsageSource({ clock: () => now });
    const snapshot = () => source.getSnapshot().providers;
    const used = (provider: string) => snapshot()[provider]?.primaryWindow?.usedPercent;
    const original = snapshot();
    expect(Object.keys(original)).toEqual([OPENAI_CODEX_ID, CLAUDE_CODE_ID, GOOGLE_ANTIGRAVITY_ID]);
    now = 4999;
    expect(snapshot()).toEqual(original);
    now = 5000;
    expect(used(OPENAI_CODEX_ID)).toBe(33);
    expect(snapshot()[OPENAI_CODEX_ID]?.primaryWindow?.resetsAt).toEqual(original[OPENAI_CODEX_ID]?.primaryWindow?.resetsAt);
    source.triggerRefresh(OPENAI_CODEX_ID);
    expect(used(OPENAI_CODEX_ID)).toBe(34);
    source.triggerRefresh(null);
    expect(used(OPENAI_CODEX_ID)).toBe(34);
    expect(used(CLAUDE_CODE_ID)).toBe(65);
    now = 5999;
    source.triggerRefresh(OPENAI_CODEX_ID);
    expect(used(OPENAI_CODEX_ID)).toBe(34);
    now = 6000;
    source.triggerRefresh(OPENAI_CODEX_ID);
    expect(used(OPENAI_CODEX_ID)).toBe(35);
  });
});

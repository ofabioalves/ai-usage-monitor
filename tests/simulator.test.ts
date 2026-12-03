import { once } from "node:events";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { GOOGLE_ANTIGRAVITY_ID, OPENAI_CODEX_ID } from "../src/domain/index.js";
import { SimulatorUsageSource } from "../src/simulator/scenarios.js";
import { startSimulator } from "../src/simulator/server.js";

const clock = () => Date.UTC(2026, 11, 2, 12);

it("entrega os presets com janela ausente, zero, limite e retry", () => {
  const source = new SimulatorUsageSource(clock);
  source.setScenario("missing");
  expect(source.getSnapshot().providers[OPENAI_CODEX_ID]?.secondaryWindow).toBeNull();
  source.setScenario("zero");
  expect(source.getSnapshot().providers[GOOGLE_ANTIGRAVITY_ID]?.secondaryWindow).toMatchObject({ usedPercent: 0 });
  source.setScenario("near_limit");
  expect(source.getSnapshot().providers[OPENAI_CODEX_ID]?.primaryWindow).toMatchObject({ usedPercent: 96 });
  source.setScenario("rate_limited");
  expect(source.getSnapshot().providers[GOOGLE_ANTIGRAVITY_ID]).toMatchObject({
    status: "rate_limited", nextRefreshAt: new Date(clock() + 900_000),
  });
});

it("serve PNGs, mantém Actions repetidas independentes e aplica o limiar de 600 ms", async () => {
  const { server, url } = await startSimulator({
    port: 0, assetsDir: resolve("src/simulator"), clock, refreshDelayMs: 0,
  });
  const command = (payload: unknown) => fetch(`${url}/api/command`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const getState = async () => {
    const response = await fetch(`${url}/api/state`);
    expect(response.status).toBe(200);
    return response.json() as Promise<{ scenario: string; slots: { action: string | null; image: string | null }[] }>;
  };

  try {
    const html = await fetch(url);
    expect(await html.text()).toContain("Simulador D200H");
    const initial = await getState();
    expect(initial.slots).toHaveLength(13);
    expect(initial.slots.slice(0, 7).map(({ action }) => action)).toEqual([
      "unified", "codex", "claude", "antigravity", "session", "weekly", "pool",
    ]);
    for (const { image } of initial.slots.slice(0, 7)) expect(image).toMatch(/^data:image\/png;base64,/);
    expect(initial.slots[7]).toEqual({ action: null, image: null });
    expect((await command({ type: "press", slot: 5, duration: 100 })).status).toBe(204);
    expect((await getState()).slots[5]?.image).not.toEqual(initial.slots[5]?.image);

    expect((await command({ type: "assign", slot: 4, action: "codex" })).status).toBe(204);
    expect((await getState()).slots[4]).toEqual(initial.slots[1]);
    expect((await command({ type: "press", slot: 4, duration: 599 })).status).toBe(204);
    const afterShort = await getState();
    expect(afterShort.slots[4]?.image).not.toEqual(initial.slots[1]?.image);
    expect(afterShort.slots[1]).toEqual(initial.slots[1]);

    expect((await command({ type: "press", slot: 4, duration: 600 })).status).toBe(204);
    const afterLong = await getState();
    expect(afterLong.slots[1]?.image).not.toEqual(initial.slots[1]?.image);
    expect(afterLong.slots[2]).toEqual(initial.slots[2]);
    expect(afterLong.slots[3]).toEqual(initial.slots[3]);

    expect((await command({ type: "scenario", scenario: "missing" })).status).toBe(204);
    expect((await getState()).scenario).toBe("missing");
    expect((await command({ type: "assign", slot: 4, action: null })).status).toBe(204);
    expect((await getState()).slots[4]).toEqual({ action: null, image: null });
    expect((await command({ type: "assign", slot: 13, action: "codex" })).status).toBe(400);
  } finally {
    const closed = once(server, "close");
    server.close();
    await closed;
  }
});

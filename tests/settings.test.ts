import { expect, it } from "vitest";
import { OPENAI_CODEX_ID, CLAUDE_CODE_ID } from "../src/domain/providers.js";
import { modeOptions, readGlobalSettings, readInitialMode } from "../src/plugin/settings.js";

it("restaura padrões quando a Action ainda não tem preferências", () => {
  expect(readInitialMode(undefined, "unified")).toBe("bars");
  expect(readInitialMode({ initialMode: "highest" }, "unified")).toBe("bars");
  expect(modeOptions("unified")).toEqual(["bars", "rings", "sessionBars", "sessionRings"]);
  expect(readInitialMode({ initialMode: "rings" }, "codex")).toBe("highest");
  expect(readInitialMode({ initialMode: "summary" }, "claude")).toBe("summary");
  expect(readInitialMode({ initialMode: "rings" }, "weekly")).toBe("rings");
  expect(readInitialMode(undefined, "pool")).toBe("rings");
  expect(readGlobalSettings(undefined)).toMatchObject({
    settings: { warningThreshold: 70, criticalThreshold: 90, pollIntervalsSeconds: { [OPENAI_CODEX_ID]: 120 } },
    errors: [],
  });
});

it("rejeita limiares fora de ordem e intervalos abaixo do cooldown ou fracionários", () => {
  const value = {
    warningThreshold: 95,
    criticalThreshold: 90,
    pollIntervalsSeconds: { [OPENAI_CODEX_ID]: 29, [CLAUDE_CODE_ID]: 120.5 },
  };
  expect(readGlobalSettings(value).errors).toEqual(["thresholdOrder", OPENAI_CODEX_ID, CLAUDE_CODE_ID]);
  const valid = readGlobalSettings({
    warningThreshold: 10, criticalThreshold: 80, pollIntervalsSeconds: { [OPENAI_CODEX_ID]: 60 },
  });
  expect(valid.errors).toEqual([]);
  expect(valid.settings.pollIntervalsSeconds[OPENAI_CODEX_ID]).toBe(60);
  expect(valid.settings.pollIntervalsSeconds[CLAUDE_CODE_ID]).toBe(240);
});

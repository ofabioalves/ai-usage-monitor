import { createDefaultConfig, OVERVIEW_MODES, type AppConfig } from "../domain/config.js";
import { ProviderRegistry } from "../domain/providers.js";
import type { ActionKind } from "./routes.js";

export const PROVIDER_MODES = ["highest", "summary"] as const;
export const UNIFIED_MODES = OVERVIEW_MODES.filter((mode) => mode !== "highest");
export type InitialMode = typeof OVERVIEW_MODES[number] | typeof PROVIDER_MODES[number];
export type GlobalSettings = Pick<AppConfig, "warningThreshold" | "criticalThreshold" | "pollIntervalsSeconds">;
export const MAX_POLL_SECONDS = 86400;

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function has(object: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}

export function modeOptions(actionKind: ActionKind | undefined): readonly InitialMode[] {
  if (actionKind === "unified") return UNIFIED_MODES;
  if (actionKind === "session" || actionKind === "weekly") return ["bars", "rings"];
  if (actionKind === "pool") return ["rings"];
  return PROVIDER_MODES;
}

export function readInitialMode(value: unknown, actionKind: ActionKind | undefined): InitialMode {
  const choices = modeOptions(actionKind);
  const mode = record(value)?.initialMode;
  return choices.find((choice) => choice === mode) ?? choices[0]!;
}

export function isValidActionSettings(value: unknown, actionKind: ActionKind | undefined): boolean {
  const input = record(value);
  return value == null || !!input && (!has(input, "initialMode") ||
    modeOptions(actionKind).some((mode) => mode === input.initialMode));
}

export function readGlobalSettings(value: unknown, registry = ProviderRegistry.default()):
  { settings: GlobalSettings; errors: string[] } {
  const defaults = createDefaultConfig(registry);
  const settings: GlobalSettings = {
    warningThreshold: defaults.warningThreshold,
    criticalThreshold: defaults.criticalThreshold,
    pollIntervalsSeconds: defaults.pollIntervalsSeconds,
  };
  const input = record(value);
  const errors: string[] = [];
  if (!input) return { settings, errors: value === undefined ? errors : ["settings"] };
  for (const field of ["warningThreshold", "criticalThreshold"] as const) {
    if (!has(input, field)) continue;
    const percent = input[field];
    if (typeof percent === "number" && Number.isInteger(percent) && percent >= 0 && percent <= 100) settings[field] = percent;
    else errors.push(field);
  }
  if (settings.warningThreshold >= settings.criticalThreshold) errors.push("thresholdOrder");
  const intervals = record(input.pollIntervalsSeconds);
  if (has(input, "pollIntervalsSeconds") && !intervals) errors.push("pollIntervalsSeconds");
  for (const spec of registry.listSpecs()) {
    if (!intervals || !has(intervals, spec.id)) continue;
    const seconds = intervals[spec.id];
    if (typeof seconds === "number" && Number.isInteger(seconds) &&
        seconds >= spec.minRefreshCooldownSeconds && seconds <= MAX_POLL_SECONDS) {
      settings.pollIntervalsSeconds[spec.id] = seconds;
    } else {
      errors.push(spec.id);
    }
  }
  return { settings, errors };
}

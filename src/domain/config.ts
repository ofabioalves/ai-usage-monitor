import { ProviderRegistry } from "./providers.js";

export const OVERVIEW_MODES = ["bars", "rings", "highest", "sessionBars", "sessionRings"] as const;

export interface AppConfig {
  warningThreshold: number;
  criticalThreshold: number;
  defaultDisplayMode: string;
  pollIntervalsSeconds: Record<string, number>;
  refreshCooldownsSeconds: Record<string, number>;
}

/** Gera os valores padrão a partir dos provedores registrados. */
export function createDefaultConfig(registry = ProviderRegistry.default()): AppConfig {
  const specs = registry.listSpecs();
  return {
    warningThreshold: 70,
    criticalThreshold: 90,
    defaultDisplayMode: "overview",
    pollIntervalsSeconds: Object.fromEntries(specs.map((spec) => [spec.id, spec.defaultPollIntervalSeconds])),
    refreshCooldownsSeconds: Object.fromEntries(specs.map((spec) => [spec.id, spec.minRefreshCooldownSeconds])),
  };
}

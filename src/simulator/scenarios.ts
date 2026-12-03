import { setTimeout as delay } from "node:timers/promises";
import { GOOGLE_ANTIGRAVITY_ID, OPENAI_CODEX_ID } from "../domain/index.js";
import { MockUsageSource, type UsageSource } from "../plugin/mockSource.js";

export const SCENARIOS = ["dynamic", "missing", "zero", "near_limit", "rate_limited"] as const;
export type Scenario = typeof SCENARIOS[number];

export class SimulatorUsageSource implements UsageSource {
  scenario: Scenario = "dynamic";
  private readonly mock: MockUsageSource;
  private retryAt = 0;

  constructor(
    private readonly clock = Date.now,
    private readonly refreshDelayMs = 650,
  ) {
    this.mock = new MockUsageSource({ clock });
  }

  setScenario(scenario: Scenario): void {
    this.scenario = scenario;
    if (scenario === "rate_limited") this.retryAt = this.clock() + 15 * 60_000;
  }

  getSnapshot() {
    const snapshot = this.mock.getSnapshot();
    const codex = snapshot.providers[OPENAI_CODEX_ID]!;
    const antigravity = snapshot.providers[GOOGLE_ANTIGRAVITY_ID]!;
    switch (this.scenario) {
      case "missing":
        codex.secondaryWindow = null;
        break;
      case "zero":
        antigravity.secondaryWindow = { ...antigravity.secondaryWindow!, usedPercent: 0 };
        break;
      case "near_limit":
        codex.primaryWindow = { ...codex.primaryWindow!, usedPercent: 96 };
        break;
      case "rate_limited":
        antigravity.status = "rate_limited";
        antigravity.nextRefreshAt = new Date(this.retryAt);
        break;
    }
    return snapshot;
  }

  async triggerRefresh(providerId?: string | null): Promise<void> {
    await delay(this.refreshDelayMs);
    this.mock.triggerRefresh(providerId);
  }
}

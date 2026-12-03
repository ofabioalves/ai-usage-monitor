import {
  CLAUDE_CODE_ID, GOOGLE_ANTIGRAVITY_ID, OPENAI_CODEX_ID, ProviderRegistry,
  type ProviderSnapshot, type QuotaWindow, type UsageSummarySnapshot,
} from "../domain/index.js";

const HOUR_MS = 3_600_000;
const PROFILES = [
  { id: OPENAI_CODEX_ID, plan: "Plus", baseline: [32, 57], secondaryHours: 168 },
  { id: CLAUDE_CODE_ID, plan: "Pro", baseline: [63, 82], secondaryHours: 168 },
  { id: GOOGLE_ANTIGRAVITY_ID, plan: "Google AI Pro", baseline: [21, 44], secondaryHours: 24 },
] as const;

export interface UsageSource {
  getSnapshot(): UsageSummarySnapshot;
  triggerRefresh(providerId?: string | null): void | Promise<void | number>;
}

export interface MockUsageSourceOptions {
  tickSeconds?: number;
  clock?: () => number;
}

/** Simula cotas com resets e refreshes independentes por provedor. */
export class MockUsageSource implements UsageSource {
  private readonly clock: () => number;
  private readonly tickMs: number;
  private readonly startedAt: number;
  private readonly refreshes = new Map<string, { at: number; count: number }>();

  constructor({ tickSeconds = 5, clock = Date.now }: MockUsageSourceOptions = {}) {
    if (!Number.isFinite(tickSeconds) || tickSeconds <= 0) {
      throw new Error("tickSeconds deve ser positivo.");
    }
    this.clock = clock;
    this.tickMs = tickSeconds * 1000;
    this.startedAt = clock();
  }

  triggerRefresh(providerId: string | null = null): void {
    const now = this.clock();
    for (const { id } of PROFILES) {
      if (providerId !== null && providerId !== id) continue;
      const previous = this.refreshes.get(id);
      if (previous && now - previous.at < 1000) continue;
      this.refreshes.set(id, { at: now, count: (previous?.count ?? 0) + 1 });
    }
  }

  getSnapshot(): UsageSummarySnapshot {
    const now = this.clock();
    const tick = Math.max(0, Math.floor((now - this.startedAt) / this.tickMs));
    const collectedAt = this.startedAt + tick * this.tickMs;
    const providers: Record<string, ProviderSnapshot> = {};
    for (const [index, { id, plan, baseline, secondaryHours }] of PROFILES.entries()) {
      const spec = mockRegistry.require(id);
      const refresh = this.refreshes.get(id);
      const window = (name: string, hours: number, initialUsage: number, usagePerTick = 0.5): QuotaWindow => {
        const duration = hours * HOUR_MS;
        const initialReset = this.startedAt + Math.round(duration * (0.27 + index * 0.13));
        const cycles = now < initialReset ? 0 : Math.floor((now - initialReset) / duration) + 1;
        const resetsAt = initialReset + cycles * duration;
        const windowTick = cycles === 0 ? tick : Math.max(0, Math.floor((now - resetsAt + duration) / this.tickMs));
        const usage = (cycles === 0 ? initialUsage : 0) + windowTick * usagePerTick + (refresh?.count ?? 0);
        return {
          name,
          usedPercent: Math.min(100, usage),
          resetsAt: new Date(resetsAt),
          windowSeconds: hours * 3600,
        };
      };
      providers[id] = {
        providerId: id,
        status: "ok",
        source: "mock",
        planLabel: plan,
        collectedAt: new Date(Math.max(collectedAt, refresh?.at ?? this.startedAt)),
        primaryWindow: window(spec.windowLabels[0], 5, baseline[0], 1),
        secondaryWindow: window(spec.windowLabels[1], secondaryHours, baseline[1]),
        ...(id === GOOGLE_ANTIGRAVITY_ID ? { weeklyWindow: window("7d", 168, 71) } : {}),
      };
    }
    return { providers, generatedAt: new Date(now) };
  }
}

const mockRegistry = ProviderRegistry.default();

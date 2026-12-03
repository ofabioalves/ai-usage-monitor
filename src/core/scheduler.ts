import {
  ProviderRegistry,
  type AppConfig, type ProviderSnapshot, type ProviderStatus, type UsageSummarySnapshot,
} from "../domain/index.js";
import type { UsageSource } from "../plugin/mockSource.js";
import { BackoffPolicy } from "./backoff.js";
import { CollectorError, type ProviderCollector } from "./collector.js";
import type { SnapshotStore } from "./store.js";

export type RefreshOutcomeStatus = "refreshed" | "coalesced" | "cooldown" | "failed" | "missing_collector";

export interface RefreshOutcome {
  readonly providerId: string;
  readonly outcome: RefreshOutcomeStatus;
  readonly nextEligibleAt: string | null;
  readonly status: ProviderStatus | null;
  readonly errorCode: string | null;
}

interface SchedulerOptions {
  registry?: ProviderRegistry;
  collectors: ReadonlyMap<string, ProviderCollector> | Record<string, ProviderCollector>;
  store: SnapshotStore;
  config?: AppConfig;
  backoffPolicy?: BackoffPolicy;
  clock?: () => number;
  wallClock?: () => Date;
  onSnapshot?: (summary: UsageSummarySnapshot, changedProviders: readonly string[]) => void;
  tickMs?: number;
}

interface PollState {
  consecutiveFailures: number;
  nextPollMs: number;
  nextEligibleMs: number;
  nextEligibleAt: string | null;
  lastSuccessMs?: number;
  inFlight?: Promise<RefreshOutcome>;
}

function isCollectorMap(collectors: SchedulerOptions["collectors"]): collectors is ReadonlyMap<string, ProviderCollector> {
  return Symbol.iterator in collectors && typeof collectors[Symbol.iterator] === "function";
}

function projectedDate(now: Date, delayMs: number): Date | null {
  const date = new Date(now.getTime() + delayMs);
  return Number.isFinite(date.getTime()) ? date : null;
}

/** Coordena polling e refresh manual com uma coleta em andamento por provedor. */
export class PollingScheduler implements UsageSource {
  private readonly registry: ProviderRegistry;
  private readonly collectors: ReadonlyMap<string, ProviderCollector>;
  private readonly store: SnapshotStore;
  private readonly config?: AppConfig;
  private readonly backoffPolicy: BackoffPolicy;
  private readonly clock: () => number;
  private readonly wallClock: () => Date;
  private readonly onSnapshot?: SchedulerOptions["onSnapshot"];
  private readonly tickMs: number;
  private readonly states = new Map<string, PollState>();
  private pollIntervalsSeconds?: Readonly<Record<string, number>>;
  private timer: ReturnType<typeof setInterval> | undefined;
  private tickInProgress = false;

  constructor({
    registry = ProviderRegistry.default(), collectors, store, config, backoffPolicy = new BackoffPolicy(),
    clock = () => performance.now(), wallClock = () => new Date(), onSnapshot, tickMs = 1000,
  }: SchedulerOptions) {
    this.registry = registry;
    this.collectors = new Map(isCollectorMap(collectors) ? collectors : Object.entries(collectors));
    this.store = store;
    this.config = config;
    this.pollIntervalsSeconds = config?.pollIntervalsSeconds;
    this.backoffPolicy = backoffPolicy;
    this.clock = clock;
    this.wallClock = wallClock;
    this.onSnapshot = onSnapshot;
    this.tickMs = tickMs;
  }

  getSnapshot(): UsageSummarySnapshot {
    return this.store.getSnapshot(this.wallClock());
  }

  async triggerRefresh(providerId?: string | null): Promise<number> {
    await this.refresh(providerId);
    return this.store.revision;
  }

  async refresh(providerId?: string | null, options?: { ignoreCooldown?: boolean }): Promise<Record<string, RefreshOutcome>> {
    const ids = providerId == null ? this.registry.orderedIds() : [this.registry.require(providerId).id];
    return this.refreshProviders(ids, options?.ignoreCooldown ?? false);
  }

  async runDuePolls(): Promise<Record<string, RefreshOutcome>> {
    const nowMs = this.clock();
    const due = this.registry.orderedIds().filter((id) => {
      const state = this.getState(id);
      return nowMs >= state.nextPollMs && nowMs >= state.nextEligibleMs;
    });
    return this.refreshProviders(due, false);
  }

  start(): void {
    if (this.timer !== undefined) return;
    this.timer = setInterval(() => {
      if (this.tickInProgress) return;
      this.tickInProgress = true;
      void this.runDuePolls().catch(() => {
        // Uma falha no tick não interrompe o polling periódico.
      }).finally(() => {
        this.tickInProgress = false;
      });
    }, this.tickMs);
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  updatePollIntervals(intervals: Readonly<Record<string, number>>): void {
    this.pollIntervalsSeconds = { ...intervals };
    for (const [providerId, state] of this.states) {
      if (state.lastSuccessMs === undefined || state.consecutiveFailures > 0) continue;
      state.nextPollMs = state.lastSuccessMs + this.pollInterval(providerId) * 1000;
    }
  }

  private pollInterval(providerId: string): number {
    return this.pollIntervalsSeconds?.[providerId] ?? this.registry.require(providerId).defaultPollIntervalSeconds;
  }

  private getState(providerId: string): PollState {
    let state = this.states.get(providerId);
    if (!state) {
      state = {
        consecutiveFailures: 0,
        nextPollMs: -Infinity,
        nextEligibleMs: -Infinity,
        nextEligibleAt: null,
      };
      this.states.set(providerId, state);
    }
    return state;
  }

  private async refreshProviders(ids: readonly string[], ignoreCooldown: boolean): Promise<Record<string, RefreshOutcome>> {
    const attempts = ids.map(async (id) => [id, await this.refreshOne(id, ignoreCooldown)] as const);
    try {
      return Object.fromEntries(await Promise.all(attempts));
    } catch (error) {
      await Promise.allSettled(attempts);
      throw error;
    }
  }

  private async refreshOne(providerId: string, ignoreCooldown: boolean): Promise<RefreshOutcome> {
    const state = this.getState(providerId);
    if (state.inFlight) return { ...await state.inFlight, outcome: "coalesced" };
    if (!ignoreCooldown && this.clock() < state.nextEligibleMs) {
      return this.getOutcome(providerId, "cooldown", state);
    }
    const collector = this.collectors.get(providerId);
    if (!collector) return this.getOutcome(providerId, "missing_collector", state);

    const collection = Promise.resolve().then(() => this.collect(providerId, collector, state));
    state.inFlight = collection;
    try {
      return await collection;
    } finally {
      state.inFlight = undefined;
    }
  }

  private async collect(providerId: string, collector: ProviderCollector, state: PollState): Promise<RefreshOutcome> {
    let snapshot: ProviderSnapshot;
    try {
      snapshot = await collector.collect(this.wallClock());
      if (snapshot.providerId !== providerId) throw new Error("ID divergente no snapshot do collector.");
    } catch (error) {
      const failure = error instanceof CollectorError ? error : new CollectorError("Falha inesperada na coleta", {
        status: "error",
        errorCode: "unexpected_error",
      });
      return this.recordFailure(providerId, state, failure);
    }

    const nowMs = this.clock();
    const now = this.wallClock();
    const spec = this.registry.require(providerId);
    const pollSeconds = this.pollInterval(providerId);
    const cooldownSeconds = this.config?.refreshCooldownsSeconds[providerId] ?? spec.minRefreshCooldownSeconds;
    state.consecutiveFailures = 0;
    state.lastSuccessMs = nowMs;
    state.nextPollMs = nowMs + pollSeconds * 1000;
    state.nextEligibleMs = nowMs + cooldownSeconds * 1000;
    state.nextEligibleAt = projectedDate(now, cooldownSeconds * 1000)?.toISOString() ?? null;
    const { summary, changed } = this.store.recordSuccess(snapshot, now);
    if (changed) this.onSnapshot?.(summary, [providerId]);
    return this.getOutcome(providerId, "refreshed", state);
  }

  private recordFailure(providerId: string, state: PollState, failure: CollectorError): RefreshOutcome {
    const nowMs = this.clock();
    const now = this.wallClock();
    const { status, errorCode, message: errorMessage, retryAfterSeconds } = failure;
    state.consecutiveFailures += 1;
    const delayMs = this.backoffPolicy.computeDelaySeconds(state.consecutiveFailures, retryAfterSeconds) * 1000;
    const nextRefreshAt = projectedDate(now, delayMs);
    state.nextEligibleMs = nowMs + delayMs;
    state.nextPollMs = state.nextEligibleMs;
    state.nextEligibleAt = nextRefreshAt?.toISOString() ?? null;
    const { summary } = this.store.recordFailure({ providerId, status, errorCode, errorMessage, now, nextRefreshAt });
    this.onSnapshot?.(summary, [providerId]);
    return this.getOutcome(providerId, "failed", state);
  }

  private getOutcome(providerId: string, outcome: RefreshOutcomeStatus, state: PollState): RefreshOutcome {
    const current = this.store.getProvider(providerId);
    return {
      providerId,
      outcome,
      nextEligibleAt: state.nextEligibleAt,
      status: current?.status ?? null,
      errorCode: current?.errorCode ?? null,
    };
  }
}

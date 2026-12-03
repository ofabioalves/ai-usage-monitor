import { performance } from "node:perf_hooks";
import { criticalWindow, OPENAI_CODEX_ID, ProviderRegistry } from "../domain/index.js";
import { overviewPageCount, type KeyImageRenderer, type OverviewMode } from "../renderer/index.js";
import type { UsageSource } from "./mockSource.js";
import { actionRoute, type ActionKind } from "./routes.js";
import { isValidActionSettings, readInitialMode, UNIFIED_MODES } from "./settings.js";

export interface UlanziImageOptions {
  isDefault: false;
  icons: { source: "base64"; base64: string };
}

export interface UlanziTransport {
  setImage(context: string, options: UlanziImageOptions): void;
  setBaseDataIcon(context: string, data: string, text: string): void;
  logMessage?(message: string, level?: string): void;
}

export type ImageCommand = "setImage" | "setBaseDataIcon";
export interface ContextMessage { context: string }
export interface SettingsMessage extends ContextMessage { settings?: unknown }
export interface AddMessage extends SettingsMessage { uuid: string }
export interface SetActiveMessage extends ContextMessage { active: boolean }
export interface ClearMessage { param?: readonly ContextMessage[] | null }

interface ActionView {
  view: string;
  page?: number;
  mode?: OverviewMode;
}

export interface ActionState {
  readonly context: string;
  readonly actionUuid: string;
  readonly actionKind: ActionKind;
  readonly views: readonly ActionView[];
  readonly providerId: string | null;
  active: boolean;
  viewIndex: number;
  lastEtag: string | null;
  keydownAt: number | null;
  sawKeyDown: boolean;
}

interface ActionInstance extends ActionState {
  initialViewIndex: number;
  revision: number;
  refreshes: number;
}

function initialViewIndex(views: readonly ActionView[], actionKind: ActionKind, settings: unknown): number {
  const mode = readInitialMode(settings, actionKind);
  return Math.max(0, views.findIndex((view) => (view.mode ?? view.view) === mode));
}

type UsageSnapshot = ReturnType<UsageSource["getSnapshot"]>;

function isViewAvailable(view: string, state: ActionInstance, snapshot: UsageSnapshot): boolean {
  const { providerId } = state;
  if (providerId === null) return true;
  const provider = Object.hasOwn(snapshot.providers, providerId) ? snapshot.providers[providerId] : undefined;
  const hasPrimary = provider?.primaryWindow != null;
  const hasSecondary = provider?.secondaryWindow != null;
  const singleCodexWindow = providerId === OPENAI_CODEX_ID && hasPrimary !== hasSecondary;
  const preferSummary = state.views[state.initialViewIndex]?.view === "summary";
  if (view === "summary") return !singleCodexWindow || preferSummary;
  if (view !== "primary" && view !== "weekly" && view !== "secondary") return true;

  const window = view === "primary" ? provider?.primaryWindow
    : view === "weekly" ? provider?.weeklyWindow : provider?.secondaryWindow;
  if (!window || (singleCodexWindow && preferSummary)) return false;
  if (provider && (state.actionKind === "claude" || state.actionKind === "antigravity")) {
    return window !== criticalWindow(provider);
  }
  return true;
}

export interface PluginControllerOptions {
  transport: UlanziTransport;
  renderer: Pick<KeyImageRenderer, "renderForAction">;
  source: UsageSource;
  registry?: ProviderRegistry;
  imageCmd?: ImageCommand;
  clock?: () => number;
}

/** Coordena as Actions do Studio e deduplica os frames de cada contexto. */
export class PluginController {
  private readonly instances = new Map<string, ActionInstance>();
  private readonly clock: () => number;
  private readonly registry: ProviderRegistry;
  readonly imageCmd: ImageCommand;

  constructor(private readonly options: PluginControllerOptions) {
    this.clock = options.clock ?? (() => performance.now());
    this.registry = options.registry ?? ProviderRegistry.default();
    this.imageCmd = options.imageCmd ?? (process.env.ULANZI_IMAGE_CMD === "setBaseDataIcon" ? "setBaseDataIcon" : "setImage");
  }

  async handleAdd({ context, uuid, settings }: AddMessage): Promise<void> {
    const route = actionRoute(uuid);
    if (!route) return;

    const providerCount = this.registry.orderedIds().length;
    const overviewViews = (modes: readonly OverviewMode[], pageMode?: OverviewMode) =>
      modes.flatMap((mode) => Array.from({ length: overviewPageCount(pageMode ?? mode, providerCount) },
        (_, page) => ({ view: "overview", mode, page })));
    let views: ActionView[];
    if (route.actionKind === "unified") {
      views = overviewViews(UNIFIED_MODES);
    } else if (route.quota === "Pool") {
      views = [{ view: "overview", mode: "rings", page: 0 }];
    } else if (route.quota) {
      views = overviewViews(["bars", "rings"], "sessionBars");
    } else {
      views = route.views.map((view) => ({ view }));
    }
    const first = initialViewIndex(views, route.actionKind, settings);
    const state: ActionInstance = {
      context, actionUuid: uuid, actionKind: route.actionKind, views, providerId: route.providerId,
      active: true, viewIndex: first, initialViewIndex: first, lastEtag: null, keydownAt: null,
      sawKeyDown: false, revision: 0, refreshes: 0,
    };
    this.instances.set(context, state);
    await this.pushFrame(state);
  }

  async handleSettings({ context, settings }: SettingsMessage): Promise<void> {
    const state = this.instances.get(context);
    if (!state) return;
    if (!isValidActionSettings(settings, state.actionKind)) return;
    const first = initialViewIndex(state.views, state.actionKind, settings);
    if (first === state.initialViewIndex) return;
    state.initialViewIndex = first;
    state.viewIndex = first;
    state.revision++;
    await this.pushFrame(state);
  }

  async handleSetActive({ context, active }: SetActiveMessage): Promise<void> {
    const state = this.instances.get(context);
    if (!state) return;
    state.active = active;
    state.revision++;
    if (!active) {
      state.keydownAt = null;
      return;
    }
    state.lastEtag = null;
    await this.pushFrame(state);
  }

  handleKeyDown({ context }: ContextMessage): void {
    const state = this.instances.get(context);
    if (!state?.active) return;
    state.keydownAt ??= this.clock();
    state.sawKeyDown = true;
  }

  async handleKeyUp({ context }: ContextMessage): Promise<void> {
    const state = this.instances.get(context);
    if (!state?.active || state.keydownAt === null) return;
    const duration = this.clock() - state.keydownAt;
    state.keydownAt = null;
    if (duration < 600) {
      await this.advance(state);
      return;
    }

    state.refreshes++;
    state.revision++;
    try {
      await this.pushFrame(state);
      await this.options.source.triggerRefresh(state.providerId);
    } finally {
      state.refreshes--;
      state.revision++;
      await this.pushFrame(state);
    }
  }

  async handleRun({ context }: ContextMessage): Promise<void> {
    const state = this.instances.get(context);
    if (state?.active && !state.sawKeyDown) await this.advance(state);
  }

  handleClear({ param }: ClearMessage): void {
    for (const { context } of param ?? []) this.instances.delete(context);
  }

  async pollActiveInstances(): Promise<void> {
    const active = [...this.instances.values()].filter((state) => state.active);
    if (active.length === 0) return;
    const snapshot = this.options.source.getSnapshot();
    const results = await Promise.allSettled(active.map((state) => this.pushFrame(state, snapshot)));
    const failed = results.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
  }

  private async advance(state: ActionInstance): Promise<void> {
    const snapshot = this.options.source.getSnapshot();
    do {
      state.viewIndex = (state.viewIndex + 1) % state.views.length;
    } while (!isViewAvailable(state.views[state.viewIndex]!.view, state, snapshot));
    state.revision++;
    await this.pushFrame(state, snapshot);
  }

  private async pushFrame(state: ActionInstance, snapshot?: UsageSnapshot): Promise<void> {
    if (!state.active || this.instances.get(state.context) !== state) return;
    const summary = snapshot ?? this.options.source.getSnapshot();
    if (!isViewAvailable(state.views[state.viewIndex]!.view, state, summary)) {
      state.viewIndex = state.initialViewIndex;
      state.revision++;
    }
    const revision = state.revision;
    const frame = await this.options.renderer.renderForAction(summary, {
      action: state.actionUuid,
      page: 0,
      ...state.views[state.viewIndex]!,
      syncActive: state.refreshes > 0,
      now: new Date(summary.generatedAt),
    });
    if (state.revision !== revision || this.instances.get(state.context) !== state || state.lastEtag === frame.etag) return;

    const { transport } = this.options;
    if (this.imageCmd === "setBaseDataIcon") {
      transport.setBaseDataIcon(state.context, frame.dataUri, "");
    } else {
      transport.setImage(state.context, { isDefault: false, icons: { source: "base64", base64: frame.dataUri } });
    }
    state.lastEtag = frame.etag;
  }
}

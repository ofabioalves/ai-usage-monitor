import { CLAUDE_CODE_ID, GOOGLE_ANTIGRAVITY_ID, OPENAI_CODEX_ID } from "../domain/providers.js";

export const PLUGIN_UUID = "com.ulanzi.ulanzistudio.aiusagemonitor";

export type ActionKind = "unified" | "codex" | "claude" | "antigravity" | "session" | "weekly" | "pool";

export interface ActionRoute {
  readonly actionKind: ActionKind;
  readonly views: readonly string[];
  readonly providerId: string | null;
  readonly quota?: "5h" | "7d" | "Pool";
}

const PROVIDER_VIEWS = ["highest", "summary", "primary", "secondary"] as const;

export const ACTION_ROUTES: Readonly<Record<string, ActionRoute>> = {
  [`${PLUGIN_UUID}.unified`]: {
    actionKind: "unified", views: ["overview"], providerId: null,
  },
  [`${PLUGIN_UUID}.codex`]: { actionKind: "codex", views: PROVIDER_VIEWS, providerId: OPENAI_CODEX_ID },
  [`${PLUGIN_UUID}.claude`]: { actionKind: "claude", views: PROVIDER_VIEWS, providerId: CLAUDE_CODE_ID },
  [`${PLUGIN_UUID}.antigravity`]: {
    actionKind: "antigravity", views: ["highest", "summary", "primary", "weekly", "secondary"], providerId: GOOGLE_ANTIGRAVITY_ID,
  },
  [`${PLUGIN_UUID}.session`]: { actionKind: "session", views: ["overview"], providerId: null, quota: "5h" },
  [`${PLUGIN_UUID}.weekly`]: { actionKind: "weekly", views: ["overview"], providerId: null, quota: "7d" },
  [`${PLUGIN_UUID}.pool`]: {
    actionKind: "pool", views: ["overview"], providerId: GOOGLE_ANTIGRAVITY_ID, quota: "Pool",
  },
};

export function actionRoute(uuid: string): ActionRoute | undefined {
  return Object.prototype.hasOwnProperty.call(ACTION_ROUTES, uuid) ? ACTION_ROUTES[uuid] : undefined;
}

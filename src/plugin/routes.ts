import { CLAUDE_CODE_ID, GOOGLE_ANTIGRAVITY_ID, OPENAI_CODEX_ID } from "../domain/index.js";

export const PLUGIN_UUID = "com.ulanzi.ulanzistudio.aiusagemonitor";

export type ActionKind = "unified" | "codex" | "claude" | "antigravity";

export interface ActionRoute {
  readonly actionKind: ActionKind;
  readonly views: readonly string[];
  readonly providerId: string | null;
}

const PROVIDER_VIEWS = ["highest", "summary", "primary", "secondary"] as const;

export const ACTION_ROUTES: Readonly<Record<string, ActionRoute>> = {
  [`${PLUGIN_UUID}.unified`]: {
    actionKind: "unified", views: ["overview", OPENAI_CODEX_ID, CLAUDE_CODE_ID, GOOGLE_ANTIGRAVITY_ID], providerId: null,
  },
  [`${PLUGIN_UUID}.codex`]: { actionKind: "codex", views: PROVIDER_VIEWS, providerId: OPENAI_CODEX_ID },
  [`${PLUGIN_UUID}.claude`]: { actionKind: "claude", views: PROVIDER_VIEWS, providerId: CLAUDE_CODE_ID },
  [`${PLUGIN_UUID}.antigravity`]: { actionKind: "antigravity", views: PROVIDER_VIEWS, providerId: GOOGLE_ANTIGRAVITY_ID },
};

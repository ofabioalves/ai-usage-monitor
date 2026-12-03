import {
  computeSeverity,
  criticalWindow,
  formatCountdown,
  formatPercent,
  resetInSeconds,
  type AppConfig,
  type ProviderRegistry,
  type ProviderSnapshot,
  type ProviderSpec,
  type QuotaWindow,
  type UsageSummarySnapshot,
} from "../domain/index.js";
import { DARK_THEME, statusBadge, statusColor, type RenderTheme } from "./theme.js";

export const OVERVIEW_PAGE_SIZE = 3;
export type ProviderView = "summary" | "primary" | "secondary";

export interface SvgOptions {
  config?: AppConfig;
  theme?: RenderTheme;
  fontFamily?: string;
  syncActive?: boolean;
  now?: Date;
}

export interface OverviewSvgOptions extends SvgOptions {
  registry: ProviderRegistry;
  page?: number;
}

export interface ProviderDetailSvgOptions extends SvgOptions {
  view?: ProviderView;
}

const XML_ENTITIES: Record<string, string> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;",
};
const graphemes = new Intl.Segmenter("pt-BR", { granularity: "grapheme" });

function escapeXml(value: string): string {
  return value.replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "�")
    .replace(/[&<>"']/g, (character) => XML_ENTITIES[character] ?? character);
}

function truncate(value: string, limit: number): string {
  const characters = Array.from(graphemes.segment(value), ({ segment }) => segment);
  return characters.length <= limit ? value : `${characters.slice(0, limit - 1).join("")}…`;
}

function rect(x: number, y: number, w: number, h: number, radius: number, color: string): string {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radius}" fill="${escapeXml(color)}"/>`;
}

function label(
  value: string, x: number, y: number, size: number, color: string,
  weight = 400, anchor = "start",
): string {
  return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" fill="${escapeXml(color)}">${escapeXml(value)}</text>`;
}

function pill(value: string, x: number, y: number, width: number, accent: string, theme: RenderTheme): string {
  return `<g>${rect(x, y, width, 18, 5, accent).replace("/>", ' opacity="0.25"/>')}${label(value, x + width / 2, y + 13, 10, theme.text, 700, "middle")}</g>`;
}

function svg(body: string, theme: RenderTheme, fontFamily: string): string {
  const { size } = theme;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" font-family="${escapeXml(fontFamily)}">${rect(0, 0, size, size, 0, theme.background)}${body}</svg>`;
}

function countdown(seconds: number | null, x: number, y: number, size: number, color: string, prefix = ""): string {
  const bucket = seconds === null ? "unknown" : seconds <= 0 ? -1 : Math.floor(seconds / 60);
  return `<g data-minute="${bucket}">${label(prefix + formatCountdown(seconds), x, y, size, color, 400, "end")}</g>`;
}

function retrySeconds(snapshot: ProviderSnapshot, now: Date): number | null {
  return resetInSeconds({ name: "", usedPercent: null, resetsAt: snapshot.nextRefreshAt ?? null }, now);
}

function progress(
  value: number | null | undefined, x: number, y: number, width: number,
  accent: string, theme: RenderTheme, config: AppConfig | undefined, dimmed: boolean,
): string {
  const severity = computeSeverity(value, config?.warningThreshold, config?.criticalThreshold);
  const color = {
    normal: accent, warning: theme.warning, critical: theme.critical, unknown: theme.unknown,
  }[severity];
  const filled = Math.round(width * Math.max(0, Math.min(100, value ?? 0)) / 10) / 10;
  return `<g opacity="${dimmed ? 0.56 : 1}">${rect(x, y, width, 5, 2.5, theme.unknown)}${filled ? rect(x, y, filled, 5, 2.5, color) : ""}</g>`;
}

function providerSnapshot(summary: UsageSummarySnapshot, id: string): ProviderSnapshot | undefined {
  return Object.hasOwn(summary.providers, id) ? summary.providers[id] : undefined;
}

/** Desenha até três provedores da página solicitada, na ordem do registro. */
export function buildOverviewSvg(summary: UsageSummarySnapshot, options: OverviewSvgOptions): string {
  const {
    registry, page = 0, theme = DARK_THEME, fontFamily = "sans-serif",
    config, syncActive = false, now = new Date(),
  } = options;
  const specs = registry.listSpecs();
  const totalPages = Math.max(1, Math.ceil(specs.length / OVERVIEW_PAGE_SIZE));
  const activePage = Number.isNaN(page) ? 0 : Math.max(0, Math.min(totalPages - 1, Math.trunc(page)));
  const first = activePage * OVERVIEW_PAGE_SIZE;
  const rows = specs.slice(first, first + OVERVIEW_PAGE_SIZE).map((spec, index) => {
    const y = 40 + index * 48;
    const snapshot = providerSnapshot(summary, spec.id);
    const status = snapshot?.status ?? "offline";
    const badge = statusBadge(status);
    const window = snapshot ? criticalWindow(snapshot) : null;
    const dimmed = status !== "ok";
    const valueColor = dimmed ? theme.staleText : theme.text;
    const timing = snapshot?.status === "rate_limited" && snapshot.nextRefreshAt != null
      ? countdown(retrySeconds(snapshot, now), 176, y + 34, 11, theme.staleText)
      : countdown(window ? resetInSeconds(window, now) : null, 176, y + 34, 11, theme.muted);
    return rect(12, y, 172, 43, 8, theme.panel)
      + pill(truncate(spec.shortCode, 4), 20, y + 4, 34, spec.accentColor, theme)
      + (badge ? pill(badge, 58, y + 4, 37, statusColor(status, spec.accentColor, theme), theme) : "")
      + label(formatPercent(window?.usedPercent), 176, y + 19, 17, valueColor, 700, "end")
      + progress(window?.usedPercent, 20, y + 29, 108, spec.accentColor, theme, config, dimmed)
      + timing;
  }).join("");
  return svg(
    label("Uso de IA", 13, 26, 19, theme.text, 700)
      + (totalPages > 1 ? pill(`${activePage + 1}/${totalPages}`, 99, 11, 35, theme.unknown, theme) : "")
      + (syncActive ? pill("SYNC", 140, 11, 44, theme.syncAccent, theme) : "")
      + (rows || label("Sem dados", 98, 105, 20, theme.muted, 700, "middle")),
    theme, fontFamily,
  );
}

function detailUnavailable(snapshot: ProviderSnapshot | undefined): string {
  switch (snapshot?.status) {
    case "auth_missing": return "Login necessário";
    case "rate_limited": return "Limite (429)";
    case "offline":
    case "error": return "Indisponível";
    default: return "Sem dados";
  }
}

/** Desenha o resumo ou a janela em foco, preservando leituras em cache. */
export function buildProviderDetailSvg(
  snapshot: ProviderSnapshot | undefined | null,
  spec: ProviderSpec,
  options: ProviderDetailSvgOptions = {},
): string {
  const { view = "summary", theme = DARK_THEME, fontFamily = "sans-serif", syncActive, config, now = new Date() } = options;
  const status = snapshot?.status ?? "offline";
  const badge = statusBadge(status);
  const dimmed = status !== "ok";
  const valueColor = dimmed ? theme.staleText : theme.text;
  const windows = [snapshot?.primaryWindow, snapshot?.secondaryWindow] as const;
  const hasWindows = windows.some(Boolean);
  const retry = snapshot?.status === "rate_limited" && snapshot.nextRefreshAt != null;
  const windowPanel = (window: QuotaWindow | null | undefined, fallback: string, y: number, focus: boolean) => {
    const height = focus ? 92 : 49;
    return rect(12, y, 172, height, 8, theme.panel)
      + label(truncate(window?.name || fallback, 16), 21, y + 17, 12, valueColor, 700)
      + label(formatPercent(window?.usedPercent), 175, y + (focus ? 61 : 21), focus ? 42 : 19, valueColor, 700, "end")
      + countdown(window ? resetInSeconds(window, now) : null, focus ? 175 : 88, y + height - 9, 11, theme.muted)
      + progress(window?.usedPercent, focus ? 21 : 97, y + height - 14, focus ? 106 : 78, spec.accentColor, theme, config, dimmed);
  };
  const body = hasWindows
    ? view === "summary"
      ? windowPanel(windows[0], spec.windowLabels[0], 64, false) + windowPanel(windows[1], spec.windowLabels[1], 118, false)
      : view === "primary"
        ? windowPanel(windows[0], spec.windowLabels[0], 68, true)
        : windowPanel(windows[1], spec.windowLabels[1], 68, true)
    : rect(12, 66, 172, 94, 8, theme.panel)
      + label(detailUnavailable(snapshot ?? undefined), 98, 105, 17, valueColor, 700, "middle")
      + label(snapshot ? "--" : "Provedor offline", 98, 132, 13, theme.muted, 400, "middle");

  return svg(
    pill(truncate(spec.shortCode, 4), 12, 10, 36, spec.accentColor, theme)
      + (badge ? pill(badge, 52, 10, 37, statusColor(status, spec.accentColor, theme), theme) : "")
      + (syncActive ? pill("SYNC", 140, 10, 44, theme.syncAccent, theme) : "")
      + label(truncate(spec.displayName, 24), 12, 53, 17, theme.text, 700)
      + body
      + (snapshot?.planLabel ? label(truncate(snapshot.planLabel, retry ? 11 : 27), 13, 185, 12, theme.muted) : "")
      + (retry ? countdown(retrySeconds(snapshot, now), 183, 185, 11, theme.staleText, "Retry ") : ""),
    theme, fontFamily,
  );
}

/** Desenha o cartão estático usado nos ícones do plugin. */
export function buildStatusCardSvg(
  title: string, subtitle: string, accent: string, badge?: string,
  theme = DARK_THEME, fontFamily = "sans-serif",
): string {
  return svg(
    rect(12, 12, 172, 172, 16, theme.panel)
      + rect(31, 40, 31, 5, 2.5, accent)
      + (badge ? pill(truncate(badge, 8), 106, 32, 59, accent, theme) : "")
      + label(truncate(title, 18), 98, 104, 19, theme.text, 700, "middle")
      + label(truncate(subtitle, 20), 98, 129, 12, theme.muted, 400, "middle"),
    theme, fontFamily,
  );
}

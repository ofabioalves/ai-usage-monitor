import {
  computeSeverity,
  criticalWindow,
  formatCountdown,
  formatPercent,
  GOOGLE_ANTIGRAVITY_ID,
  resetInSeconds,
  resetTimestamp,
  type AppConfig,
  type ProviderRegistry,
  type ProviderSnapshot,
  type ProviderSpec,
  type QuotaWindow,
  type UsageSummarySnapshot,
} from "../domain/index.js";
import { DARK_THEME, statusBadge, statusColor, type RenderTheme } from "./theme.js";
import type { OVERVIEW_MODES } from "../domain/config.js";

export { OVERVIEW_MODES } from "../domain/config.js";
export const OVERVIEW_PAGE_SIZE = 3;
export type OverviewMode = typeof OVERVIEW_MODES[number];
export type ProviderView = "highest" | "summary" | "primary" | "secondary";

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
  mode?: OverviewMode;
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

function retryCountdown(seconds: number | null, x: number, y: number, size: number, color: string): string {
  const bucket = seconds === null ? "unknown" : seconds <= 0 ? -1 : Math.floor(seconds / 60);
  return `<g data-minute="${bucket}">${label(`Retry ${formatCountdown(seconds)}`, x, y, size, color, 700, "end")}</g>`;
}

function resetLabel(window: QuotaWindow | null | undefined, now: Date): string {
  const timestamp = window ? resetTimestamp(window) : null;
  if (timestamp === null || timestamp <= now.getTime()) return "—";

  const reset = new Date(timestamp);
  const twoDigits = (value: number) => String(value).padStart(2, "0");
  const time = `${twoDigits(reset.getHours())}:${twoDigits(reset.getMinutes())}`;
  if (reset.toDateString() === now.toDateString()) return time;
  return `${twoDigits(reset.getDate())}/${twoDigits(reset.getMonth() + 1)} ${time}`;
}

function retrySeconds(snapshot: ProviderSnapshot, now: Date): number | null {
  return resetInSeconds({ name: "", usedPercent: null, resetsAt: snapshot.nextRefreshAt ?? null }, now);
}

function progressColor(value: number | null | undefined, accent: string, theme: RenderTheme, config?: AppConfig): string {
  const severity = computeSeverity(value, config?.warningThreshold, config?.criticalThreshold);
  return {
    normal: accent, warning: theme.warning, critical: theme.critical, unknown: theme.unknown,
  }[severity];
}

function progress(
  value: number | null | undefined, x: number, y: number, width: number,
  accent: string, theme: RenderTheme, config: AppConfig | undefined, dimmed: boolean, height = 5,
): string {
  const color = progressColor(value, accent, theme, config);
  const filled = Math.round(width * Math.max(0, Math.min(100, value ?? 0)) / 10) / 10;
  return `<g opacity="${dimmed ? 0.56 : 1}">${rect(x, y, width, height, height / 2, theme.unknown)}${filled ? rect(x, y, filled, height, height / 2, color) : ""}</g>`;
}

function providerSnapshot(summary: UsageSummarySnapshot, id: string): ProviderSnapshot | undefined {
  return Object.hasOwn(summary.providers, id) ? summary.providers[id] : undefined;
}

function ring(x: number, y: number, radius: number, thickness: number, value: number | null | undefined,
  color: string, theme: RenderTheme, dimmed: boolean): string {
  const circle = `<circle cx="${x}" cy="${y}" r="${radius}" fill="none" stroke-width="${thickness}"`;
  const percent = Math.max(0, Math.min(100, value ?? 0));
  const circumference = 2 * Math.PI * radius;
  const dash = percent < 100 ? ` stroke-dasharray="${circumference * percent / 100} ${circumference}"` : "";
  return `<g opacity="${dimmed ? 0.56 : 1}">${circle} stroke="${escapeXml(theme.unknown)}"/>`
    + (percent > 0 ? `${circle} stroke="${escapeXml(color)}"${dash} transform="rotate(-90 ${x} ${y})"/>` : "")
    + "</g>";
}

function gauge(spec: ProviderSpec, snapshot: ProviderSnapshot | undefined, window: QuotaWindow | null,
  theme: RenderTheme, config: AppConfig | undefined, subtitle?: string): string {
  const status = snapshot?.status ?? "offline";
  const dimmed = status !== "ok";
  const value = window?.usedPercent;
  const color = dimmed ? theme.staleText : theme.text;
  const badge = statusBadge(status);
  return ring(98, 99, 73, 12, value, progressColor(value, spec.accentColor, theme, config), theme, dimmed)
    + (badge ? pill(badge, 12, 6, 37, statusColor(status, spec.accentColor, theme), theme) : "")
    + label(truncate(spec.shortCode, 4), 98, subtitle ? 76 : 84, 27, theme.text, 700, "middle")
    + label(formatPercent(value), 98, subtitle ? 119 : 129, 48, color, 700, "middle")
    + (subtitle ? label(truncate(subtitle, 9), 98, 144, 17, color, 700, "middle") : "");
}

/** Desenha as cotas mais usadas ou a janela de 5h. */
export function buildOverviewSvg(summary: UsageSummarySnapshot, options: OverviewSvgOptions): string {
  const {
    registry, mode = "bars", page = 0, theme = DARK_THEME, fontFamily = "sans-serif", config, syncActive = false,
  } = options;
  const session = mode === "sessionBars" || mode === "sessionRings";
  const readings = registry.listSpecs().map((spec) => {
    const snapshot = providerSnapshot(summary, spec.id);
    const primary = snapshot?.primaryWindow;
    const sessionWindow = spec.id === GOOGLE_ANTIGRAVITY_ID && primary?.windowSeconds !== 5 * 3600 ? null : primary;
    const window = session ? sessionWindow ?? null : snapshot ? criticalWindow(snapshot) : null;
    return { spec, snapshot, window };
  });
  const sync = syncActive ? pill("SYNC", 140, 6, 44, theme.syncAccent, theme) : "";
  const empty = label("Sem dados", 98, 105, 20, theme.muted, 700, "middle");
  if (mode === "highest") {
    let highest: typeof readings[number] | undefined;
    for (const reading of readings) {
      if ((reading.window?.usedPercent ?? -1) > (highest?.window?.usedPercent ?? -1)) highest = reading;
    }
    const body = highest ? gauge(highest.spec, highest.snapshot, highest.window, theme, config) : empty;
    return svg(body + sync, theme, fontFamily);
  }

  const totalPages = Math.max(1, Math.ceil(readings.length / OVERVIEW_PAGE_SIZE));
  const activePage = Number.isNaN(page) ? 0 : Math.max(0, Math.min(totalPages - 1, Math.trunc(page)));
  const first = activePage * OVERVIEW_PAGE_SIZE;
  const pageReadings = readings.slice(first, first + OVERVIEW_PAGE_SIZE);
  const rows = pageReadings.map(({ spec, snapshot, window }, index) => {
    const status = snapshot?.status ?? "offline";
    const badge = statusBadge(status);
    const dimmed = status !== "ok";
    const valueColor = dimmed ? theme.staleText : theme.text;
    const value = window?.usedPercent;
    const code = truncate(spec.shortCode, 4);
    if (session) {
      const x = 98 + (index - (pageReadings.length - 1) / 2) * 62;
      const color = progressColor(value, spec.accentColor, theme, config);
      const percentage = value == null ? "—" : formatPercent(value);
      const caption = label(code, x, 169, 15, theme.text, 700, "middle")
        + (badge ? pill(badge, x - 18, 174, 36, statusColor(status, spec.accentColor, theme), theme) : "");
      if (mode === "sessionRings") {
        return ring(x, 105, 24, 6, value, color, theme, dimmed)
          + label(percentage, x, 111, 16, valueColor, 700, "middle") + caption;
      }
      const height = 78 * (value ?? 0) / 100;
      return label(percentage, x, 66, 20, valueColor, 700, "middle")
        + `<g opacity="${dimmed ? 0.56 : 1}">${rect(x - 12, 75, 24, 78, 5, theme.unknown)}`
        + (height > 0 ? rect(x - 12, 153 - height, 24, height, 5, color) : "") + "</g>" + caption;
    }
    if (mode === "rings") {
      const y = 53 + index * 48;
      const color = progressColor(value, spec.accentColor, theme, config);
      return ring(64, 101, 50 - index * 15, 10, value, color, theme, dimmed)
        + rect(126, y - 10, 8, 8, 2, color)
        + label(code, 138, y, 17, theme.text, 700)
        + label(formatPercent(value), 126, y + 26, 26, valueColor, 700);
    }
    const y = 49 + index * 54;
    return label(code, 16, y, badge ? 23 : 27, theme.text, 700)
      + (badge ? pill(badge, 68, y - 20, 28, statusColor(status, spec.accentColor, theme), theme) : "")
      + label(formatPercent(value), 180, y, badge ? 30 : 32, valueColor, 700, "end")
      + progress(value, 16, y + 8, 164, spec.accentColor, theme, config, dimmed, 10);
  }).join("");
  const pagination = totalPages > 1 ? pill(`${activePage + 1}/${totalPages}`, 12, 6, 35, theme.unknown, theme) : "";
  const title = session ? label("SESSÃO 5H", 98, 39, 14, theme.text, 700, "middle") : "";
  return svg((rows || empty) + title + pagination + sync, theme, fontFamily);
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
  const primary = snapshot?.primaryWindow;
  const primaryWindow = spec.id === GOOGLE_ANTIGRAVITY_ID && primary?.name === "5h" && primary.windowSeconds == null
    ? { ...primary, name: "Gemini" }
    : primary;
  if (view === "highest") {
    const window = snapshot ? criticalWindow(snapshot) : null;
    const name = window === primary ? primaryWindow?.name : window?.name;
    return svg(gauge(spec, snapshot ?? undefined, window, theme, config, name)
      + (syncActive ? pill("SYNC", 140, 6, 44, theme.syncAccent, theme) : ""), theme, fontFamily);
  }
  const status = snapshot?.status ?? "offline";
  const badge = statusBadge(status);
  const dimmed = status !== "ok";
  const valueColor = dimmed ? theme.staleText : theme.text;
  const windows = [primaryWindow, snapshot?.secondaryWindow] as const;
  const hasWindows = windows.some(Boolean);
  const retry = snapshot?.status === "rate_limited" && snapshot.nextRefreshAt != null;
  const windowPanel = (window: QuotaWindow | null | undefined, fallback: string, y: number, focus: boolean) => {
    const height = focus ? 104 : 57;
    const reset = resetLabel(window, now);
    return rect(12, y, 172, height, 8, theme.panel)
      + label(truncate(window?.name || fallback, focus ? 12 : 9), 21, y + 21, focus ? 19 : 16, valueColor, 700)
      + label(formatPercent(window?.usedPercent), 175, y + (focus ? 53 : 23), focus ? 42 : 28, valueColor, 700, "end")
      + label(reset, 21, y + (focus ? 85 : 45), focus && reset.length <= 5 ? 34 : 25, valueColor, 700)
      + progress(window?.usedPercent, 21, y + height - 8, 154, spec.accentColor, theme, config, dimmed);
  };
  const body = hasWindows
    ? view === "summary"
      ? windows[0] && windows[1]
        ? windowPanel(windows[0], spec.windowLabels[0], 57, false) + windowPanel(windows[1], spec.windowLabels[1], 117, false)
        : windowPanel(windows[0] ?? windows[1], windows[0] ? spec.windowLabels[0] : spec.windowLabels[1], 57, true)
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
      + label(truncate(spec.displayName, 17), 12, 47, 22, theme.text, 700)
      + body
      + (snapshot?.planLabel ? label(truncate(snapshot.planLabel, retry ? 11 : 27), 13, 185, 12, theme.muted) : "")
      + (retry ? retryCountdown(retrySeconds(snapshot, now), 183, 190, 15, theme.staleText) : ""),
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

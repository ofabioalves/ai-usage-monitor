/// <reference lib="dom" />
import { ProviderRegistry } from "../domain/providers.js";
import { actionRoute } from "./routes.js";
import {
  MAX_POLL_SECONDS, modeOptions, readGlobalSettings, readInitialMode, type GlobalSettings, type InitialMode,
} from "./settings.js";
import en from "../../ulanzi-plugin/com.ulanzi.aiusagemonitor.ulanziPlugin/en.json";
import pt from "../../ulanzi-plugin/com.ulanzi.aiusagemonitor.ulanziPlugin/pt_PT.json";

interface StudioInspector {
  connect(uuid: string): void;
  getSettings(): void;
  getGlobalSettings(): void;
  setSettings(settings: { initialMode: InitialMode }): void;
  setGlobalSettings(settings: GlobalSettings): void;
  onConnected(listener: () => void): void;
  onClose(listener: () => void): void;
  onError(listener: () => void): void;
  onDidReceiveSettings(listener: (message: { settings?: unknown }) => void): void;
  onDidReceiveGlobalSettings(listener: (message: { settings?: unknown }) => void): void;
}

declare const $UD: StudioInspector;

const params = new URLSearchParams(location.search);
const uuid = params.get("uuid") ?? "";
const actionKind = actionRoute(uuid)?.actionKind;
const portuguese = (params.get("language") ?? navigator.language).toLowerCase().startsWith("pt");
const localization: Record<string, string> = (portuguese ? pt : en).Localization;
const translate = (key: string) => localization[key] ?? key;
const registry = ProviderRegistry.default();
const form = document.querySelector<HTMLFormElement>("#preferences")!;
const fields = document.querySelector<HTMLFieldSetElement>("#fields")!;
const mode = document.querySelector<HTMLSelectElement>("#initial-mode")!;
const status = document.querySelector<HTMLOutputElement>("#save-status")!;
const errorsBox = document.querySelector<HTMLUListElement>("#errors")!;
const warning = document.querySelector<HTMLInputElement>("#warning")!;
const critical = document.querySelector<HTMLInputElement>("#critical")!;
const intervals = new Map<string, HTMLInputElement>();
let actionSaved: InitialMode | undefined;
let globalSaved: GlobalSettings | undefined;
let globalStoredValid = true;
let pending: { action?: InitialMode; global?: GlobalSettings } | undefined;
let timeout: ReturnType<typeof setTimeout> | undefined;

document.documentElement.lang = portuguese ? "pt" : "en";
document.querySelectorAll<HTMLElement>("[data-translate]").forEach((item) => {
  item.textContent = translate(item.dataset.translate!);
});
for (const choice of modeOptions(actionKind)) mode.add(new Option(translate(choice), choice));
for (const spec of registry.listSpecs()) {
  const row = document.createElement("label");
  const input = document.createElement("input");
  const caption = document.createElement("span");
  caption.textContent = spec.displayName;
  input.type = "number";
  input.min = String(spec.minRefreshCooldownSeconds);
  input.max = String(MAX_POLL_SECONDS);
  input.required = true;
  row.append(caption, input);
  document.querySelector("#intervals")!.append(row);
  intervals.set(spec.id, input);
}

function announce(key: string): void {
  status.textContent = key ? translate(key) : "";
}

function showErrors(errors: readonly string[]): void {
  errorsBox.replaceChildren();
  for (const input of [warning, critical, ...intervals.values()]) input.removeAttribute("aria-invalid");
  for (const error of errors) {
    const item = document.createElement("li");
    const input = intervals.get(error);
    if (input) {
      const spec = registry.require(error);
      item.textContent = translate("intervalError").replace("{provider}", spec.displayName)
        .replace("{min}", input.min).replace("{max}", input.max);
      input.setAttribute("aria-invalid", "true");
    } else {
      item.textContent = translate(error);
      if (error === "warningThreshold" || error === "thresholdOrder") warning.setAttribute("aria-invalid", "true");
      if (error === "criticalThreshold" || error === "thresholdOrder") critical.setAttribute("aria-invalid", "true");
    }
    errorsBox.append(item);
  }
}

function ready(): void {
  if (actionSaved === undefined || globalSaved === undefined) return;
  fields.disabled = false;
  announce("");
}

function saved(): void {
  if (!pending || pending.action !== undefined || pending.global !== undefined) return;
  pending = undefined;
  clearTimeout(timeout);
  fields.disabled = false;
  announce("saved");
}

function disconnected(): void {
  clearTimeout(timeout);
  pending = undefined;
  fields.disabled = true;
  announce("disconnected");
}

$UD.onConnected(() => {
  $UD.getSettings();
  $UD.getGlobalSettings();
  timeout = setTimeout(() => {
    if (fields.disabled) announce("loadTimeout");
  }, 5000);
});
$UD.onError(disconnected);
$UD.onClose(disconnected);
$UD.onDidReceiveSettings(({ settings }) => {
  const firstLoad = actionSaved === undefined;
  actionSaved = readInitialMode(settings, actionKind);
  if (firstLoad) {
    mode.value = actionSaved;
    ready();
  }
  if (pending?.action === actionSaved) {
    delete pending.action;
    saved();
  }
});
$UD.onDidReceiveGlobalSettings(({ settings: raw }) => {
  const firstLoad = globalSaved === undefined;
  const { settings, errors } = readGlobalSettings(raw ?? undefined, registry);
  if (errors.length > 0) {
    announce("invalidStored");
    if (!firstLoad) return;
  }
  globalSaved = errors.length === 0 ? settings : readGlobalSettings(undefined, registry).settings;
  globalStoredValid = errors.length === 0;
  if (firstLoad) {
    warning.value = String(globalSaved.warningThreshold);
    critical.value = String(globalSaved.criticalThreshold);
    for (const [id, input] of intervals) input.value = String(globalSaved.pollIntervalsSeconds[id]);
    ready();
    if (errors.length > 0) announce("invalidStored");
  }
  if (pending?.global && JSON.stringify(pending.global) === JSON.stringify(globalSaved) && errors.length === 0) {
    delete pending.global;
    saved();
  }
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (fields.disabled || !actionSaved || !globalSaved) return;
  const initialMode = readInitialMode({ initialMode: mode.value }, actionKind);
  const { settings, errors } = readGlobalSettings({
    warningThreshold: warning.valueAsNumber,
    criticalThreshold: critical.valueAsNumber,
    pollIntervalsSeconds: Object.fromEntries(Array.from(intervals, ([id, input]) => [id, input.valueAsNumber])),
  }, registry);
  showErrors(errors);
  if (errors.length > 0) {
    announce("");
    form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    return;
  }
  pending = {};
  if (initialMode !== actionSaved) pending.action = initialMode;
  if (!globalStoredValid || JSON.stringify(settings) !== JSON.stringify(globalSaved)) pending.global = settings;
  fields.disabled = true;
  announce("saving");
  clearTimeout(timeout);
  timeout = setTimeout(() => {
    pending = undefined;
    fields.disabled = false;
    announce("saveTimeout");
  }, 5000);
  if (pending.action) $UD.setSettings({ initialMode: pending.action });
  if (pending.global) $UD.setGlobalSettings(pending.global);
  saved();
});

if (uuid) $UD.connect(uuid);
else announce("disconnected");

import { appendFileSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import UlanziApi from "../../vendor/ulanzi-api/index.js";
import { createDefaultCollectors } from "../collectors/index.js";
import { PollingScheduler, SnapshotStore } from "../core/index.js";
import { createDefaultConfig, ProviderRegistry } from "../domain/index.js";
import { KeyImageRenderer } from "../renderer/index.js";
import { PluginController } from "./controller.js";
import { MockUsageSource } from "./mockSource.js";
import { PLUGIN_UUID } from "./routes.js";
import { readGlobalSettings } from "./settings.js";

const MAX_LOG_SIZE = 2 * 1024 * 1024;
const logRoot = process.platform === "win32" ? process.env.LOCALAPPDATA ?? tmpdir() : tmpdir();
const logPath = join(logRoot, "Ulanzi", "Logs", "AIUsageMonitor.log");

function log(message: string): void {
  const line = `[${new Date().toISOString()}] ${message}\n`;
  try {
    mkdirSync(dirname(logPath), { recursive: true });
    if ((statSync(logPath, { throwIfNoEntry: false })?.size ?? 0) + Buffer.byteLength(line) > MAX_LOG_SIZE) {
      rmSync(`${logPath}.1`, { force: true });
      renameSync(logPath, `${logPath}.1`);
    }
    appendFileSync(logPath, line, "utf8");
  } catch {
    process.stderr.write(line);
  }
}

function errorDetails(error: unknown): string {
  if (!(error instanceof Error)) return "falha sem objeto Error";
  const source = error.cause instanceof Error ? error.cause : error;
  const code = "code" in source ? source.code : undefined;
  if (typeof code === "string" && /^(?:E[A-Z]+|ERR_[A-Z_]+)$/.test(code)) return code;
  if (source.name === "CompileError") return "erro de compilação WASM";
  if (source.name === "LinkError") return "erro de vinculação WASM";
  if (source.name === "RuntimeError") return "erro de execução WASM";
  return "erro sem código de diagnóstico";
}

async function start(): Promise<void> {
  const api = new UlanziApi();
  const registry = ProviderRegistry.default();
  const config = createDefaultConfig(registry);
  const wasmPath = join(__dirname, "resvg.wasm");
  const renderer = new KeyImageRenderer({ registry, config, wasmPath });
  let timer: ReturnType<typeof setInterval> | undefined;
  let polling = false;
  let pollQueued = false;

  function run(event: string, handler: () => Promise<void>): void {
    void handler().catch((error: unknown) => log(`Falha em ${event} (${errorDetails(error)})`));
  }

  function pollVisual(event: string): void {
    if (polling) {
      pollQueued = true;
      return;
    }
    polling = true;
    run(event, async () => {
      try {
        await controller.pollActiveInstances();
      } finally {
        polling = false;
        if (pollQueued) {
          pollQueued = false;
          pollVisual("snapshot");
        }
      }
    });
  }

  const scheduler = process.env.AI_USAGE_MONITOR_MOCK === "1" ? null : new PollingScheduler({
    registry, config, collectors: createDefaultCollectors(registry),
    store: new SnapshotStore({ registry, cachePath: join(logRoot, "ai-usage-monitor", "snapshot-cache.json") }),
    onSnapshot: () => pollVisual("snapshot"),
  });
  const controller: PluginController = new PluginController({ transport: api, renderer, registry, source: scheduler ?? new MockUsageSource() });

  log(`Inicializando renderer (PID ${process.pid}, Node ${process.versions.node})`);
  await renderer.init();
  log("Renderer pronto");

  api.onConnected(() => {
    log("Conectado ao Ulanzi Studio");
    api.getGlobalSettings();
    if (timer) return;
    scheduler?.start();
    if (scheduler) run("coleta inicial", async () => { await scheduler.runDuePolls(); });
    timer = setInterval(() => pollVisual("poll"), 2000);
  });
  api.onAdd((message) => {
    log("Action adicionada");
    run("add", async () => {
      const initialFrame = controller.handleAdd(message);
      api.getSettings(message.context);
      await initialFrame;
    });
  });
  api.onDidReceiveSettings((message) => run("settings", () => controller.handleSettings(message)));
  api.onDidReceiveGlobalSettings(({ settings: raw }) => {
    const { settings, errors } = readGlobalSettings(raw ?? undefined, registry);
    if (errors.length > 0) {
      log("Preferências globais inválidas");
      return;
    }
    Object.assign(config, settings);
    scheduler?.updatePollIntervals(settings.pollIntervalsSeconds);
    pollVisual("settings");
  });
  api.onSetActive((message) => {
    log("Visibilidade alterada");
    run("setactive", () => controller.handleSetActive(message));
  });
  api.onKeyDown((message) => controller.handleKeyDown(message));
  api.onKeyUp((message) => run("keyup", () => controller.handleKeyUp(message)));
  api.onRun((message) => run("run", () => controller.handleRun(message)));
  api.onClear((message) => {
    log("Actions removidas");
    controller.handleClear(message);
  });
  api.onClose(() => {
    scheduler?.stop();
    clearInterval(timer);
    log("Conexão com o Ulanzi Studio encerrada");
    process.exit(0);
  });
  api.onError(() => log("Erro na conexão com o Ulanzi Studio"));
  log("Conectando ao Ulanzi Studio");
  api.connect(PLUGIN_UUID);
}

process.on("uncaughtExceptionMonitor", (error) => log(`Exceção fora do tratamento (${errorDetails(error)})`));
process.on("exit", (code) => log(`Processo encerrado (código ${code})`));
void start().catch((error: unknown) => {
  log(`Falha ao iniciar o plugin (${errorDetails(error)})`);
  process.exitCode = 1;
});

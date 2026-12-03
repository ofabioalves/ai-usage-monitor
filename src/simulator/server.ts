import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { ProviderRegistry } from "../domain/index.js";
import { PluginController } from "../plugin/controller.js";
import { ACTION_ROUTES, PLUGIN_UUID, type ActionKind } from "../plugin/routes.js";
import { KeyImageRenderer } from "../renderer/index.js";
import { SCENARIOS, SimulatorUsageSource, type Scenario } from "./scenarios.js";

const ACTIONS = Object.values(ACTION_ROUTES).map(({ actionKind }) => actionKind);
const SLOT_COUNT = 13;
const MAX_BODY_BYTES = 1024;
const HOST = "127.0.0.1";
const assets = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/deck.js": ["deck.js", "text/javascript; charset=utf-8"],
} as const;

export interface SimulatorOptions {
  port: number;
  assetsDir: string;
  wasmPath?: string;
  clock?: () => number;
  refreshDelayMs?: number;
}

function sendJson(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(value));
}

async function readCommand(request: IncomingMessage): Promise<Record<string, unknown> | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  if (size > MAX_BODY_BYTES) return null;
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export async function startSimulator(options: SimulatorOptions) {
  const { assetsDir, port, wasmPath, clock, refreshDelayMs } = options;
  const registry = ProviderRegistry.default();
  const source = new SimulatorUsageSource(clock, refreshDelayMs);
  const renderer = new KeyImageRenderer({ registry, wasmPath });
  const slots = Array<ActionKind | null>(SLOT_COUNT).fill(null);
  const frames = new Map<string, string>();
  let revision = 0;
  let inputClock = 0;
  const saveFrame = (context: string, image: string) => {
    frames.set(context, image);
    revision++;
  };
  const controller = new PluginController({
    renderer, source, registry,
    clock: () => inputClock,
    imageCmd: "setImage",
    transport: {
      setImage: (context, { icons }) => saveFrame(context, icons.base64),
      setBaseDataIcon: saveFrame,
    },
  });

  async function assign(slot: number, action: ActionKind | null) {
    if (slots[slot] === action) return;
    const context = String(slot);
    controller.handleClear({ param: [{ context }] });
    slots[slot] = action;
    frames.delete(context);
    revision++;
    if (action) await controller.handleAdd({ context, uuid: `${PLUGIN_UUID}.${action}` });
  }

  await renderer.init();
  await Promise.all(ACTIONS.map((action, index) => assign(index, action)));
  const staticFiles = {
    "/": await readFile(join(assetsDir, assets["/"][0])),
    "/deck.js": await readFile(join(assetsDir, assets["/deck.js"][0])),
  };
  const state = () => ({
    scenario: source.scenario,
    slots: slots.map((action, index) => ({ action, image: frames.get(String(index)) ?? null })),
  });

  let pending = Promise.resolve();
  function enqueue(operation: () => Promise<void>) {
    const result = pending.then(operation);
    pending = result.catch(() => {});
    return result;
  }

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const { method, url } = request;
    const { host } = request.headers;
    if (host !== `${HOST}:${address.port}` && host !== `localhost:${address.port}`) {
      return sendJson(response, 403, { error: "Abra o simulador pelo endereço local informado no terminal." });
    }
    if (method === "GET" && (url === "/" || url === "/deck.js")) {
      response.writeHead(200, {
        "Content-Type": assets[url][1],
        "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
        "X-Content-Type-Options": "nosniff",
      });
      return response.end(staticFiles[url]);
    }
    if (method === "GET" && url === "/api/state") {
      const etag = `"${revision}"`;
      if (request.headers["if-none-match"] === etag) return response.writeHead(304, { ETag: etag }).end();
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache", ETag: etag });
      return response.end(JSON.stringify(state()));
    }
    if (method !== "POST" || url !== "/api/command") return sendJson(response, 404, { error: "Rota desconhecida." });
    if (request.headers.origin && request.headers.origin !== `http://${host}`) {
      return sendJson(response, 403, { error: "Origem inválida." });
    }
    const command = request.headers["content-type"] === "application/json" ? await readCommand(request) : null;
    if (command?.type === "scenario" && SCENARIOS.includes(command.scenario as Scenario)) {
      const scenario = command.scenario as Scenario;
      await enqueue(async () => {
        source.setScenario(scenario);
        revision++;
        await controller.pollActiveInstances();
      });
    } else if (command && typeof command.slot === "number" && Number.isInteger(command.slot)
      && command.slot >= 0 && command.slot < SLOT_COUNT) {
      const { slot, action, duration } = command;
      if (command.type === "assign" && (action === null || ACTIONS.includes(action as ActionKind))) {
        await enqueue(() => assign(slot, action as ActionKind | null));
      } else if (command.type === "press" && typeof duration === "number"
        && Number.isFinite(duration) && duration >= 0 && duration <= 60_000) {
        await enqueue(async () => {
          const context = String(slot);
          controller.handleKeyDown({ context });
          inputClock += duration;
          await controller.handleKeyUp({ context });
          await controller.pollActiveInstances();
        });
      } else {
        return sendJson(response, 400, { error: "Comando de tecla inválido." });
      }
    } else {
      return sendJson(response, 400, { error: "Comando inválido." });
    }
    response.writeHead(204).end();
  }

  const server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      console.error("Erro no simulador:", error);
      sendJson(response, 500, { error: "Falha ao atualizar o simulador." });
    });
  });
  const address = await new Promise<AddressInfo>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, HOST, () => {
      server.off("error", reject);
      const bound = server.address();
      if (!bound || typeof bound === "string") {
        server.close();
        reject(new Error("Endereço local indisponível."));
        return;
      }
      resolve(bound);
    });
  });
  let polling = false;
  const timer = setInterval(() => {
    if (polling) return;
    polling = true;
    void enqueue(() => controller.pollActiveInstances())
      .catch((error: unknown) => console.error("Erro ao renderizar as teclas:", error))
      .finally(() => { polling = false; });
  }, 1000);
  server.once("close", () => clearInterval(timer));
  const url = `http://${HOST}:${address.port}`;
  console.log(`Simulador D200H: ${url}`);
  return { server, url };
}

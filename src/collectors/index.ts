import type { ProviderCollector } from "../core/collector.js";
import { ProviderRegistry } from "../domain/index.js";
import { AntigravityCollector } from "./antigravityCollector.js";
import { ClaudeCodeCollector } from "./claudeCollector.js";
import { OpenAICodexCollector } from "./codexCollector.js";

export { OpenAICodexCollector, ClaudeCodeCollector, AntigravityCollector };

export function createDefaultCollectors(registry = ProviderRegistry.default()): Map<string, ProviderCollector> {
  const collectors = [new OpenAICodexCollector(), new ClaudeCodeCollector(), new AntigravityCollector()];
  return new Map(collectors.filter((c) => registry.get(c.providerId)).map((c) => [c.providerId, c]));
}

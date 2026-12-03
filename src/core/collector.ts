import type { ProviderSnapshot, ProviderStatus } from "../domain/index.js";

/** Falha de coleta com mensagem segura para exibição, sem credenciais ou payloads brutos. */
export class CollectorError extends Error {
  readonly status: ProviderStatus;
  readonly errorCode: string;
  readonly retryAfterSeconds: number | null;

  constructor(
    message: string,
    { status, errorCode, retryAfterSeconds = null }: {
      status: ProviderStatus;
      errorCode: string;
      retryAfterSeconds?: number | null;
    },
  ) {
    super(message);
    this.name = "CollectorError";
    this.status = status;
    this.errorCode = errorCode;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** Coleta o snapshot de um único provedor. */
export interface ProviderCollector {
  readonly providerId: string;
  collect(now: Date): Promise<ProviderSnapshot>;
}

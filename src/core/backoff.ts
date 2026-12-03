interface BackoffOptions {
  baseSeconds?: number;
  maxSeconds?: number;
  factor?: number;
}

/** Limita o backoff exponencial e aplica o Retry-After como espera mínima. */
export class BackoffPolicy {
  private readonly baseSeconds: number;
  private readonly maxSeconds: number;
  private readonly factor: number;

  constructor({ baseSeconds = 15, maxSeconds = 600, factor = 2 }: BackoffOptions = {}) {
    if (!Number.isFinite(baseSeconds) || baseSeconds <= 0) {
      throw new RangeError("baseSeconds deve ser positivo e finito.");
    }
    if (!Number.isFinite(maxSeconds) || maxSeconds < baseSeconds) {
      throw new RangeError("maxSeconds deve ser finito e maior ou igual a baseSeconds.");
    }
    if (!Number.isFinite(factor) || factor < 1) {
      throw new RangeError("factor deve ser finito e maior ou igual a 1.");
    }
    this.baseSeconds = baseSeconds;
    this.maxSeconds = maxSeconds;
    this.factor = factor;
  }

  computeDelaySeconds(consecutiveFailures: number, retryAfterSeconds?: number | null): number {
    const exponentialDelay = Math.min(
      this.maxSeconds,
      this.baseSeconds * this.factor ** Math.max(0, consecutiveFailures - 1),
    );
    if (retryAfterSeconds != null && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) {
      return Math.max(exponentialDelay, retryAfterSeconds);
    }
    return exponentialDelay;
  }
}

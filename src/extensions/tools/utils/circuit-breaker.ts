/**
 * Circuit Breaker Pattern
 *
 * Prevents cascade failures by stopping calls to an external service
 * after a threshold of failures is reached.
 *
 * States:
 * - CLOSED: Normal operation, requests pass through
 * - OPEN: Fail fast, no requests allowed (for timeout period)
 * - HALF-OPEN: Allow limited requests to test if service recovered
 */

export class CircuitBreaker {
  private failures: number = 0;
  private lastFailureTime: number = 0;
  private state: 'closed' | 'open' | 'half-open' = 'closed';
  
  private readonly failureThreshold: number;
  private readonly timeoutMs: number;      // How long to stay OPEN before trying HALF-OPEN
  private readonly halfOpenMax: number;    // Max requests in HALF-OPEN before deciding

  private static readonly DEFAULT_FAILURE_THRESHOLD = 5;
  private static readonly SECONDS_PER_MINUTE = 60;
  private static readonly MS_PER_SECOND = 1000;
  private static readonly DEFAULT_TIMEOUT_MS = CircuitBreaker.SECONDS_PER_MINUTE * CircuitBreaker.MS_PER_SECOND;
  private static readonly DEFAULT_HALF_OPEN_MAX = 1;

  constructor(options: {
    failureThreshold?: number;  // failures before open (default 5)
    timeoutMs?: number;         // reset timeout (default 60s)
    halfOpenMax?: number;       // max tries in half-open (default 1)
  } = {}) {
    this.failureThreshold = options.failureThreshold ?? CircuitBreaker.DEFAULT_FAILURE_THRESHOLD;
    this.timeoutMs = options.timeoutMs ?? CircuitBreaker.DEFAULT_TIMEOUT_MS;
    this.halfOpenMax = options.halfOpenMax ?? CircuitBreaker.DEFAULT_HALF_OPEN_MAX;
  }

  async execute(fn: () => Promise<any>): Promise<any> {
    this.checkState();
    try {
      return await this.executeWithTracking(fn);
    } catch (err) {
      this.onFailure();
      throw err;
    }
  }

  private async executeWithTracking(fn: () => Promise<any>): Promise<any> {
    const result = await fn();
    this.onSuccess();
    return result;
  }

  private checkState(): void {
    if (this.state === 'open') {
      const timeSinceFailure = Date.now() - this.lastFailureTime;
      if (timeSinceFailure >= this.timeoutMs) {
        this.state = 'half-open';
        this.failures = 0;
      } else {
        throw new Error('Circuit breaker is OPEN - service unavailable');
      }
    }
    if (this.state === 'half-open' && this.failures >= this.halfOpenMax) {
      throw new Error('Circuit breaker is HALF-OPEN - too many failures');
    }
  }

  private onSuccess(): void {
    this.failures = 0;
    this.state = 'closed';
  }

  private onFailure(): void {
    this.failures++;
    this.lastFailureTime = Date.now();
    if (this.state === 'closed' && this.failures >= this.failureThreshold) {
      this.state = 'open';
    } else if (this.state === 'half-open') {
      // Any failure in half-open returns to open
      this.state = 'open';
    }
  }

  getState(): 'closed' | 'open' | 'half-open' {
    return this.state;
  }

  getFailureCount(): number {
    return this.failures;
  }

  isAvailable(): boolean {
    return this.state !== 'open';
  }

  reset(): void {
    this.failures = 0;
    this.state = 'closed';
    this.lastFailureTime = 0;
  }
}

export interface CircuitBreakerOptions {
  failureThreshold?: number;
  timeoutMs?: number;
  halfOpenMax?: number;
}

export function createCircuitBreaker(options?: CircuitBreakerOptions): CircuitBreaker {
  return new CircuitBreaker(options);
}

// Singleton instance for shared state across calls
let globalCircuitBreaker: CircuitBreaker | null = null;
export function getGlobalCircuitBreaker(options?: CircuitBreakerOptions): CircuitBreaker {
  if (!globalCircuitBreaker) {
    globalCircuitBreaker = new CircuitBreaker(options);
  }
  return globalCircuitBreaker;
}
export function resetGlobalCircuitBreaker(): void {
  globalCircuitBreaker = null;
}

/**
 * Public barrel for the shared tool utilities.
 *
 * Consumers outside this subsystem (notably the CLI presentation layer in
 * `src/cli/`) MUST import through this barrel rather than reaching into the
 * individual module files. This is the enforced architecture contract
 * (see `.dependency-cruiser.cjs` — rule `no-cli-to-internals`).
 */

export {
	type BulkheadOptions,
	type BulkheadStats,
	Bulkhead,
	createBulkhead,
} from "./bulkhead.ts";

export {
	CircuitBreaker,
	type CircuitBreakerOptions,
	createCircuitBreaker,
	getGlobalCircuitBreaker,
	resetGlobalCircuitBreaker,
} from "./circuit-breaker.ts";

export {
	Fallback,
	type FallbackOptions,
	type FallbackResult,
	createFallback,
} from "./fallback.ts";

export {
	errorsTotal,
	formatMetrics,
	HTTP_DURATION_BUCKETS,
	httpRequestDurationSeconds,
	httpRequestsTotal,
	MetricsRegistry,
	metricsRegistry,
	recordError,
	recordHttpRequest,
} from "./metrics.ts";

export { resolveSecurePath, resolveSecurePaths } from "./path-security.ts";

export {
	calculateBackoffDelay,
	isRetryableError,
	type RetryOptions,
	retrySyncWithBackoff,
	retryWithBackoff,
} from "./retry.ts";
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
	correlationHeaders,
	generateRequestId,
	MAX_REQUEST_ID_LENGTH,
	REQUEST_ID_HEADER,
	resolveRequestId,
	sanitizeRequestId,
	withRequestIdHeader,
} from "./correlation-id.ts";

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
	METRIC_PATH_UNKNOWN,
	MetricsRegistry,
	metricsRegistry,
	recordError,
	recordHttpRequest,
	sanitizeMetricPath,
} from "./metrics.ts";

export { resolveSecurePath, resolveSecurePaths } from "./path-security.ts";

export {
	calculateBackoffDelay,
	isRetryableError,
	type RetryOptions,
	retrySyncWithBackoff,
	retryWithBackoff,
} from "./retry.ts";
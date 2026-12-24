#!/usr/bin/env node
/**
 * Prometheus Metrics Instrumentation
 *
 * Provides Prometheus-compatible metrics for SLO monitoring:
 *   - http_requests_total (counter, labels: method, path, status)
 *   - http_request_duration_seconds (histogram, labels: method, path, status)
 *   - errors_total (counter, labels: type, component)
 *
 * Usage:
 *   import { recordHttpRequest, recordError, formatMetrics } from './metrics.js';
 *   metricsRegistry.recordHttpRequest({ method: 'GET', path: '/api/users', status: 200, durationMs: 45 });
 */

/** Standard histogram buckets for HTTP request duration (seconds). */
const BUCKET_0_005 = 0.005;
const BUCKET_0_01 = 0.01;
const BUCKET_0_025 = 0.025;
const BUCKET_0_05 = 0.05;
const BUCKET_0_1 = 0.1;
const BUCKET_0_25 = 0.25;
const BUCKET_0_5 = 0.5;
const BUCKET_1 = 1;
const BUCKET_2_5 = 2.5;
const BUCKET_5 = 5;
const BUCKET_10 = 10;

export const HTTP_DURATION_BUCKETS = [BUCKET_0_005, BUCKET_0_01, BUCKET_0_025, BUCKET_0_05, BUCKET_0_1, BUCKET_0_25, BUCKET_0_5, BUCKET_1, BUCKET_2_5, BUCKET_5, BUCKET_10];

/** The bounded placeholder used when a URL cannot be parsed. */
export const METRIC_PATH_UNKNOWN = "unknown";

/**
 * Reduce a URL to a metric-safe path label.
 *
 * A raw URL is the worst possible metric label value. `?token=`, `?session=`,
 * `#fragment` and `user:password@` all carry unbounded, high-cardinality, and
 * frequently secret values, so passing a URL straight through makes the
 * registry grow without limit *and* copies credentials into whatever consumes
 * the metrics output.
 *
 * So the query string, the fragment and the userinfo are dropped and only
 * `origin + pathname` survives. That does not collapse the remaining
 * cardinality from ids embedded in a pathname (`/users/123`), which only the
 * owning route template can express — a documented residual, not a hidden one.
 */
export function sanitizeMetricPath(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    // A relative or malformed value never becomes a label verbatim.
    return METRIC_PATH_UNKNOWN;
  }
  const path = `${parsed.origin}${parsed.pathname}`;
  return path === parsed.origin ? `${parsed.origin}/` : path;
}

/**
 * Counter metric - monotonic counter with labels.
 */
class Counter {
  private name: string;
  private labelNames: string[];
  private values: Map<string, number> = new Map();

  constructor(name: string, labelNames: string[]) {
    this.name = name;
    this.labelNames = labelNames;
  }

  inc(labels: Record<string, string>, value = 1): void {
    const key = this.labelKey(labels);
    const current = this.values.get(key) ?? 0;
    this.values.set(key, current + value);
  }

  /** Current value for the given label set (0 when never incremented). */
  get(labels: Record<string, string>): number {
    return this.values.get(this.labelKey(labels)) ?? 0;
  }

  private labelKey(labels: Record<string, string>): string {
    return this.labelNames.map((ln) => labels[ln] ?? 'unknown').join('|');
  }

  format(): string[] {
    const lines: string[] = [];
    lines.push(`# HELP ${this.name} Total count of ${this.name}`);
    lines.push(`# TYPE ${this.name} counter`);
    for (const [key, value] of this.values.entries()) {
      const labels = key.split('|');
      const labelStr = labels.map((v, i) => `${this.labelNames[i]}="${v}"`).join(',');
      lines.push(`${this.name}{${labelStr}} ${value}`);
    }
    lines.push('');
    return lines;
  }
}

/**
 * Histogram metric - counts observations into buckets.
 */
class Histogram {
  private name: string;
  private labelNames: string[];
  private buckets: number[];
  private counts: Map<string, number> = new Map();
  private sums: Map<string, number> = new Map();

  constructor(name: string, labelNames: string[], buckets: number[]) {
    this.name = name;
    this.labelNames = labelNames;
    this.buckets = [...buckets].sort((a, b) => a - b);
  }

  observe(labels: Record<string, string>, value: number): void {
    const key = this.labelKey(labels);
    const currentCount = this.counts.get(key) ?? 0;
    const currentSum = this.sums.get(key) ?? 0;
    this.counts.set(key, currentCount + 1);
    this.sums.set(key, currentSum + value);

    // Cumulative buckets (Prometheus semantics): an observation lands in
    // every bucket whose upper bound it fits under, and in +Inf.
    for (const bucket of this.buckets) {
      if (value > bucket) continue;
      const leKey = this.labelKey(labels, String(bucket));
      const bucketCount = this.counts.get(leKey) ?? 0;
      this.counts.set(leKey, bucketCount + 1);
    }
  }

  /** Series key without `le`; bucket key with it. */
  private labelKey(labels: Record<string, string>, le?: string): string {
    const base = this.labelNames.map((ln) => labels[ln] ?? 'unknown').join('|');
    return le === undefined ? base : `${base}|${le}`;
  }

  format(): string[] {
    const lines: string[] = [];
    lines.push(`# HELP ${this.name} ${this.name}`);
    lines.push(`# TYPE ${this.name} histogram`);

    // Series keys live in `sums`: `counts` also holds bucket keys, and
    // printing those as series would duplicate every block.
    for (const key of this.sums.keys()) {
      this.pushSeries(lines, key);
    }
    lines.push('');
    return lines;
  }

  /** One label series: its buckets, its +Inf, its sum and count. */
  private pushSeries(lines: string[], key: string): void {
    const count = this.counts.get(key) ?? 0;
    const sum = this.sums.get(key) ?? 0;
    const labelStr = this.labelKeyToStr(key);
    const labels = this.labelsFromKey(key);

    for (const bucket of this.buckets) {
      const bucketCount = this.counts.get(this.labelKey(labels, String(bucket))) ?? 0;
      lines.push(`${this.name}_bucket{${labelStr},le="${bucket}"} ${bucketCount}`);
    }

    // +Inf holds every observation in the series by definition.
    lines.push(`${this.name}_bucket{${labelStr},le="+Inf"} ${count}`);
    lines.push(`${this.name}_sum{${labelStr}} ${sum}`);
    lines.push(`${this.name}_count{${labelStr}} ${count}`);
  }

  /** `name="value"` pairs for one label key. */
  private labelKeyToStr(key: string): string {
    const values = key.split('|');
    return this.labelNames.map((ln, i) => `${ln}="${values[i]}"`).join(',');
  }

  private labelsFromKey(key: string): Record<string, string> {
    const result: Record<string, string> = {};
    const values = key.split('|');
    for (let i = 0; i < this.labelNames.length; i++) {
      const labelName = this.labelNames[i];
      if (labelName !== undefined) {
        result[labelName] = values[i] ?? 'unknown';
      }
    }
    return result;
  }
}

/**
 * MetricsRegistry manages counters and histograms and renders them in Prometheus text format.
 */
export class MetricsRegistry {
  private counters: Map<string, Counter> = new Map();
  private histograms: Map<string, Histogram> = new Map();

  registerCounter(name: string, labelNames: string[]): Counter {
    const existing = this.counters.get(name);
    if (existing !== undefined) return existing;
    const counter = new Counter(name, labelNames);
    this.counters.set(name, counter);
    return counter;
  }

  registerHistogram(name: string, labelNames: string[], buckets: number[]): Histogram {
    const existing = this.histograms.get(name);
    if (existing !== undefined) return existing;
    const histogram = new Histogram(name, labelNames, buckets);
    this.histograms.set(name, histogram);
    return histogram;
  }

  format(): string {
    const lines: string[] = [];
    for (const counter of this.counters.values()) {
      lines.push(...counter.format());
    }
    for (const histogram of this.histograms.values()) {
      lines.push(...histogram.format());
    }
    return lines.join('\n');
  }
}

/**
 * Global metrics registry instance.
 */
export const metricsRegistry = new MetricsRegistry();

/**
 * Counter for total HTTP requests.
 */
export const httpRequestsTotal = metricsRegistry.registerCounter('http_requests_total', [
  'method',
  'path',
  'status',
]);

/**
 * Histogram for HTTP request duration.
 */
export const httpRequestDurationSeconds = metricsRegistry.registerHistogram('http_request_duration_seconds', [
  'method',
  'path',
  'status',
],
HTTP_DURATION_BUCKETS);

/**
 * Counter for errors.
 */
export const errorsTotal = metricsRegistry.registerCounter('errors_total', ['type', 'component']);

/**
 * Record an HTTP request for metrics.
 */
export function recordHttpRequest(params: {
  method: string;
  /** A URL or path metric label; reduced to origin+pathname before recording. */
  path: string;
  status: number;
  durationMs: number;
}): void {
  const path = sanitizeMetricPath(params.path);
  httpRequestsTotal.inc({ method: params.method, path, status: String(params.status) });
  httpRequestDurationSeconds.observe({ method: params.method, path, status: String(params.status) }, params.durationMs / 1000);
}

/**
 * Record an error for metrics.
 */
export function recordError(params: { type: string; component: string }): void {
  errorsTotal.inc({ type: params.type, component: params.component });
}

/**
 * Format all metrics in Prometheus text format.
 */
export function formatMetrics(): string {
  return metricsRegistry.format();
}

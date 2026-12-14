/**
 * Prometheus metrics tests: counter, histogram exposition format, registry,
 * and the record* helpers (including path sanitization before recording).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  HTTP_DURATION_BUCKETS,
  METRIC_PATH_UNKNOWN,
  MetricsRegistry,
  httpRequestsTotal,
  httpRequestDurationSeconds,
  errorsTotal,
  recordHttpRequest,
  recordError,
  formatMetrics,
} from '../metrics.js';

describe('Counter', () => {
  it('accumulates per label set and reports 0 for unknown labels', () => {
    const registry = new MetricsRegistry();
    const counter = registry.registerCounter('c_total', ['kind']);

    counter.inc({ kind: 'a' });
    counter.inc({ kind: 'a' });
    counter.inc({ kind: 'b' });

    expect(counter.get({ kind: 'a' })).toBe(2);
    expect(counter.get({ kind: 'b' })).toBe(1);
    expect(counter.get({ kind: 'never' })).toBe(0);
  });

  it('formats HELP/TYPE header and one line per label set', () => {
    const registry = new MetricsRegistry();
    const counter = registry.registerCounter('c_total', ['kind']);
    counter.inc({ kind: 'a' }, 3);

    const out = registry.format();

    expect(out).toContain('# HELP c_total Total count of c_total');
    expect(out).toContain('# TYPE c_total counter');
    expect(out).toContain('c_total{kind="a"} 3');
  });
});

describe('Histogram', () => {
  it('buckets an observation into the first bucket that fits', () => {
    const registry = new MetricsRegistry();
    const histogram = registry.registerHistogram('h_seconds', ['route'], [0.1, 1, 10]);

    histogram.observe({ route: '/a' }, 0.05);

    const out = registry.format();
    expect(out).toContain('# TYPE h_seconds histogram');
    expect(out).toContain('h_seconds_bucket{route="/a",le="0.1"} 1');
    expect(out).toContain('h_seconds_bucket{route="/a",le="1"} 1');
    expect(out).toContain('h_seconds_bucket{route="/a",le="+Inf"} 1');
    expect(out).toContain('h_seconds_sum{route="/a"} 0.05');
    expect(out).toContain('h_seconds_count{route="/a"} 1');
  });

  it('lands above every finite bucket in +Inf only', () => {
    const registry = new MetricsRegistry();
    const histogram = registry.registerHistogram('h_seconds', ['route'], [0.1, 1]);

    histogram.observe({ route: '/a' }, 30);

    const out = registry.format();
    expect(out).toContain('h_seconds_bucket{route="/a",le="0.1"} 0');
    expect(out).toContain('h_seconds_bucket{route="/a",le="1"} 0');
    expect(out).toContain('h_seconds_bucket{route="/a",le="+Inf"} 1');
  });

  it('sorts buckets so exposition order is monotonic', () => {
    const registry = new MetricsRegistry();
    const histogram = registry.registerHistogram('h_seconds', [], [10, 1, 0.5]);

    histogram.observe({}, 2);

    const bucketLines = registry.format().split('\n').filter((line) => line.startsWith('h_seconds_bucket'));
    const les = bucketLines.map((line) => line.match(/le="([^"]+)"/)![1]);
    expect(les).toEqual(['0.5', '1', '10', '+Inf']);
  });

  it('accumulates sum and count across observations', () => {
    const registry = new MetricsRegistry();
    const histogram = registry.registerHistogram('h_seconds', ['route'], [1]);
    histogram.observe({ route: '/a' }, 0.2);
    histogram.observe({ route: '/a' }, 0.4);

    const out = registry.format();
    expect(out).toContain('h_seconds_sum{route="/a"} 0.6000000000000001');
    expect(out).toContain('h_seconds_count{route="/a"} 2');
  });
});

describe('recordHttpRequest', () => {
  beforeEach(() => {
    // the registry is a module singleton: reset counters between tests
    httpRequestsTotal.values.clear();
    httpRequestDurationSeconds.counts.clear();
    httpRequestDurationSeconds.sums.clear();
  });

  it('records count and duration under the sanitized path label', () => {
    recordHttpRequest({
      method: 'GET',
      path: 'https://api.example.com/users?token=secret',
      status: 200,
      durationMs: 45,
    });

    expect(httpRequestsTotal.get({ method: 'GET', path: 'https://api.example.com/users', status: '200' })).toBe(1);
    expect(httpRequestDurationSeconds.counts.get('GET|https://api.example.com/users|200')).toBe(1);
    // 45ms recorded as seconds
    expect(httpRequestDurationSeconds.sums.get('GET|https://api.example.com/users|200')).toBeCloseTo(0.045, 10);
  });

  it('falls back to the unknown label for an unparseable path', () => {
    recordHttpRequest({ method: 'GET', path: 'not a url', status: 500, durationMs: 10 });

    expect(httpRequestsTotal.get({ method: 'GET', path: METRIC_PATH_UNKNOWN, status: '500' })).toBe(1);
  });
});

describe('recordError / formatMetrics', () => {
  it('counts errors by type and component, and prints the whole registry', () => {
    recordError({ type: 'TimeoutError', component: 'http' });

    expect(errorsTotal.get({ type: 'TimeoutError', component: 'http' })).toBeGreaterThanOrEqual(1);

    const out = formatMetrics();
    expect(out).toContain('# TYPE http_requests_total counter');
    expect(out).toContain('# TYPE http_request_duration_seconds histogram');
    expect(out).toContain('errors_total{type="TimeoutError",component="http"}');
  });
});

describe('HTTP_DURATION_BUCKETS', () => {
  it('matches the FULL-ORDER §11 bucket list, ascending', () => {
    expect(HTTP_DURATION_BUCKETS).toEqual([0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10]);
  });
});
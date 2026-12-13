import { describe, expect, it } from "vitest";
import { formatMetrics, httpRequestsTotal, recordError, recordHttpRequest } from "../index.js";

describe("tools/utils barrel", () => {
  it("exposes the metrics instrumentation seam", () => {
    recordHttpRequest({
      method: "GET",
      path: "https://api.example.com/health/live",
      status: 200,
      durationMs: 10,
    });
    recordError({ type: "validation", component: "tools" });
    const text = formatMetrics();

    expect(text).toContain("http_requests_total");
    expect(text).toContain("http_request_duration_seconds_bucket");
    expect(text).toContain("errors_total");
    expect(text).toContain("# TYPE http_requests_total counter");
    expect(
      httpRequestsTotal.get({
        method: "GET",
        path: "https://api.example.com/health/live",
        status: "200",
      }),
    ).toBeGreaterThan(0);
  });
});

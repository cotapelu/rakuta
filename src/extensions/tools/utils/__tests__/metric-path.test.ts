import { describe, expect, it } from "vitest";
import { formatMetrics, httpRequestsTotal, recordHttpRequest, sanitizeMetricPath } from "../metrics.ts";

describe("tools/utils/metrics", () => {
  describe("sanitizeMetricPath", () => {
    it("keeps origin and pathname", () => {
      expect(sanitizeMetricPath("https://api.example.com/v1/users")).toBe(
        "https://api.example.com/v1/users",
      );
    });

    it("drops the query string", () => {
      expect(sanitizeMetricPath("https://api.example.com/v1/users?page=2")).toBe(
        "https://api.example.com/v1/users",
      );
    });

    it("drops the fragment", () => {
      expect(sanitizeMetricPath("https://api.example.com/v1/users#top")).toBe(
        "https://api.example.com/v1/users",
      );
    });

    it("drops userinfo (user:password@)", () => {
      expect(sanitizeMetricPath("https://user:secret@api.example.com/v1")).toBe(
        "https://api.example.com/v1",
      );
    });

    it("drops a token carried in the query string", () => {
      const label = sanitizeMetricPath("https://api.example.com/v1?token=sk-abcdef123456");
      expect(label).toBe("https://api.example.com/v1");
      expect(label).not.toContain("sk-");
      expect(label).not.toContain("token");
    });

    it("does not leak a session id carried in the query string", () => {
      const label = sanitizeMetricPath("https://api.example.com/v1?session=abc123");
      expect(label).not.toContain("abc123");
    });

    it("normalizes a bare origin to a single path", () => {
      expect(sanitizeMetricPath("https://api.example.com")).toBe("https://api.example.com/");
    });

    it("keeps the port so two hosts do not collide", () => {
      expect(sanitizeMetricPath("http://localhost:8080/health")).toBe(
        "http://localhost:8080/health",
      );
    });

    it("returns the unknown placeholder for a relative value", () => {
      expect(sanitizeMetricPath("/v1/users")).toBe("unknown");
    });

    it("returns the unknown placeholder for a malformed value", () => {
      expect(sanitizeMetricPath("not a url")).toBe("unknown");
      expect(sanitizeMetricPath("")).toBe("unknown");
    });

    it("is idempotent for an already-normalized URL", () => {
      const once = sanitizeMetricPath("https://api.example.com/v1/users?a=1#b");
      expect(sanitizeMetricPath(once)).toBe(once);
    });
  });

  describe("recordHttpRequest", () => {
    it("records under the sanitized path label, not the raw URL", () => {
      recordHttpRequest({
        method: "GET",
        path: "https://api.example.com/v1/users?page=2&token=sk-secret",
        status: 200,
        durationMs: 12,
      });

      const value = httpRequestsTotal.get({
        method: "GET",
        path: "https://api.example.com/v1/users",
        status: "200",
      });
      expect(value).toBe(1);

      const raw = httpRequestsTotal.get({
        method: "GET",
        path: "https://api.example.com/v1/users?page=2&token=sk-secret",
        status: "200",
      });
      expect(raw).toBe(0);
    });

    it("keeps the secret out of the rendered metrics text", () => {
      recordHttpRequest({
        method: "POST",
        path: "https://api.example.com/v1/login?password=hunter2",
        status: 401,
        durationMs: 30,
      });

      const text = formatMetrics();
      expect(text).not.toContain("hunter2");
      expect(text).not.toContain("password");
    });

    it("collapses distinct query strings onto one series", () => {
      recordHttpRequest({
        method: "GET",
        path: "https://api.example.com/v1/search?q=a",
        status: 200,
        durationMs: 5,
      });
      recordHttpRequest({
        method: "GET",
        path: "https://api.example.com/v1/search?q=b",
        status: 200,
        durationMs: 5,
      });
      recordHttpRequest({
        method: "GET",
        path: "https://api.example.com/v1/search?q=c",
        status: 200,
        durationMs: 5,
      });

      expect(
        httpRequestsTotal.get({
          method: "GET",
          path: "https://api.example.com/v1/search",
          status: "200",
        }),
      ).toBe(3);
    });

    it("records an unparseable path under the unknown placeholder", () => {
      recordHttpRequest({
        method: "GET",
        path: "relative/path",
        status: 0,
        durationMs: 1,
      });

      expect(
        httpRequestsTotal.get({ method: "GET", path: "unknown", status: "0" }),
      ).toBe(1);
    });
  });
});
import { describe, expect, it } from "vitest";
import {
  correlationHeaders,
  generateRequestId,
  MAX_REQUEST_ID_LENGTH,
  REQUEST_ID_HEADER,
  resolveRequestId,
  sanitizeRequestId,
  withRequestIdHeader,
} from "../correlation-id.ts";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("tools/utils/correlation-id", () => {
  describe("generateRequestId", () => {
    it("returns a UUIDv4", () => {
      expect(generateRequestId()).toMatch(UUID_V4);
    });

    it("returns a distinct value per call", () => {
      const ids = new Set(Array.from({ length: 200 }, () => generateRequestId()));
      expect(ids.size).toBe(200);
    });
  });

  describe("sanitizeRequestId", () => {
    it("accepts a well-formed ID", () => {
      expect(sanitizeRequestId("abc-123_X.Y")).toBe("abc-123_X.Y");
    });

    it("accepts an ID at exactly the length limit", () => {
      const atLimit = "a".repeat(MAX_REQUEST_ID_LENGTH);
      expect(sanitizeRequestId(atLimit)).toBe(atLimit);
    });

    it("rejects an ID over the length limit", () => {
      expect(sanitizeRequestId("a".repeat(MAX_REQUEST_ID_LENGTH + 1))).toBeNull();
    });

    it("rejects an empty ID", () => {
      expect(sanitizeRequestId("")).toBeNull();
    });

    it("rejects non-string input", () => {
      expect(sanitizeRequestId(undefined)).toBeNull();
      expect(sanitizeRequestId(null)).toBeNull();
      expect(sanitizeRequestId(42)).toBeNull();
      expect(sanitizeRequestId({ id: "abc" })).toBeNull();
      expect(sanitizeRequestId(["abc"])).toBeNull();
    });

    it("rejects header-injection attempts (CRLF)", () => {
      expect(sanitizeRequestId("abc\r\nX-Evil: 1")).toBeNull();
      expect(sanitizeRequestId("abc\nX-Evil: 1")).toBeNull();
      expect(sanitizeRequestId("abc\r")).toBeNull();
    });

    it("rejects values outside the safe alphabet", () => {
      expect(sanitizeRequestId("abc def")).toBeNull();
      expect(sanitizeRequestId("abc:def")).toBeNull();
      expect(sanitizeRequestId("abc;def")).toBeNull();
      expect(sanitizeRequestId("../../etc/passwd")).toBeNull();
      expect(sanitizeRequestId("abc\u0000def")).toBeNull();
      expect(sanitizeRequestId("café")).toBeNull();
    });
  });

  describe("resolveRequestId", () => {
    it("generates an ID when no header is present", () => {
      expect(resolveRequestId({})).toMatch(UUID_V4);
    });

    it("propagates a safe caller-supplied ID unchanged", () => {
      const headers = { [REQUEST_ID_HEADER]: "upstream-trace-42" };
      expect(resolveRequestId(headers)).toBe("upstream-trace-42");
    });

    it("matches the caller header case-insensitively", () => {
      const headers = { "x-request-id": "lower-case-id" };
      expect(resolveRequestId(headers)).toBe("lower-case-id");
    });

    it("discards an unsafe caller ID and generates a fresh one", () => {
      const headers = { [REQUEST_ID_HEADER]: "evil\r\nX-Injected: 1" };
      expect(resolveRequestId(headers)).toMatch(UUID_V4);
    });

    it("does not overwrite the caller header object", () => {
      const headers = { [REQUEST_ID_HEADER]: "upstream-1" };
      resolveRequestId(headers);
      expect(headers[REQUEST_ID_HEADER]).toBe("upstream-1");
    });

    it("uses the injected generator for deterministic tests", () => {
      const generate = () => "fixed-id";
      expect(resolveRequestId({}, generate)).toBe("fixed-id");
    });
  });

  describe("withRequestIdHeader", () => {
    it("adds the canonical header when absent", () => {
      const headers = withRequestIdHeader({ Accept: "application/json" }, "trace-1");
      expect(headers).toEqual({
        Accept: "application/json",
        [REQUEST_ID_HEADER]: "trace-1",
      });
    });

    it("overwrites a caller-supplied canonical spelling with the resolved ID", () => {
      // The caller's value has already been sanitized by resolveRequestId
      // before reaching here, so replacement is safe and not a bypass.
      const headers = withRequestIdHeader({ [REQUEST_ID_HEADER]: "stale" }, "trace-1");
      expect(headers[REQUEST_ID_HEADER]).toBe("trace-1");
    });

    it("leaves a non-canonical casing of the header in place", () => {
      // Case-insensitive dedup happens in buildCurlArgs; this helper only
      // guarantees the canonical entry exists.
      const headers = withRequestIdHeader({ "x-request-id": "stale" }, "trace-1");
      expect(headers["x-request-id"]).toBe("stale");
      expect(headers[REQUEST_ID_HEADER]).toBe("trace-1");
    });

    it("does not mutate the input", () => {
      const input = { Accept: "application/json" };
      withRequestIdHeader(input, "trace-1");
      expect(input).toEqual({ Accept: "application/json" });
    });

    it("generates an ID when none is supplied", () => {
      expect(withRequestIdHeader({})[REQUEST_ID_HEADER]).toMatch(UUID_V4);
    });
  });

  describe("correlationHeaders", () => {
    it("returns the ID and the decorated headers together", () => {
      const { requestId, headers } = correlationHeaders({}, () => "trace-1");
      expect(requestId).toBe("trace-1");
      expect(headers[REQUEST_ID_HEADER]).toBe("trace-1");
    });

    it("keeps an existing safe upstream ID", () => {
      const { requestId, headers } = correlationHeaders(
        { [REQUEST_ID_HEADER]: "upstream-9" },
        () => "generated",
      );
      expect(requestId).toBe("upstream-9");
      expect(headers[REQUEST_ID_HEADER]).toBe("upstream-9");
    });

    it("replaces an unsafe upstream ID", () => {
      const { requestId } = correlationHeaders(
        { [REQUEST_ID_HEADER]: "bad id" },
        () => "generated",
      );
      expect(requestId).toBe("generated");
    });

    it("preserves unrelated headers", () => {
      const { headers } = correlationHeaders(
        { Accept: "text/plain", Authorization: "Bearer x" },
        () => "trace-1",
      );
      expect(headers.Accept).toBe("text/plain");
      expect(headers.Authorization).toBe("Bearer x");
    });
  });
});
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { executeHttp, buildCurlArgs } from "../extensions/tools/sub-tools/http.js";
import {
  DEFAULT_TIMEOUT_SECONDS,
  MAX_TIMEOUT_SECONDS,
  parseHttpRequest,
} from "../extensions/tools/sub-tools/http-request.js";

/** A fake execution context that records the command and its arguments. */
function fakeContext(result: Record<string, unknown> = {}) {
  const calls: Array<{ command: string; args: string[] }> = [];
  const ctx = {
    exec: async (command: string, args: string[]) => {
      calls.push({ command, args });
      return { stdout: "ok", stderr: "", code: 0, killed: false, ...result };
    },
  };
  return { ctx, calls };
}

describe("http request validation", () => {
  it("applies the defaults", () => {
    const request = parseHttpRequest({ url: "https://example.com" });

    expect(request.method).toBe("GET");
    expect(request.timeout).toBe(DEFAULT_TIMEOUT_SECONDS);
    expect(request.headers).toEqual({});
    expect(request.insecure).toBe(false);
    expect(request.verbose).toBe(false);
  });

  it("uppercases the method", () => {
    expect(parseHttpRequest({ url: "https://example.com", method: "post" }).method).toBe("POST");
  });

  it("rejects an unsupported method", () => {
    expect(() => parseHttpRequest({ url: "https://example.com", method: "TRACE" })).toThrow(
      /Unsupported HTTP method/,
    );
  });

  it("rejects a missing or malformed url", () => {
    expect(() => parseHttpRequest({})).toThrow(/Missing required parameter: url/);
    expect(() => parseHttpRequest({ url: "not a url" })).toThrow(/Invalid URL/);
  });

  it("rejects every scheme except http and https", () => {
    expect(() => parseHttpRequest({ url: "file:///etc/passwd" })).toThrow(/Unsupported URL scheme/);
    expect(() => parseHttpRequest({ url: "ftp://example.com/file" })).toThrow(/Unsupported URL scheme/);
  });

  it("clamps the timeout", () => {
    expect(parseHttpRequest({ url: "https://example.com", timeout: 10_000 }).timeout).toBe(
      MAX_TIMEOUT_SECONDS,
    );
    expect(parseHttpRequest({ url: "https://example.com", timeout: -1 }).timeout).toBe(
      DEFAULT_TIMEOUT_SECONDS,
    );
    expect(parseHttpRequest({ url: "https://example.com", timeout: "abc" }).timeout).toBe(
      DEFAULT_TIMEOUT_SECONDS,
    );
  });

  it("keeps only string headers", () => {
    const request = parseHttpRequest({
      url: "https://example.com",
      headers: { Accept: "application/json", broken: 42 },
    });

    expect(request.headers).toEqual({ Accept: "application/json" });
  });
});

describe("http sub-tool", () => {
  it("runs curl with the url of a GET request", async () => {
    const { ctx, calls } = fakeContext();

    const result = await executeHttp({ url: "https://example.com/api" }, "/tmp", undefined, ctx);

    expect(result.isError).toBe(false);
    expect(result.content[0].text).toBe("ok");
    expect(calls[0].command).toBe("curl");
    expect(calls[0].args).toContain("https://example.com/api");
    expect(calls[0].args).not.toContain("-X");
  });

  it("passes the headers, the timeout and the flags", async () => {
    const { ctx, calls } = fakeContext();

    await executeHttp(
      {
        url: "https://example.com",
        method: "PUT",
        headers: { Authorization: "Bearer token" },
        timeout: 12,
        insecure: true,
        user: "user:pass",
        verbose: true,
      },
      "/tmp",
      undefined,
      ctx,
    );

    const args = calls[0].args;
    expect(args).toContain("-X");
    expect(args).toContain("PUT");
    expect(args).toContain("Authorization: Bearer token");
    expect(args).toContain("--max-time");
    expect(args).toContain("12");
    expect(args).toContain("-k");
    expect(args).toContain("-u");
    expect(args).toContain("user:pass");
    expect(args).toContain("-v");
  });

  it("sends the body through a private temporary file", async () => {
    const { ctx, calls } = fakeContext();
    let bodyContent = "";
    let bodyPath = "";

    const capturingCtx = {
      exec: async (command: string, args: string[]) => {
        calls.push({ command, args });
        const dataIndex = args.indexOf("--data");
        bodyPath = args[dataIndex + 1].replace(/^@/, "");
        bodyContent = readFileSync(bodyPath, "utf8");
        return { stdout: "ok", stderr: "", code: 0, killed: false };
      },
    };

    await executeHttp(
      { url: "https://example.com", method: "POST", body: { hello: "world" } },
      "/tmp",
      undefined,
      capturingCtx,
    );

    expect(bodyContent).toBe('{"hello":"world"}');
    // The body lives in an exclusive directory, not in a predictable file name.
    // Cycle 37: the temp-dir prefix followed the package brand, not the upstream
    // fork's name. The prefix is an internal artifact name (never user-facing),
    // so it is asserted here to keep it from drifting back.
    expect(bodyPath).toContain("rakuta-curl-");
    expect(bodyPath).not.toContain("curl-data-");
    // The temporary file and its directory are removed after the request.
    expect(existsSync(bodyPath)).toBe(false);
  });

  it("rejects an invalid request before curl runs", async () => {
    const { ctx, calls } = fakeContext();

    const result = await executeHttp({ url: "file:///etc/passwd" }, "/tmp", undefined, ctx);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Unsupported URL scheme");
    expect(calls).toHaveLength(0);
  });

  it("reports a failed request", async () => {
    const { ctx } = fakeContext({ stdout: "", stderr: "curl: (6) could not resolve host", code: 6 });

    const result = await executeHttp({ url: "https://example.com" }, "/tmp", undefined, ctx);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("could not resolve host");
  });

  it("reports an execution error", async () => {
    const ctx = {
      exec: async () => {
        throw new Error("command not found");
      },
    };

    const result = await executeHttp({ url: "https://example.com" }, "/tmp", undefined, ctx);

    expect(result.isError).toBe(true);
    // The message carries the correlation ID so the failure is diagnosable
    // after the fact, and the underlying cause must still be readable.
    expect(result.content[0].text).toMatch(
      /^HTTP error: HTTP request [0-9a-f-]{36} failed: command not found$/,
    );
  });

  it("builds the curl arguments without a body file", () => {
    const request = parseHttpRequest({ url: "https://example.com" });

    expect(buildCurlArgs(request, null)).toEqual([
      "-sS",
      "--max-time",
      String(DEFAULT_TIMEOUT_SECONDS),
      "https://example.com",
    ]);
  });

  it("sends exactly one X-Request-ID header and echoes it in details", async () => {
    const { ctx, calls } = fakeContext();

    const result = await executeHttp({ url: "https://example.com/api" }, "/tmp", undefined, ctx);

    const correlationHeaders = calls[0].args.filter(
      (arg, i) => i > 0 && calls[0].args[i - 1] === "-H" && arg.startsWith("X-Request-ID:"),
    );
    expect(correlationHeaders).toHaveLength(1);

    const sent = correlationHeaders[0].slice("X-Request-ID:".length).trim();
    expect(result.details?.requestId).toBe(sent);
  });

  it("propagates a safe caller-supplied correlation ID unchanged", async () => {
    const { ctx, calls } = fakeContext();

    await executeHttp(
      { url: "https://example.com/api", headers: { "X-Request-ID": "upstream-trace-42" } },
      "/tmp",
      undefined,
      ctx,
    );

    const sent = headerValue(calls[0].args, "X-Request-ID");
    expect(sent).toBe("upstream-trace-42");
    expect(occurrences(calls[0].args, "X-Request-ID")).toBe(1);
  });

  it("matches the caller correlation header case-insensitively", async () => {
    const { ctx, calls } = fakeContext();

    await executeHttp(
      { url: "https://example.com/api", headers: { "x-request-id": "lower-case-id" } },
      "/tmp",
      undefined,
      ctx,
    );

    expect(headerValue(calls[0].args, "x-request-id")).toBe("lower-case-id");
    expect(occurrences(calls[0].args, "x-request-id")).toBe(1);
  });

  it("discards an unsafe caller correlation ID instead of forwarding it", async () => {
    const { ctx, calls } = fakeContext();

    await executeHttp(
      { url: "https://example.com/api", headers: { "X-Request-ID": "evil\r\nX-Injected: 1" } },
      "/tmp",
      undefined,
      ctx,
    );

    const sent = headerValue(calls[0].args, "X-Request-ID");
    expect(sent).not.toContain("\r");
    expect(sent).not.toContain("\n");
    expect(sent).not.toContain("X-Injected");
    expect(sent).not.toBe("evil\r\nX-Injected: 1");
    expect(occurrences(calls[0].args, "X-Request-ID")).toBe(1);
  });

  it("keeps unrelated headers alongside the correlation header", async () => {
    const { ctx, calls } = fakeContext();

    await executeHttp(
      { url: "https://example.com/api", headers: { Accept: "text/plain" } },
      "/tmp",
      undefined,
      ctx,
    );

    expect(headerValue(calls[0].args, "Accept")).toBe("text/plain");
    expect(occurrences(calls[0].args, "X-Request-ID")).toBe(1);
  });

  it("records the failed request in metrics and surfaces its request ID", async () => {
    const { ctx } = fakeContext({ code: 7, stdout: "", stderr: "connection refused" });

    const result = await executeHttp({ url: "https://example.com/api" }, "/tmp", undefined, ctx);

    expect(result.isError).toBe(true);
    expect(result.details?.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("carries the request ID into the error when spawn throws", async () => {
    const ctx = {
      exec: async () => {
        throw new Error("spawn failed");
      },
    };

    const result = await executeHttp({ url: "https://example.com/api" }, "/tmp", undefined, ctx);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/HTTP error: HTTP request [0-9a-f-]{36} failed: spawn failed/);
  });
});

/** The value curl was given for a header name. */
function headerValue(args: string[], name: string): string | undefined {
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "-H" && args[i + 1]?.toLowerCase().startsWith(`${name.toLowerCase()}:`)) {
      return args[i + 1].slice(name.length + 1).trim();
    }
  }
  return undefined;
}

/** How many curl args carry a header of the given name. */
function occurrences(args: string[], name: string): number {
  return args.filter(
    (arg, i) => i > 0 && args[i - 1] === "-H" && arg.toLowerCase().startsWith(`${name.toLowerCase()}:`),
  ).length;
}

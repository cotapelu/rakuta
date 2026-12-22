#!/usr/bin/env node

/**
 * HTTP Sub-Tool
 * Web requests with structured API (cleaner than raw curl)
 */

import { Type } from "typebox";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  BODY_METHODS,
  type HttpRequest,
  parseHttpRequest,
} from "./http-request.js";
import { recordHttpRequest } from "../utils/metrics.js";
import { correlationHeaders, REQUEST_ID_HEADER } from "../utils/correlation-id.js";

export const httpSchema = Type.Object({
  method: Type.Optional(Type.String({ description: "GET, POST, PUT, DELETE, PATCH (default: GET)" })),
  url: Type.String({ description: "URL to request" }),
  headers: Type.Optional(Type.Record(Type.String(), Type.String())),
  body: Type.Optional(Type.Any({ description: "Request body (will be JSON stringified if object)" })),
  timeout: Type.Optional(Type.Number({ description: "Timeout in seconds (default: 30)" })),
  insecure: Type.Optional(Type.Boolean()),
  user: Type.Optional(Type.String()),
  verbose: Type.Optional(Type.Boolean()),
});

/** The result shape of the tool. */
interface HttpToolResult {
  content: Array<{ type: "text"; text: string }>;
  details: Record<string, unknown> | undefined;
  isError: boolean;
}

/** The result of a failed request. */
function errorResult(message: string): HttpToolResult {
  return { content: [{ type: "text", text: message }], details: undefined, isError: true };
}

/**
 * Write the request body into a private temporary file.
 *
 * The directory is created with `mkdtemp` (exclusive and unpredictable) and
 * the file with mode 0600, so a local attacker cannot pre-create the path and
 * redirect the body to another file.
 */
async function writeBodyFile(request: HttpRequest): Promise<string | null> {
  if (!request.body || !(BODY_METHODS as readonly string[]).includes(request.method)) {
    return null;
  }
  const body = typeof request.body === "string" ? request.body : JSON.stringify(request.body);
  const directory = await fs.mkdtemp(path.join(tmpdir(), "rakuta-curl-"));
  const filePath = path.join(directory, "body.json");
  await fs.writeFile(filePath, body, { encoding: "utf8", mode: 0o600 });
  return filePath;
}

/** Remove the temporary body file and its directory. */
async function removeBodyFile(filePath: string | null): Promise<void> {
  if (!filePath) return;
  try {
    await fs.rm(path.dirname(filePath), { recursive: true, force: true });
  } catch {
    // The request already finished; a leftover file must not fail the call.
  }
}

/**
 * Build the curl arguments of a request.
 *
 * `requestId`, when present, is sent as the correlation header so the outgoing
 * request can be joined with its metrics line and its error message. When the
 * caller already supplied that header it is not repeated — two headers with
 * one name is how a trace chain silently breaks.
 */
export function buildCurlArgs(
  request: HttpRequest,
  bodyFile: string | null,
  requestId?: string,
): string[] {
  const args: string[] = ["-sS"];
  if (request.method !== "GET") args.push("-X", request.method);
  if (requestId) args.push("-H", `${REQUEST_ID_HEADER}: ${requestId}`);
  for (const [key, value] of Object.entries(request.headers)) {
    if (key.toLowerCase() === REQUEST_ID_HEADER.toLowerCase()) continue;
    args.push("-H", `${key}: ${value}`);
  }
  if (bodyFile) args.push("--data", `@${bodyFile}`);
  args.push("--max-time", String(request.timeout));
  if (request.insecure) args.push("-k");
  if (request.user) args.push("-u", request.user);
  if (request.verbose) args.push("-v");
  args.push(request.url);
  return args;
}

/** Run the request and map the curl result to the tool result. */
async function runRequest(
  request: HttpRequest,
  cwd: string,
  signal: AbortSignal | undefined,
  ctx: { exec: (cmd: string, args: string[], opts: { cwd: string; signal: AbortSignal | undefined }) => Promise<{ code: number; stdout: string; stderr: string; killed?: boolean }> },
): Promise<HttpToolResult> {
  const bodyFile = (await writeBodyFile(request)) as string;
  const { requestId } = correlationHeaders(request.headers);
  const startTime = Date.now();
  try {
    return await runCurlRequest(request, bodyFile, requestId, cwd, signal, ctx);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return buildHttpErrorResult(request, requestId, startTime, message);
  } finally {
    await removeBodyFile(bodyFile);
  }
}

async function runCurlRequest(
  request: HttpRequest,
  bodyFile: string,
  requestId: string,
  cwd: string,
  signal: AbortSignal | undefined,
  ctx: { exec: (cmd: string, args: string[], opts: { cwd: string; signal: AbortSignal | undefined }) => Promise<{ code: number; stdout: string; stderr: string; killed?: boolean }> },
): Promise<HttpToolResult> {
  const startTime = Date.now();
  const curlArgs = buildCurlArgs(request, bodyFile, requestId);
  const result = await ctx.exec("curl", curlArgs, { cwd, signal });
  const durationMs = Date.now() - startTime;
  recordHttpRequest({
    method: request.method,
    path: request.url,
    status: result.code,
    durationMs,
  });
  return buildHttpToolResult(result, requestId, request);
}

function buildHttpToolResult(
  result: { code: number; stdout: string; stderr: string; killed?: boolean },
  requestId: string,
  request: HttpRequest
): HttpToolResult {
  return {
    content: [{ type: "text", text: result.stdout || result.stderr }],
    details: {
      exitCode: result.code,
      killed: result.killed,
      url: request.url,
      method: request.method,
      requestId,
    },
    isError: result.code !== 0,
  };
}

function buildHttpErrorResult(
  request: HttpRequest,
  requestId: string,
  startTime: number,
  message: string
): HttpToolResult {
  const durationMs = Date.now() - startTime;
  recordHttpRequest({
    method: request.method,
    path: request.url,
    status: 0,
    durationMs,
  });
  throw new Error(`HTTP request ${requestId} failed: ${message}`);
}

export async function executeHttp(
  args: unknown,
  cwd: string,
  signal?: AbortSignal,
  ctx?: { exec: (cmd: string, args: string[], opts: { cwd: string; signal: AbortSignal | undefined }) => Promise<{ code: number; stdout: string; stderr: string; killed?: boolean }> },
): Promise<HttpToolResult> {
  let request: HttpRequest;
  try {
    request = parseHttpRequest(args);
    if (!ctx) throw new Error("HTTP context is required");
    return await runRequest(request, cwd, signal, ctx);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return errorResult(`HTTP error: ${message}`);
  }
}

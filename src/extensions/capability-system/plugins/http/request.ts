#!/usr/bin/env node
/**
 * http.request capability
 * Universal HTTP client for all API interactions
 */

import { Type } from "typebox";

export const schema = Type.Object({
  method: Type.Optional(Type.Union([
    Type.Literal("GET"), Type.Literal("POST"), Type.Literal("PUT"),
    Type.Literal("DELETE"), Type.Literal("PATCH"), Type.Literal("HEAD"), Type.Literal("OPTIONS")
  ], { description: "HTTP method" })),
  url: Type.String({ description: "Full URL including query parameters", format: "uri" }),
  headers: Type.Optional(Type.Record(Type.String(), Type.String(), { description: "HTTP headers" })),
  body: Type.Optional(Type.Union([Type.String(), Type.Object({}), Type.Null()], { description: "Request body" })),
  timeout: Type.Optional(Type.Number({ description: "Timeout in milliseconds", minimum: 1000, maximum: 300000 })),
  followRedirects: Type.Optional(Type.Boolean({ description: "Follow HTTP redirects" })),
  validateStatus: Type.Optional(Type.Boolean({ description: "Throw on non-2xx status" })),
}, { required: ["url"], additionalProperties: false });

const DEFAULT_TIMEOUT_MS = 30000;
const HTTP_STATUS_OK_MIN = 200;
const HTTP_STATUS_OK_MAX = 300;

interface HttpRequestParams {
  method?: "GET" | "POST" | "PUT" | "DELETE" | "PATCH" | "HEAD" | "OPTIONS";
  url: string;
  headers?: Record<string, string>;
  body?: string | Record<string, any> | null;
  timeout?: number;
  followRedirects?: boolean;
  validateStatus?: boolean;
}

interface HttpResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  data: any;
  url: string;
  durationMs: number;
}

function parseBody(body: string | Record<string, any> | null | undefined, headers: Record<string, string>): { body: string | undefined; contentType: string | undefined } {
  if (body === null || body === undefined) return { body: undefined, contentType: undefined };
  if (typeof body === "string") return { body, contentType: headers["content-type"] };
  const json = JSON.stringify(body);
  return { body: json, contentType: "application/json" };
}

function parseResponse(response: Response): Promise<HttpResponse> {
  const contentType = response.headers.get("content-type") || "";
  const isJson = contentType.includes("application/json");

  return response.text().then(text => {
    const data = parseResponseBody(text, isJson);
    const headers = extractHeaders(response.headers);
    return buildHttpResponse(response, headers, data);
  });
}

function parseResponseBody(text: string, isJson: boolean): any {
  if (!isJson || !text) return text;
  try { return JSON.parse(text); } catch { return text; }
}

function extractHeaders(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {};
  headers.forEach((value, key) => { result[key] = value; });
  return result;
}

function buildHttpResponse(response: Response, headers: Record<string, string>, data: any): HttpResponse {
  return {
    status: response.status,
    statusText: response.statusText,
    headers,
    data,
    url: response.url,
    durationMs: 0
  };
}

type HttpResult = {
  content: { type: string; text: string }[];
  isError: boolean;
  details: any;
};

function buildRequestHeaders(headers: Record<string, string>, contentType: string | undefined): Record<string, string> {
  const requestHeaders: Record<string, string> = { ...headers };
  if (contentType && !requestHeaders["content-type"]) {
    requestHeaders["content-type"] = contentType;
  }
  return requestHeaders;
}

/**
 * Fetch redirect modes (Node global fetch / undici). Declared locally because
 * tsconfig has no DOM lib, so the DOM `RequestRedirect` alias is unavailable.
 */
type FetchRedirectMode = "follow" | "manual" | "error";

function buildFetchOptions(method: string, requestHeaders: Record<string, string>, bodyStr: string | undefined, controller: AbortController, followRedirects: boolean) {
  const redirect: FetchRedirectMode = followRedirects ? "follow" : "manual";
  return {
    method,
    headers: requestHeaders,
    body: bodyStr,
    signal: controller.signal,
    redirect,
  };
}

function errorResult(msg: string, url: string, method: string, startTime: number): HttpResult {
  return {
    content: [{ type: "text" as const, text: `❌ HTTP Error: ${msg}` }],
    isError: true,
    details: { error: msg, url, method, durationMs: Date.now() - startTime },
  };
}

function successResult(result: HttpResponse, startTime: number): HttpResult {
  result.durationMs = Date.now() - startTime;
  const text = typeof result.data === "string" ? result.data : JSON.stringify(result.data, null, 2);
  return {
    content: [{ type: "text" as const, text: `✅ HTTP ${result.status} ${result.statusText} (${result.durationMs}ms)\n${text}` }],
    isError: false,
    details: result,
  };
}

function failureResult(result: HttpResponse): HttpResult {
  return {
    content: [{ type: "text" as const, text: `❌ HTTP ${result.status} ${result.statusText}\n${JSON.stringify(result.data, null, 2)}` }],
    isError: true,
    details: { error: `HTTP ${result.status}`, ...result },
  };
}

type ResolvedParams = {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | Record<string, any> | null | undefined;
  timeout: number;
  followRedirects: boolean;
  validateStatus: boolean;
};

function resolveRequestParams(params: HttpRequestParams): ResolvedParams {
  return {
    method: params.method ?? "GET",
    url: params.url,
    headers: params.headers ?? {},
    body: params.body,
    timeout: params.timeout ?? DEFAULT_TIMEOUT_MS,
    followRedirects: params.followRedirects ?? true,
    validateStatus: params.validateStatus ?? true,
  };
}

function setupTimeout(timeout: number): { controller: AbortController; timeoutId: ReturnType<typeof setTimeout> } {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);
  return { controller, timeoutId };
}

async function performFetch(params: ResolvedParams, controller: AbortController): Promise<HttpResponse> {
  const { body: bodyStr, contentType } = parseBody(params.body, params.headers);
  const requestHeaders = buildRequestHeaders(params.headers, contentType);
  const response = await fetch(params.url, buildFetchOptions(params.method, requestHeaders, bodyStr, controller, params.followRedirects));
  return parseResponse(response);
}

export async function execute(params: HttpRequestParams, _ctx: any): Promise<any> {
  const startTime = Date.now();
  const resolved = resolveRequestParams(params);
  const { controller, timeoutId } = setupTimeout(resolved.timeout);

  try {
    const result = await performFetch(resolved, controller);
    clearTimeout(timeoutId);
    if (resolved.validateStatus && (result.status < HTTP_STATUS_OK_MIN || result.status >= HTTP_STATUS_OK_MAX)) {
      return failureResult(result);
    }
    return successResult(result, startTime);
  } catch (error: any) {
    clearTimeout(timeoutId);
    const msg = error.name === "AbortError" ? `Request timeout after ${resolved.timeout}ms` : error.message;
    return errorResult(msg, resolved.url, resolved.method, startTime);
  }
}

export default { execute, schema };

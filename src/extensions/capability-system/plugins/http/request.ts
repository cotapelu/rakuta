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
    let data: any = text;
    if (isJson && text) {
      try { data = JSON.parse(text); } catch { /* keep as text */ }
    }
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => { headers[key] = value; });
    return {
      status: response.status,
      statusText: response.statusText,
      headers,
      data,
      url: response.url,
      durationMs: 0
    };
  });
}

export async function execute(params: HttpRequestParams, _ctx: any): Promise<any> {
  const startTime = Date.now();
  const {
    method = "GET",
    url,
    headers = {},
    body,
    timeout = 30000,
    followRedirects = true,
    validateStatus = true
  } = params;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);

  try {
    const { body: bodyStr, contentType } = parseBody(body, headers);
    const requestHeaders: Record<string, string> = { ...headers };
    if (contentType && !requestHeaders["content-type"]) {
      requestHeaders["content-type"] = contentType;
    }

    const response = await fetch(url, {
      method,
      headers: requestHeaders,
      body: bodyStr,
      signal: controller.signal,
      redirect: followRedirects ? "follow" : "manual"
    });

    clearTimeout(timeoutId);
    const result = await parseResponse(response);
    result.durationMs = Date.now() - startTime;

    if (validateStatus && (result.status < 200 || result.status >= 300)) {
      return {
        content: [{ type: "text" as const, text: `❌ HTTP ${result.status} ${result.statusText}\n${JSON.stringify(result.data, null, 2)}` }],
        isError: true,
        details: { error: `HTTP ${result.status}`, ...result }
      };
    }

    return {
      content: [{ type: "text" as const, text: `✅ HTTP ${result.status} ${result.statusText} (${result.durationMs}ms)\n${typeof result.data === "string" ? result.data : JSON.stringify(result.data, null, 2)}` }],
      isError: false,
      details: result
    };

  } catch (error: any) {
    clearTimeout(timeoutId);
    const msg = error.name === "AbortError" ? `Request timeout after ${timeout}ms` : error.message;
    return {
      content: [{ type: "text" as const, text: `❌ HTTP Error: ${msg}` }],
      isError: true,
      details: { error: msg, url, method, durationMs: Date.now() - startTime }
    };
  }
}

export default { execute, schema };

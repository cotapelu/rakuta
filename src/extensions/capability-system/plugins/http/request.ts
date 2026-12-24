import { Type } from "typebox";

interface HttpRequestParams {
  method?: "GET" | "POST" | "PUT" | "DELETE" | "PATCH" | "HEAD" | "OPTIONS";
  url: string;
  headers?: Record<string, string>;
  body?: string | Record<string, unknown> | null;
  timeout?: number;
  followRedirects?: boolean;
  validateStatus?: boolean;
}

interface HttpResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  data: unknown;
  url: string;
  durationMs: number;
}

function parseBody(body: string | Record<string, unknown> | null | undefined, headers: Record<string, string>): { body: string | undefined; contentType: string | undefined } {
  if (body === null || body === undefined) return { body: undefined, contentType: undefined };
  if (typeof body === "string") return { body, contentType: headers["content-type"] };
  const json = JSON.stringify(body);
  return { body: json, contentType: "application/json" };
}

function parseResponse(response: Response): Promise<HttpResponse> {
  const contentType = response.headers.get("content-type") ?? "";
  const isJson = contentType.includes("application/json");

  return response.text().then(text => {
    const data = parseResponseBody(text, isJson);
    const headers = extractHeaders(response.headers);
    return buildHttpResponse(response, headers, data);
  });
}

function parseResponseBody(text: string, isJson: boolean): unknown {
  if (!isJson || text === '') return text;
  try { return JSON.parse(text); } catch { return text; }
}

function extractHeaders(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of headers.entries()) {
    result[key] = value;
  }
  return result;
}

function buildHttpResponse(response: Response, headers: Record<string, string>, data: unknown): HttpResponse {
  return {
    status: response.status,
    statusText: response.statusText,
    headers,
    data,
    url: response.url,
    durationMs: 0,
  };
}

export const schema = Type.Object({
  url: Type.String({ description: "URL to request" }),
  method: Type.Optional(Type.Union([Type.Literal("GET"), Type.Literal("POST"), Type.Literal("PUT"), Type.Literal("DELETE"), Type.Literal("PATCH"), Type.Literal("HEAD"), Type.Literal("OPTIONS")])),
  headers: Type.Optional(Type.Record(Type.String(), Type.String())),
  body: Type.Optional(Type.Union([Type.String(), Type.Record(Type.String(), Type.Unknown())])),
  timeout: Type.Optional(Type.Number()),
  followRedirects: Type.Optional(Type.Boolean()),
  validateStatus: Type.Optional(Type.Boolean()),
}, { additionalProperties: false });

interface HttpCtx {
  cwd?: string;
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  [key: string]: unknown;
}

interface HttpResult {
  content: { type: string; text: string }[];
  isError?: boolean;
  details?: unknown;
}

export async function execute(params: HttpRequestParams, ctx: HttpCtx): Promise<HttpResult> {
  const startTime = Date.now();
  try {
    const fetchFn = ctx.fetch ?? ((url: string, init?: RequestInit) => globalThis.fetch(url, init));
    const response = await fetchFn(params.url, buildInit(params));
    const httpResponse = await parseResponse(response);
    httpResponse.durationMs = Date.now() - startTime;
    return buildHttpResult(httpResponse, !response.ok);
  } catch (error: unknown) {
    return buildHttpError(error);
  }
}

function buildHttpResult(httpResponse: HttpResponse, isError: boolean): HttpResult {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(httpResponse, null, 2) }],
    details: httpResponse,
    isError,
  };
}

function buildHttpError(error: unknown): HttpResult {
  const msg = error instanceof Error ? error.message : String(error);
  return {
    content: [{ type: "text" as const, text: `❌ HTTP request failed: ${msg}` }],
    isError: true,
    details: { error: msg },
  };
}

function buildInit(params: HttpRequestParams): RequestInit {
  // Track headers as a plain record so content-type can be merged without
  // spreading RequestInit.headers (typed HeadersInit, which may be an array).
  const headers: Record<string, string> = { ...params.headers };
  const init: RequestInit = { method: params.method ?? "GET" };
  if (params.headers !== undefined) init.headers = headers;
  if (params.body !== undefined) {
    const { body, contentType } = parseBody(params.body, params.headers ?? {});
    if (body !== undefined) init.body = body;
    if (contentType !== undefined) {
      headers["content-type"] = contentType;
      init.headers = headers;
    }
  }
  if (params.timeout !== undefined) {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), params.timeout);
    init.signal = controller.signal;
  }
  return init;
}

export default { execute, schema };

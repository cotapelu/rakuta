/**
 * Shared plumbing for the two keyless lanes: response-side alias restoration,
 * upstream error translation, and the transport guards both lanes need because
 * they speak to gateways that are not strict OpenAI servers:
 *
 *   - the body's shape decides how it is read, not `Content-Type` — these
 *     gateways are observed answering 200 with a JSON content-type over a full
 *     SSE frame stream, *and* answering a stream request with one JSON document,
 *     which the OpenAI SDK silently drops as "no SSE lines" and hands back as an
 *     empty turn (the dsh plugin learned this the hard way: issue #6);
 *   - a stream that sends keepalive comments and then nothing must die on a
 *     deadline instead of holding the turn open (dsh: issue #460);
 *   - DeepSeek v4 sometimes leaks `<｜DSML｜…>` control markup into visible text.
 *
 * @module pi-extension/lane.js
 */
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/compat'
import { rotateSession } from './fingerprint.js'
import { createDsmlScrubber, foldToSse, friendlyMessage, readHead, readRemainder, replayStream, sniffBody, SNIFF_BYTES, transportCause, withIdleTimeout } from './transport.js'

function toStringSafe(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value)
}

const DEFAULT_IDLE_MS = 300_000;
const LANE_ERROR_PREVIEW_LENGTH = 200;

/** How long a stream may go without a `data:`-bearing chunk. 0 disables. */
const IDLE_MS = Number(process.env['OFM_STREAM_IDLE_MS'] ?? DEFAULT_IDLE_MS)

/**
 * One assistant-stream event, as the wrapper rewrites it.
 *
 * The events come from the SDK's event stream and carry a `partial` message
 * whose content blocks are rewritten in place, so the block fields the wrapper
 * touches (`name`, `type`, `text`) are typed rather than reached for.
 */
interface StreamContentBlock {
  type?: string
  name?: string
  text?: string
}

export interface StreamEvent {
  type?: string
  delta?: string
  contentIndex?: number
  toolCall?: { name?: string }
  partial?: { content?: unknown }
  [key: string]: unknown
}

/** The scrubber that folds DSML markup out of a text stream. */
interface DsmlScrubber {
  push(text: string): string
  flush(): string
}

/** The shape the wrapper pushes into: the SDK's assistant event stream. */
interface OuterStream {
  push(event: StreamEvent): void
  end(): void
}

/** The running text a scrub has produced, plus the event that carried it. */
interface ScrubState {
  lastText: StreamEvent | null
  cleanSoFar: string
}

/** Minimal HeadBuffer shape matching what transport.readHead returns. */
interface HeadBufferLike {
  reader: ReadableStreamDefaultReader<Uint8Array>
  chunks: Uint8Array[]
  done: boolean
  text: string
  decoder: TextDecoder
}

function renameAliasedBlock(block: StreamContentBlock | undefined, aliases: Map<string, string>): void {
  const name = block?.['name']
  if (block !== undefined && name !== undefined && aliases.has(name)) block['name'] = aliases.get(name) ?? ''
}

function renameAliasedToolCall(event: StreamEvent, aliases: Map<string, string>): void {
  const call = event.toolCall
  const name = call?.['name']
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- aliases.get nullish fallback intentional
  if (call !== undefined && name !== undefined && aliases.has(name)) call['name'] = aliases.get(name) ?? ''
}

function isAliasedToolcallEvent(event: StreamEvent, aliases: Map<string, string> | null): boolean {
  return aliases !== null && aliases.size > 0 && typeof event.type === "string" && event.type.startsWith("toolcall")
}

function handleToolcallEvent(event: StreamEvent, aliases: Map<string, string> | null): void {
  if (aliases === null) return
  const content = event.partial?.content
  const block = Array.isArray(content) ? (content[event.contentIndex ?? -1] as StreamContentBlock | undefined) : undefined
  renameAliasedBlock(block, aliases)
  renameAliasedToolCall(event, aliases)
}

function scrubTextDelta(event: StreamEvent, scrubber: DsmlScrubber, state: ScrubState): void {
  const raw = typeof event.delta === "string" ? event.delta : ""
  const scrubbed = scrubber.push(raw)
  state.cleanSoFar += scrubbed
  event.delta = scrubbed
  const content = event.partial?.content
  const block = Array.isArray(content) ? (content[event.contentIndex ?? -1] as StreamContentBlock | undefined) : undefined
  if (block !== undefined && block.type === "text") block.text = state.cleanSoFar
  state.lastText = event
}

function isTextDeltaEvent(event: StreamEvent): boolean {
  return event.type === "text_delta" && typeof event.delta === "string"
}

function flushScrubberTail(scrubber: DsmlScrubber, state: ScrubState): void {
  const tail = scrubber.flush()
  if (tail !== '') {
    state.cleanSoFar += tail
    const lastText = state.lastText
    if (lastText !== null) {
      const prior = typeof lastText.delta === "string" ? lastText.delta : ""
      lastText.delta = `${prior}${tail}`
      const content = lastText.partial?.content
      const block = Array.isArray(content) ? (content[lastText.contentIndex ?? -1] as StreamContentBlock | undefined) : undefined
      if (block !== undefined && block.type === "text") block.text = state.cleanSoFar
    }
  }
}

/** One event: alias-restore, optional DSML scrub, then forward. */
function forwardEvent(
  event: StreamEvent,
  aliases: Map<string, string> | null,
  scrubber: DsmlScrubber | null,
  state: ScrubState,
  onEvent: ((event: StreamEvent) => void) | undefined,
  outer: OuterStream,
): void {
  if (isAliasedToolcallEvent(event, aliases)) handleToolcallEvent(event, aliases)
  if (scrubber !== null && isTextDeltaEvent(event)) scrubTextDelta(event, scrubber, state)
  outer.push(translateError(event))
  onEvent?.(event)
}

/**
 * Forward `inner`, renaming tool calls back from the fingerprint aliases.
 *
 * The request side renamed the caller's own `read` tool out of the gate slot;
 * the model answered under that alias, and the transcript, the tool registry and
 * the user all speak the original name. The `partial` message is the object pi
 * finalises, so both the event and its block are rewritten.
 */
export function restoreAliases(
  inner: AsyncIterable<StreamEvent>,
  /** The alias map to undo, or `null` when this lane registers no aliases. */
  aliases: Map<string, string> | null,
  { onEvent, scrubDsml = false }: { onEvent?: (event: StreamEvent) => void; scrubDsml?: boolean } = {},
): OuterStream {
  const outer = createAssistantMessageEventStream() as unknown as OuterStream
  const scrubber = scrubDsml ? createDsmlScrubber() : null
  const state: ScrubState = { lastText: null, cleanSoFar: "" }

  // The provider appends every delta to the message's text block as it goes,
  // and it can be ahead of this wrapper (the SDK pushes without waiting for us),
  // so the block is written from this accumulator rather than by editing out a
  // suffix: `block.text = cleanSoFar` is right however much the SDK has appended.
  // The async part of this transformer is deliberately started and not awaited:
  // the caller gets `outer` back immediately and drains it. Rejections are
  // funnelled into the stream via the catch below, so nothing escapes.
  void restoreAliasesInner(inner, aliases, scrubber, state, outer, onEvent)
  return outer
}

async function restoreAliasesInner(
  inner: AsyncIterable<StreamEvent>,
  aliases: Map<string, string> | null,
  scrubber: DsmlScrubber | null,
  state: ScrubState,
  outer: OuterStream,
  onEvent?: (event: StreamEvent) => void,
): Promise<void> {
  try {
    for await (const event of inner) {
      forwardEvent(event, aliases, scrubber, state, onEvent, outer)
    }
    // A held tail that never resolved into a markup opening is spare text; it
    // rides the last text block, the only one that can carry it.
    if (scrubber !== null) flushScrubberTail(scrubber, state)
    outer.end()
  } catch (error) {
    outer.push({ type: 'error', reason: 'error', error: errorMessageOf(error) })
    outer.end()
  }
}

function errorMessageOf(error: unknown): Record<string, unknown> {
  const message = error instanceof Error ? error.message : String(error)
  return {
    role: 'assistant',
    content: [],
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: 'error',
    // A transport failure reads "fetch failed" with no reason; walk the cause
    // chain so the socket fact (ENOTFOUND, ECONNRESET, TLS) reaches the user.
    errorMessage: `${message}${transportCause(error)}`,
    timestamp: Date.now(),
  }
}

/**
 * Translate the free lanes' own failure vocabulary into something actionable.
 * The gateways name their refusals inside the body, and pi's error formatting
 * already stringified that body into `errorMessage`; a bare `HTTP 403` tells the
 * user nothing.
 */
export function translateError(event: StreamEvent): StreamEvent {
  if (event.type !== 'error') return event
  const errorObj = event['error'] as Record<string, unknown> | undefined
  const message = toStringSafe(errorObj?.['errorMessage'] ?? '')
  const rewritten = friendlyMessage(message)
  if (errorObj !== undefined && rewritten !== null) errorObj['errorMessage'] = rewritten
  return event
}

/** True when the stream ended on the free lane's quota error. */
export function isQuotaExhausted(event: StreamEvent | null | undefined): boolean {
  if (event === null || event === undefined) return false
  if (event.type !== 'error') return false
  const errorObj = event['error'] as Record<string, unknown> | undefined
  const message = toStringSafe(errorObj?.['errorMessage'] ?? '')
  return /FreeUsageLimitError|429|usage limit/i.test(message)
}

/**
 * Compose fetch wrappers around a base fetch, innermost last:
 * `composeFetches(base, a, b)` runs `a` around `b` around `base`. Each wrapper
 * has the shape `next => (input, init)` and returns the innermost `fetch` when
 * no wrapper is given.
 */
/** A fetch wrapper: one fetch around another. */
type FetchWrapper = (next: typeof fetch) => typeof fetch

export function composeFetches(base: typeof fetch = fetch, ...wrappers: FetchWrapper[]): typeof fetch {
  const list = wrappers.filter((wrap) => typeof wrap === 'function').reverse()
  let next = typeof base === 'function' ? base : fetch
  for (const wrap of list) next = wrap(next)
  return next
}

/**
 * Fetch wrapper that removes a header the lane must not send.
 *
 * Kilo's free pool answers only when the request carries no credential: a
 * placeholder token is a `401 INVALID_TOKEN` there, so the SDK's Authorization
 * header is dropped on the way out and everything else is left untouched.
 */
function makeFetchWithoutHeader(header: string): (next: typeof fetch) => (input: string | Request | URL, init?: RequestInit) => Promise<Response> {
  const name = header.toLowerCase()
  return (next: typeof fetch): ((input: string | Request | URL, init?: RequestInit) => Promise<Response>) => {
    return async (input: string | Request | URL, init?: RequestInit): Promise<Response> => {
      if (input instanceof Request) {
        const headers = new Headers(input.headers)
        headers.delete(name)
        return await next(new Request(input, { headers }))
      }
      const headers = new Headers(init?.headers)
      headers.delete(name)
      return await next(input, { ...init, headers })
    }
  }
}

export function fetchWithoutHeader(header: string, _baseFetch: typeof fetch = fetch): (next: typeof fetch) => (input: string | Request | URL, init?: RequestInit) => Promise<Response> {
  return makeFetchWithoutHeader(header)
}

function isSseContentType(response: Response): boolean {
  const type = String(response.headers.get('content-type') ?? '').toLowerCase()
  return type.includes('text/event-stream')
}

function applyIdleGuard(stream: ReadableStream<Uint8Array>, response: Response, idleMs: number): Response {
  const body = withIdleTimeout(stream, idleMs)
  return body === null || body === undefined
    ? response
    : new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers })
}

function handleJsonBody(text: string, response: Response): Response {
  return sseResponse(foldToSse(text), response.status, headersToRecord(response.headers))
}

function readBodyHead(response: Response, sniffBytes: number, init: RequestInit | undefined, idleMs: number): Promise<HeadBufferLike> {
  return readHead(response.body as ReadableStream<Uint8Array>, sniffBytes, { signal: init?.signal as AbortSignal | undefined, timeoutMs: idleMs } as { signal?: AbortSignal; timeoutMs?: number })
}

function headersToRecord(headers: Headers): Record<string, string> {
  const record: Record<string, string> = {}
  for (const [key, value] of headers.entries()) {
    record[key] = value
  }
  return record
}

/**
 * Transport guard: read the body by shape, never by `Content-Type`.
 *
 * A response that is not already SSE (and is not an error — those carry the
 * gateway's own envelope and must reach the SDK's error path verbatim) is
 * sniffed by head, not buffered:
 *   - SSE frames with a wrong content-type are re-wrapped unchanged, so the
 *     turn survives the gateway's mislabelling;
 *   - one JSON document answering a stream request is folded into a single SSE
 *     event, which is what the SDK can parse;
 *   - markup or an empty body becomes a typed error instead of a silent empty
 *     turn.
 */
export function sseGuard(next: typeof fetch): (input: string | Request | URL, init?: RequestInit) => Promise<Response> {
  return async (input: string | Request | URL, init?: RequestInit): Promise<Response> => {
    const response = await next(input, init)
    if (!response.ok || response.body === null) return response
    if (isSseContentType(response)) return applyIdleGuard(response.body, response, IDLE_MS)
    return await handleNonSseResponse(response, init)
  }
}

/** Handle a response that is not already labelled SSE: sniff its head to determine the true shape. */
async function handleNonSseResponse(response: Response, init?: RequestInit): Promise<Response> {
  // Not labelled SSE: sniff only a head, so a live SSE stream is not buffered
  // to its end before the first token (issue #6). The head bytes are replayed
  // in front of the still-live reader; a non-stream body is finished and read.
  const head = await readBodyHead(response, SNIFF_BYTES, init, IDLE_MS)
  const headText = typeof head.text === 'string' ? head.text : String(head.text)
  const shape = sniffBody(headText)
  if (shape === 'sse') return sseResponse(replayStream(head), response.status, headersToRecord(response.headers))
  const text = head.done ? headText : String(await readRemainder(head))
  if (shape === 'json') return handleJsonBody(text, response)
  if (shape === 'empty') throw new Error('the gateway answered 200 with an empty body; the request produced no stream')
  const textStr = typeof text === 'string' ? text : String(text)
  const preview = textStr.slice(0, LANE_ERROR_PREVIEW_LENGTH)
  throw new Error(friendlyMessage(textStr) ?? `the gateway answered 200 with a non-stream body: ${preview}`)
}

/**
 * Re-wrap a body as an SSE response, keeping status and headers: a whole text
 * (the JSON fold) is emitted as one chunk, a `ReadableStream` (the replayed
 * mislabelled SSE) is passed through so its later bytes keep streaming.
 */
function sseResponse(source: string | ReadableStream<Uint8Array>, status: number, headers: Record<string, string>): Response {
  const stream = typeof source === 'string'
    ? new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(source))
        controller.close()
      },
    })
    : source
  const next = new Headers(headers)
  next.set('content-type', 'text/event-stream')
  next.delete('content-length')
  return new Response(withIdleTimeout(stream, IDLE_MS), { status, headers: next })
}

/**
 * Idle watchdog for a response body: each chunk that carries a `data:` line
 * resets the deadline; keepalive comments do not, exactly as dsh's reader does —
 * otherwise a gateway that pings every 15s keeps a wedged, token-less turn alive
 * indefinitely. Disabled with OFM_STREAM_IDLE_MS=0.
 */

/** The session seed for one turn: pi's session id when it has one. */
export function sessionSeedOf(options?: { sessionId?: string }): string {
  const id = options?.sessionId
  const trimmed = typeof id === 'string' ? id.trim() : '';
  return trimmed !== '' ? trimmed : 'global'
}

/** Rotate the mapped upstream session after a spent session. */
export function rotateOnQuota(event: StreamEvent | null | undefined, seed: string): void {
  if (isQuotaExhausted(event)) rotateSession(seed)
}

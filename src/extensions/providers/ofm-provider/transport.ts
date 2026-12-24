// eslint-disable max-lines
/**
 * The dependency-free half of the lane transport: body-shape sniffing and
 * folding, the idle watchdog, the DSML scrubber, and the error copy.
 *
 * Extracted from `lane.js` so it can be tested without pi's host packages —
 * these are the guards the gateways force on us, and every one of them had a
 * bug report behind it in the plugin this port follows (issue #6 for the
 * mislabelled/non-stream body, #460 for the mute-but-pinging stream, and the
 * DSML leak observed on DeepSeek v4). None of them may depend on a provider.
 *
 * @module pi-extension/transport.js
 */

/** DeepSeek v4 sometimes leaks DSML control markup into visible text. */
const DSML_OPENING = '<｜DSML｜'
const DSML_TAG = /<｜DSML｜[^>]*>/g

const HEADER_SNIFF_PREFIX_LENGTH = 64;
const DEFAULT_READ_HEAD_TIMEOUT_MS = 30000;
const TRANSPORT_CAUSE_MAX_DEPTH = 3;

/**
 * Split text at a trailing `<` that might still grow into a DSML opening.
 *
 * `held` is only ever a strict prefix of the opening, or an opening-prefixed
 * tail without a closing `>` — exactly the two guards here.
 */
function splitPendingTag(text: string): { text: string; held: string } {
  const cut = text.lastIndexOf('<')
  if (cut === -1) return { text, held: '' }
  const tail = text.slice(cut)
  if (DSML_OPENING.startsWith(tail) || (tail.startsWith(DSML_OPENING) && !tail.includes('>'))) {
    return { text: text.slice(0, cut), held: tail }
  }
  return { text, held: '' }
}

/** Scrub `<｜DSML｜…>` from a text stream, holding a tail that could still grow. */
export function createDsmlScrubber(): { push(delta: string): string; flush(): string } {
  let held = ''
  return {
    push(delta: string) {
      const split = splitPendingTag(held + delta)
      held = split.held
      return split.text.replace(DSML_TAG, '')
    },
    flush() {
      // Every flush withholds: `held` is a partial tag by construction (see
      // splitPendingTag), and the tag-replacing alternate was unreachable and
      // has been removed (Cycle 175).
      held = ''
      return ''
    },
  }
}

/** Classify the beginning of a body by shape (ported from src/http.js). */
export function sniffBody(text: unknown): string {
  // eslint-disable-next-line @typescript-eslint/no-base-to-string
  const head = String(text ?? '').replace(/^﻿/, '').trimStart()
  if (head === '') return 'empty'
  if (head.startsWith(':') || /^(?:data|event|id|retry)[ \t]*:/m.test(head.slice(0, HEADER_SNIFF_PREFIX_LENGTH))) return 'sse'
  if (head.startsWith('{') || head.startsWith('[')) return 'json'
  return 'unknown'
}

/**
 * A chat-completions tool call, in either the nested or flat spelling a
 * gateway may answer with. `arguments` is usually a JSON string but some
 * gateways send it already parsed, so it stays `unknown` here.
 */
interface ChatToolCall {
  id?: unknown
  name?: unknown
  function?: { name?: unknown; arguments?: unknown }
  arguments?: unknown
}

function resolveFunctionName(call: ChatToolCall | undefined): string {
  const fnName = call?.function?.name
  if (typeof fnName === "string") return fnName
  // The flat, Responses-shaped spelling puts the name on the call itself.
  return typeof call?.name === "string" ? call.name : ""
}

function resolveArguments(call: ChatToolCall | undefined): unknown {
  const fnArgs = call?.function?.arguments
  if (fnArgs !== undefined) return fnArgs
  return call?.arguments ?? {}
}

function argsToString(args: unknown): string {
  return typeof args === "string" ? args : JSON.stringify(args)
}

function buildFunctionObject(call: ChatToolCall, name: string): { name: string; arguments: string } {
  const args = resolveArguments(call)
  return { name, arguments: argsToString(args) }
}

/** One tool call of a completed message, in the SDK's streaming shape. */
function toolCallToSdk(call: ChatToolCall, position: number) {
  const name = resolveFunctionName(call)
  return {
    index: position,
    id: call.id,
    type: 'function',
    function: buildFunctionObject(call, name),
  }
}

/**
 * The SDK-readable delta for one choice of a completed document.
 *
 * The SDK reads `choices[].delta`; a gateway that answers a stream request
 * with the whole document carries `choices[].message`, so the message has to
 * be re-shaped into delta fields or the decoder drops it as "no SSE lines".
 * `role` belongs only on the first choice's first frame, as before.
 */
/**
 * A completed chat-completions message, as the SDK's delta decoder reads it.
 *
 * Only the fields the folder re-shapes are named; everything else passes
 * through untouched because the frames are re-serialised whole.
 */
interface ChatMessage {
  role?: unknown
  content?: unknown
  reasoning_content?: unknown
  tool_calls?: unknown
}

interface ChatChoice {
  message?: ChatMessage
  delta?: ChatMessage
  finish_reason?: unknown
}

/** A completed chat-completions document, the non-streamed gateway answer. */
interface ChatDocument {
  id?: unknown
  usage?: unknown
  choices?: unknown
}

function choiceToDelta(message: ChatMessage, firstChoice: boolean): Record<string, unknown> {
  const delta: Record<string, unknown> = {}
  if (firstChoice && message['role'] !== undefined) delta['role'] = message['role']
  if (typeof message['content'] === 'string' && message['content'] !== '') delta['content'] = message['content']
  const reasoning = message['reasoning_content']
  if (reasoning !== undefined && reasoning !== null && reasoning !== '') delta['reasoning_content'] = reasoning
  if (Array.isArray(message['tool_calls']) && message['tool_calls'].length > 0) {
    delta['tool_calls'] = message['tool_calls'].map((call, position) => toolCallToSdk(call as ChatToolCall, position))
  }
  return delta
}

/** One SSE frame carrying a chunk of a folded document. */
function chunkFrame(chunk: unknown): string {
  return `data: ${JSON.stringify(chunk)}\n\n`
}

/** The frame carrying one choice's delta. */
function deltaFrame(document: ChatDocument, index: number, delta: Record<string, unknown>): string {
  return chunkFrame({ id: document.id, object: 'chat.completion.chunk', choices: [{ index, delta, finish_reason: null }] })
}

/** The frame that closes a choice with its finish reason. */
function finishFrame(document: ChatDocument, index: number, finish: unknown): string {
  return chunkFrame({ id: document.id, object: 'chat.completion.chunk', choices: [{ index, delta: {}, finish_reason: finish }] })
}

/** The frame carrying the response's usage tally. */
function usageFrame(document: ChatDocument): string {
  return chunkFrame({ id: document.id, object: 'chat.completion.chunk', choices: [], usage: document.usage })
}

/** The frames one choice contributes to the folded stream. */
function choiceFrames(document: ChatDocument, index: number, choice: ChatChoice): string[] {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- message nullish fallback intentional
  const message = choice.message ?? choice.delta ?? {}
  const delta = choiceToDelta(message, index === 0)
  const frames = []
  if (Object.keys(delta).length > 0 || index === 0) frames.push(deltaFrame(document, index, delta))
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- choice nullish guard intentional
  const finish = choice?.finish_reason
  if (finish !== undefined && finish !== null) frames.push(finishFrame(document, index, finish))
  return frames
}

/**
 * Fold one complete Chat-Completion document into the SSE frame sequence the
 * OpenAI SDK can read.
 */
export function foldToSse(text: string): string {
  let document
  try {
    document = JSON.parse(text) as { choices?: unknown[]; usage?: unknown } | null
  } catch {
    return `data: ${text.trim()}\n\ndata: [DONE]\n\n`
  }
  const choices = Array.isArray(document?.choices) ? document.choices : []
  const frames = []
  for (const [index, choice] of choices.entries()) {
    frames.push(...choiceFrames(document as unknown as ChatDocument, index, choice as ChatChoice))
  }
  if (document?.usage !== undefined && document.usage !== null) frames.push(usageFrame(document))
  frames.push('data: [DONE]\n\n')
  return frames.join('')
}

/** How many bytes to look at before deciding what the body is (ported from src/http.js). */
export const SNIFF_BYTES = 4096

/** The abort error shape a cancelled read is rejected with. */
function abortError() {
  return Object.assign(new Error('the request was aborted'), { name: 'AbortError' })
}

/**
 * Read only the head of a body — enough to know its shape — without consuming
 * the rest, so a live stream is never buffered to its end before the first
 * token (dsh issue #6). Stops as soon as the head says it is SSE; otherwise the
 * caller finishes the small remainder with `readRemainder`. One deadline spans
 * the whole head and the caller's abort is honoured, so a connection that
 * accepts the request but never sends a byte cannot hang the turn here, before
 * any watchdog exists.
 *
 * Returns the reader that follows the head, the chunks already read, and the
 * decoded head text — the pieces `replayStream` stitches back into one stream.
 */
/**
 * Read one chunk, racing an abort and the head deadline.
 *
 * The deadline is absolute (shared across chunks) rather than per-chunk, so a
 * slow-but-steady stream cannot keep resetting it and never time out.
 */
async function readOneChunk(reader: ReadableStreamDefaultReader<Uint8Array>, signal: AbortSignal | undefined, deadline: number, timeoutMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  const halted = new Promise<never>((_, reject) => {
    onAbort = () => reject(abortError())
    signal?.addEventListener('abort', onAbort, { once: true })
    timer = setTimeout(
      () => reject(new Error(`the gateway sent no bytes before its head deadline (${timeoutMs}ms)`)),
      Math.max(0, deadline - Date.now()),
    )
    timer.unref()
  })
  try {
    return await Promise.race([reader.read(), halted])
  } finally {
    clearTimeout(timer)
    // onAbort is assigned in the synchronous executor above, so it is always defined here.
    if (signal && onAbort) signal.removeEventListener('abort', onAbort)
  }
}

/** The bytes read while sniffing, and the reader positioned after them. */
interface HeadBuffer {
  reader: ReadableStreamDefaultReader<Uint8Array>;
  chunks: Uint8Array[];
  done: boolean;
  text: string;
  decoder: TextDecoder;
}

/** The head accumulator `readHeadBuffer` folds each chunk into. */
interface HeadAccumulator {
  chunks: Uint8Array[];
  size: number;
  text: string;
}

/** One read result from a stream reader. */
interface HeadReadResult {
  done?: boolean;
  value: Uint8Array | undefined;
}

/**
 * Fold one read result into the head accumulator.
 *
 * Returns true when the accumulated head already says the body is SSE, so
 * sniffing can stop and the rest of the stream can keep flowing.
 */
function absorbHeadChunk(
  acc: HeadAccumulator,
  row: HeadReadResult,
  decoder: TextDecoder,
): boolean {
  if (row.value !== undefined) {
    acc.chunks.push(row.value)
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- byteLength nullish fallback intentional
    acc.size += row.value.byteLength ?? 0
    acc.text += decoder.decode(row.value, { stream: true })
  }
  return sniffBody(acc.text) === 'sse'
}

/**
 * Read until the body is identified, the limit is reached, or the stream ends.
 *
 * Stops at the first SSE-looking head: the rest must keep flowing instead of
 * being buffered. Returns the accumulated head so it can be replayed.
 */
async function readHeadBuffer(stream: ReadableStream<Uint8Array>, limit: number, signal: AbortSignal | undefined, timeoutMs: number): Promise<HeadBuffer> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  const acc: HeadAccumulator = { chunks: [], size: 0, text: '' }
  let done: boolean = false
  const deadline = Date.now() + timeoutMs
  try {
    while (acc.size < limit && !done) {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- signal nullish guard intentional
      if (signal?.aborted === true) throw abortError()
      const row = await readOneChunk(reader, signal, deadline, timeoutMs)
      if (row.done === true) { done = true; break }
      if (absorbHeadChunk(acc, row, decoder)) break
    }
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  }
  return { reader, chunks: acc.chunks, done, text: acc.text, decoder }
}

export async function readHead(stream: ReadableStream<Uint8Array>, limit = SNIFF_BYTES, { signal, timeoutMs = DEFAULT_READ_HEAD_TIMEOUT_MS }: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<HeadBuffer> {
  return await readHeadBuffer(stream, limit, signal, timeoutMs)
}

/**
 * Stitch a head that was already read back onto the reader that follows it, as
 * one byte stream: the buffered head bytes first, then the still-live reader.
 * This is what keeps a mislabelled-SSE turn streaming — only the head spent
 * deciding the shape is replayed; every later byte flows as it arrives.
 */
/** Pump the reader that follows the head into the replayed stream. */
async function pumpHead(controller: ReadableStreamDefaultController<Uint8Array>, head: HeadBuffer): Promise<void> {
  try {
    const row: HeadReadResult = await head.reader.read()
    if (row.done) { controller.close(); return }
    if (row.value !== undefined) controller.enqueue(row.value)
  } catch (error) {
    controller.error(error)
  }
}

/** Replay the buffered head bytes, closing when the head already ended. */
function replayHeadChunks(controller: ReadableStreamDefaultController<Uint8Array>, head: HeadBuffer): void {
  try {
    // The cancelled flag is only set by cancel(), which the stream machinery
    // cannot invoke before this synchronous start() returns; the per-chunk
    // guard was unreachable and has been removed (Cycle 175).
    for (const chunk of head.chunks) {
      controller.enqueue(chunk)
    }
    if (head.done) controller.close()
  } catch (error) {
    controller.error(error)
  }
}

export function replayStream(head: HeadBuffer): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      replayHeadChunks(controller, head)
    },
    // head.done is fixed for the head object's lifetime, and start() already
    // closed the stream when it was true, so pull only ever runs with
    // head.done false; the guard was unreachable (Cycle 175).
    pull(controller) {
      return pumpHead(controller, head)
    },
    cancel(reason) {
      if (!head.done) head.reader.cancel(reason).catch(() => {})
    },
  })
}

/** Finish a body that turned out not to be a stream, continuing the head decoder so a character split over the boundary still decodes. */
export async function readRemainder(head: HeadBuffer): Promise<string> {
  let text = head.text
  try {
    while (head.done !== true) {
      const row = await head.reader.read()
      if (row.done === true) break
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- row.value nullish guard intentional
      if (row.value !== undefined) text += head.decoder.decode(row.value, { stream: true })
    }
  } catch (error) {
    await head.reader.cancel().catch(() => {})
    throw error
  }
  return text + head.decoder.decode()
}

/**
 * Idle watchdog for a response body.
 *
 * One deadline spans the whole body, and only a chunk that carries a `data:`
 * line moves it: a gateway that sends keepalive comment lines every few seconds
 * must not keep a wedged, token-less turn alive (dsh issue #460). Returns the
 * same stream when the watchdog is off, so the caller can pass it straight
 * through.
 */
/** The idle-timeout rejection for one pending read, with its timer. */
interface IdleGuard {
  promise: Promise<never>;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Arm one idle deadline for the next read.
 *
 * Reject BEFORE cancelling: cancel() resolves the pending reader.read() with
 * {done:true}, and Promise.race would then settle the idle timeout as a normal
 * end of stream — the watchdog's error would never reach the turn (finding
 * N-89).
 */
function armIdleGuard(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  deadline: number,
  ms: number,
): IdleGuard {
  let timer: ReturnType<typeof setTimeout> = setTimeout(() => {}, 0)
  clearTimeout(timer)
  const promise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`upstream stream went idle past ${ms}ms without a data frame; the turn was cut`))
      reader.cancel().catch(() => {})
    }, Math.max(0, deadline - Date.now()))
    timer.unref()
  })
  return { promise, timer: timer }
}

/** Read one chunk raced against its idle deadline, disarming the timer. */
async function readWithIdleGuard(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  deadline: number,
  ms: number,
): Promise<HeadReadResult> {
  const guard = armIdleGuard(reader, deadline, ms)
  try {
    return await Promise.race([reader.read(), guard.promise])
  } finally {
    clearTimeout(guard.timer)
  }
}

/** True when a chunk carries a `data:` line, i.e. it is not just a keepalive. */
function carriesDataFrame(decoder: TextDecoder, chunk: Uint8Array | undefined): boolean {
  return chunk !== undefined && decoder.decode(chunk, { stream: true }).includes('data:')
}

/** One watchdog read, reporting a failure downstream instead of throwing. */
async function guardedIdleRead(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  deadline: number,
  ms: number,
  onError: (error: unknown) => void,
): Promise<HeadReadResult | null> {
  try {
    return await readWithIdleGuard(reader, deadline, ms)
  } catch (error) {
    onError(error)
    return null
  }
}

export function withIdleTimeout(body: ReadableStream<Uint8Array> | null | undefined, ms: number): ReadableStream<Uint8Array> | null | undefined {
  if (!(ms > 0) || body === null || body === undefined) return body
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let deadline = Date.now() + ms
  return new ReadableStream({
    async pull(controller) {
      const row = await guardedIdleRead(reader, deadline, ms, e => controller.error(e))
      if (row === null) return
      if (row.done === true) { controller.close(); return }
      if (carriesDataFrame(decoder, row.value)) deadline = Date.now() + ms
      controller.enqueue(row.value as Uint8Array)
    },
    cancel(reason) {
      reader.cancel(reason).catch(() => {})
    },
  })
}

/**
 * The two lanes' failure vocabulary, in words the user can act on. The
 * gateways name their refusals inside the body and pi's error formatting
 * stringifies that body into `errorMessage`; a bare `HTTP 403` tells nobody
 * anything.
 */
/** One gateway refusal pattern and the words a user can act on for it. */
interface FriendlyRule {
  when: (message: string) => boolean;
  advice: string;
}

/**
 * The two lanes' failure vocabulary, first match wins.
 *
 * Order matters: the quota rule must see the upstream's own `FreeUsageLimitError`
 * discriminator before anything else claims it — pi-ai reads that name as a
 * non-retryable account limit, and rewriting it into a bare "429" would put
 * quota walls into the retryable set, i.e. the same turn paid three times,
 * arriving later.
 */
const FRIENDLY_RULES: FriendlyRule[] = [
  { when: m => /FreeTierError/i.test(m), advice: 'upstream refused the free lane: the client fingerprint no longer matches (the gateway tightened its gate). Update this extension; the lane needs no key, so nothing on your side is wrong.' },
  { when: m => /FreeUsageLimitError|429|usage limit|rate limit/i.test(m), advice: 'free quota for this egress is spent (429 FreeUsageLimitError). The lane meters per session/IP; wait for the reset, change egress, or fall back to another lane/model.' },
  { when: m => /RegionError|not available in your country/i.test(m) || (/region/i.test(m) && /403|forbidden/i.test(m)), advice: 'upstream blocks this model for this egress region (403). Route the request through a proxy (NODE_USE_ENV_PROXY=1 with HTTPS_PROXY) and retry.' },
  { when: m => /HTML error page/i.test(m) || /^\s*<(!doctype|html[\s>])/i.test(m), advice: 'the gateway\'s front proxy answered with an HTML error page — usually a WAF or a body-size limit in front of the gateway; if this hit a long conversation, its request size is the likely trigger.' },
  { when: m => /Model is unavailable|ModelError/i.test(m), advice: 'the gateway no longer routes this model id on the free pool; pick another model.' },
  { when: m => /PAID_MODEL_AUTH_REQUIRED/i.test(m), advice: 'this model is not on the free pool: it needs a Kilo account, so this keyless lane does not serve it; pick a model from the free roster.' },
  { when: m => /INVALID_TOKEN|authentication_required/i.test(m), advice: 'the gateway refused the request\'s credentials — this lane is keyless, so this means the request carried a token it should not have; update the extension.' },
  { when: m => /signature rejected|signature mismatch/i.test(m), advice: 'the gateway rejected the request signature — the request body was modified in transit; if a local proxy plugin is installed, disable it for this lane.' },
  { when: m => /moderation|flagged|filtered/i.test(m), advice: 'the upstream blocked this request\'s content (moderation): the free model refused it, which is a terms problem, not a key or transport fault.' },
]

export function friendlyMessage(message: string): string | null {
  return FRIENDLY_RULES.find(rule => rule.when(message))?.advice ?? null
}

/**
 * The socket-level fact behind a transport failure, walked off the error's
 * `cause` chain (ported from src/http.js).
 *
 * Node's fetch collapses every DNS, TCP and TLS refusal into `TypeError: fetch
 * failed`; the reason a user could act on — the ENOTFOUND, the ECONNRESET, the
 * certificate alert — lives one or two `cause` links deeper. Walk at most three
 * links, deduplicate, and append so a bare "fetch failed" reads "fetch failed —
 * getaddrinfo ENOTFOUND opencode.ai". Returns '' when the chain names nothing.
 */
/** The one-line socket fact one cause link says about itself, or '' if none. */
function causeLine(node: unknown): string {
  const cause = node as { code?: unknown; message?: unknown }
  const code = typeof cause.code === 'string' && cause.code !== '' ? cause.code : ''
  const firstLine = typeof cause.message === 'string' ? cause.message.split('\n')[0] : undefined
  const line = firstLine !== undefined ? firstLine.trim() : ''
  if (line === '' && code === '') return ''
  if (line === '' || line.includes(code)) return line === '' ? code : line
  return `${line} (${code})`
}

export function transportCause(error: unknown): string | null {
  const parts: string[] = []
  let node: unknown = error
  for (let depth = 0; depth < TRANSPORT_CAUSE_MAX_DEPTH; depth += 1) {
    const current = node as { cause?: unknown } | null
    if (current === null || current.cause === undefined) break
    node = current.cause
    if (node === null || typeof node !== 'object') break
    const fact = causeLine(node)
    if (fact === '') continue
    if (!parts.includes(fact)) parts.push(fact)
  }
  return parts.length > 0 ? ` — ${parts.join('; ')}` : ''
}

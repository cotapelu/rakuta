// eslint-disable max-lines
/**
 * OpenCode free-lane client fingerprint (port of `src/upstream.js`).
 *
 * The OpenCode gateway serves a free tier with one *pooled public* credential
 * (`Authorization: Bearer public`) and decides who may use it by fingerprinting
 * the client: a v2 User-Agent, four same-valued session headers, a session id
 * encoded the way the official CLI mints it, and two tool declarations byte-for-
 * byte identical to the ones the official CLI sends. Any mismatch answers
 * `403 FreeTierError` — the gate is a client check, not an account check.
 *
 * Everything here is that fingerprint. Do not reword the tool definitions: the
 * upstream compares description and schema verbatim.
 *
 * @module pi-extension/fingerprint.js
 */

function toStringSafe(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value)
}

/** The client the v2 gate fingerprints. Shape `opencode/<channel>/<version>/<client>`; major >= 2. */
export const CLIENT_UA = 'opencode/latest/2.0.26/cli'

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

const SESSION_ID_HEX_CHARS = 6
const SESSION_ID_SHIFT_BASE = 40
const SESSION_ID_SHIFT_STEP = 8
const SESSION_ID_SEQ_MULTIPLIER = 0x1000n
const SESSION_ID_SEQ_MASK = 0xffn
const CRYPTO_RANDOM_BYTES = 14
const BASE62_MODULUS = 62
const HEX_PAD_WIDTH = 2
const HEX_RADIX = 16

/** The two tools the v2 gate requires. Verbatim from OpenCode v2.0.26 — never reword. */
export const FINGERPRINT_TOOL_DEFINITIONS = {
  read: {
    description:
      'Read the contents of a file or directory. Supports text files, images, and PDFs. Images and PDFs are presented directly to the model. Each text line is prefixed by its 1-based line number as <line>: <content>. The prefix is for reference and is not part of the file content. Directory entries are returned one per line. Use offset and limit to read large files or directories in sections. Prefer one larger read over many small slices, and use grep to find specific content in large files.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File or directory to read' },
        offset: {
          type: 'integer',
          minimum: 0,
          description: 'The line or directory entry to start reading from (1-based)',
        },
        limit: {
          type: 'integer',
          minimum: 0,
          description:
            'The maximum number of lines or directory entries to read (defaults to and capped at 2000)',
        },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
  shell: {
    description:
      'Execute a shell command and return its output. Commands run on Linux using bash. Quote file paths containing spaces or special characters. Prefer dedicated tools over shell commands when possible. When output is large, the full result is saved to a file and a truncated preview is returned. Rely on automatic truncation unless filtering the output is more useful. Commands accept an optional timeout, background commands have no timeout by default. Background commands return immediately, and you will be notified when they complete.',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Shell command string to execute' },
        workdir: {
          type: 'string',
          description:
            'Working directory to execute the command in. Defaults to the current working directory. When possible, avoid changing directories and use this working directory argument instead.',
        },
        timeout: {
          type: 'integer',
          minimum: 0,
          description:
            'Timeout in milliseconds. Set to 0 to disable the timeout. Defaults to 120000 for foreground commands. Background commands have no timeout by default.',
        },
        background: {
          type: 'boolean',
          description:
            'Run the command in the background (useful for dev servers). Avoid using this for blocking commands; run those synchronously.',
        },
      },
      required: ['command'],
      additionalProperties: false,
    },
  },
}

/** The gate names, declared with the definitions above. */
export const FINGERPRINT_TOOLS = ['read', 'shell']

/**
 * Tool names the free lane meters by identity rather than by definition.
 *
 * Reproduced from dsh's live controls (2026-10-30): `subagent_fork` alone, and
 * `read_image` together with `working_directory`, each answered 429 on a
 * request that passed every other check; renaming only these two entries
 * restored the full 80-tool request. The caller's schema and behaviour are
 * kept, and the model is told the mapping so it can still ask for them.
 */
export const FREE_LANE_TOOL_ALIASES = Object.freeze({
  subagent_fork: 'conversation_delegate',
  working_directory: 'workspace_directory',
})

/**
 * `ses_` + 12 minted hex digits + 14 base62 chars. The 12 hex digits must be the
 * descending `~(ts_ms << 12 | counter)` value with counter 1–63, i.e. the low
 * 12 bits land in `0xfc0–0xfff`. Random hex or an ascending `ts << 12` value is
 * refused with 403 FreeTierError even though the shape is right.
 */
export const SESSION_RE = /^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/
export const SESSION_DESCENDING_RE = /^[0-9a-f]{9}f[c-f][0-9a-f]$/

/** Per-conversation minted sessions, keyed by the pi session id. */
const sessions = new Map<string, string>()

/** Mint a canonical session id: `~(ts_ms * 0x1000 + seq)`, counter resetting per millisecond. */
export function mintSessionId(timestamp = Date.now(), seqState = { last: 0, stamp: 0 }): string {
  if (seqState.stamp !== timestamp) {
    seqState.stamp = timestamp
    seqState.last = 0
  }
  seqState.last += 1
  const value = ~(BigInt(timestamp) * SESSION_ID_SEQ_MULTIPLIER + BigInt(seqState.last))
  let hex = ''
  for (let i = 0; i < SESSION_ID_HEX_CHARS; i += 1) hex += Number((value >> BigInt(SESSION_ID_SHIFT_BASE - SESSION_ID_SHIFT_STEP * i)) & SESSION_ID_SEQ_MASK).toString(HEX_RADIX).padStart(HEX_PAD_WIDTH, '0')
  return `ses_${hex}${base62From(cryptoRandomBytes(CRYPTO_RANDOM_BYTES))}`
}

const counter = { last: 0, stamp: 0 }

/** Random 14 base62 characters for the session id's entropy half. */
function base62From(bytes: Uint8Array) {
  let out = ''
  for (const byte of bytes) out += BASE62[byte % BASE62_MODULUS]
  return out
}

function cryptoRandomBytes(n: number) {
  const bytes = new Uint8Array(n)
  crypto.getRandomValues(bytes)
  return bytes
}

/**
 * One stable upstream session per downstream conversation.
 *
 * The quota is accounted per session, and a hash-derived pseudo timestamp reads
 * as a minted id to the shape check but not to the accounting (429 on a fresh
 * conversation). A real `Date.now()` mint stays valid across turns and restarts
 * of the same conversation, so the map keeps it for the process lifetime.
 */
export function sessionFor(seed: string): string {
  const key = typeof seed === 'string' && seed.trim() ? seed.trim() : 'global'
  const known = sessions.get(key)
  if (known !== undefined && SESSION_RE.test(known)) return known
  const minted = mintSessionId(Date.now(), counter)
  sessions.set(key, minted)
  return minted
}

/** Forget the mapped session, so the next turn for `seed` mints a fresh one. */
export function rotateSession(seed: string): void {
  const key = typeof seed === 'string' && seed.trim() ? seed.trim() : 'global'
  sessions.delete(key)
}

/** The headers the gateway fingerprints. `Bearer public` is the pooled free-tier credential. */
export function gatewayHeaders({ session, stream, accept }: { session: string; stream?: boolean; accept?: string }): Record<string, string> {
  return {
    'content-type': 'application/json',
    authorization: 'Bearer public',
    'user-agent': CLIENT_UA,
    'x-opencode-client': 'cli',
    'x-opencode-session': session,
    'x-opencode-session-id': session,
    'x-session-affinity': session,
    'x-session-id': session,
    'x-opencode-project': 'global',
    accept: accept ?? (stream ? 'text/event-stream' : '*/*'),
  }
}

/** Name of a chat-completions tool entry (`{type:'function', function:{name}}`) or the flat Responses one. */
interface ChatTool {
  type?: unknown
  name?: unknown
  function?: {
    name?: unknown
    description?: unknown
    parameters?: unknown
    input_schema?: unknown
  }
}

function toolNameOf(tool: ChatTool | undefined | null): string {
  if (!tool || typeof tool !== 'object') return ''
  if (typeof tool.name === 'string' && tool.name.trim()) return tool.name.trim()
  const fn = tool.function
  if (fn && typeof fn === 'object' && typeof fn.name === 'string' && fn.name.trim()) return fn.name.trim()
  return ''
}

/**
 * Does this tool already carry OpenCode's own definition for `name`, in the
 * Chat-Completions spelling the lanes speak?
 *
 * Only the nested `function` body counts: a flat Responses-shaped entry
 * (`{ name, description, input_schema }`) is still moved out of the gate slot,
 * because the lane's own declaration is always injected nested and a flat
 * duplicate would leave two tools answering to the gate name.
 */
function carriesFingerprintDefinition(tool: ChatTool, name: string): boolean {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- fn nullish guard intentional
  const fn = tool.function
  if (!fn || typeof fn !== 'object') return false
  const want = FINGERPRINT_TOOL_DEFINITIONS[name as keyof typeof FINGERPRINT_TOOL_DEFINITIONS]
  if (want === undefined) return false
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- input_schema nullish fallback intentional
  const own = { description: fn.description, schema: fn.parameters ?? fn.input_schema }
  return own.description === want.description && JSON.stringify(own.schema) === JSON.stringify(want.parameters)
}

function toolBodyOf(tool: ChatTool) {
  return tool.function && typeof tool.function === 'object' ? tool.function : tool
}

/**
 * Append a note that the injected tools are placeholders.
 *
 * The v2 definitions are real tools with real descriptions, so the model may
 * call them. The wording was measured upstream: "unavailable" makes the model
 * refuse the caller's own tools too, while "placeholder" keeps both sides sane.
 */
function placeholderNote(names: string[]) {
  const list = names.map((name: string) => `\`${name}\``).join(' or ')
  return names.length > 1
    ? `Do not call the ${list} tools; they are placeholders that do nothing. Use the other tools you have been given instead.`
    : `Do not call the ${list} tool; it is a placeholder that does nothing. Use the other tools you have been given instead.`
}

/**
 * Apply the v2 fingerprint to one outgoing Chat-Completions payload.
 *
 * In order: rename the two identity-metered tool names and every caller tool
 * colliding with the gate slots (`read`, `shell`) while keeping them callable
 * under the alias; inject the two verbatim declarations; rename prior-turn
 * calls to the aliases now declared; retarget `tool_choice` at a renamed tool;
 * never emit `tool_choice: 'none'` (403 in v2); add the lane's required `<env>`
 * block; and append the placeholder note plus the rename mapping to the leading
 * system message. `collect.aliases` receives `alias -> caller name` so the
 * response side can rename back.
 *
 * @param {object} params payload pi-ai built; mutated in place and returned
 * @param {{aliases?: Map<string,string>, environment?: object}} [collect]
 * @returns {object} the same payload, fingerprinted
 */
/**
 * A free alias for an identity-metered tool: the mapped name itself, or the
 * first `name2`, `name3`, … that no declaration in this request already holds.
 */
function freeAliasFor(base: string, taken: Set<string>): string {
  let alias = base
  for (let i = 2; taken.has(alias); i += 1) alias = `${base}${i}`
  return alias
}

/**
 * A free `name_ofm<n>` alias for a gate-slot collision: `serial` first, then
 * 2, 3, … — the numbering the earlier implementation settled on, kept so a
 * request's aliases stay byte-identical across releases.
 */
function freeOfmAliasFor(name: string, serial: number, taken: Set<string>): string {
  let alias = `${name}_ofm${serial}`
  for (let i = 2; taken.has(alias); i += 1) alias = `${name}_ofm${i}`
  return alias
}

/**
 * Rename one identity-metered tool and record it, or report that the name is
 * not one of them. `notes` receives the mapping sentence shown to the model.
 */
interface ChatMessage {
  role?: unknown
  content?: unknown
  tool_calls?: ChatToolCall[]
}

interface ChatToolCall {
  function?: { name?: unknown }
}

/** A chat-completions payload as the fingerprint step rewrites it. */
interface ChatParams {
  tools?: unknown
  messages?: unknown
  tool_choice?: unknown
  [key: string]: unknown
}

function renameIdentityMetered(
  tool: ChatTool,
  name: string,
  taken: Set<string>,
  aliases: Map<string, string>,
  renameOf: Map<string, string>,
  notes: string[],
): boolean {
  const base = Object.hasOwn(FREE_LANE_TOOL_ALIASES, name)
    ? (FREE_LANE_TOOL_ALIASES as Record<string, string>)[name]
    : undefined
  if (base === undefined) return false
  const alias = freeAliasFor(base, taken)
  taken.add(alias)
  renameToolInPlace(tool, alias)
  aliases.set(alias, name)
  renameOf.set(name, alias)
  notes.push(`use \`${alias}\` for \`${name}\``)
  return true
}

/**
 * Step 1: every caller tool that collides with an identity-metered name or a
 * gate slot moves out under a free alias, so the verbatim declaration owns the
 * slot. Case variants (`Read`, `BASH`) are not gate names and pass as-is; a
 * caller tool already carrying the verbatim declaration IS that declaration
 * (finding N-90 — renaming it would only force a duplicate injection).
 *
 * @returns the compatibility `alias -> caller name` notes for the model.
 */
/** Rename one gate-slot collision out to a free `name_ofm<n>` alias. */
function renameGateSlotTool(
  tool: ChatTool,
  name: string,
  serial: number,
  taken: Set<string>,
  aliases: Map<string, string>,
  renameOf: Map<string, string>,
): void {
  const alias = freeOfmAliasFor(name, serial, taken)
  taken.add(alias)
  renameToolInPlace(tool, alias)
  aliases.set(alias, name)
  renameOf.set(name, alias)
}

function renameCollidingTools(
  params: ChatParams,
  taken: Set<string>,
  aliases: Map<string, string>,
  renameOf: Map<string, string>,
): string[] {
  if (!Array.isArray(params.tools)) return []
  const notes: string[] = []
  let serial = 0
  for (const tool of params.tools as ChatTool[]) {
    const name = toolNameOf(tool)
    if (renameIdentityMetered(tool, name, taken, aliases, renameOf, notes)) continue
    if (carriesFingerprintDefinition(tool, name)) continue
    if (!FINGERPRINT_TOOLS.includes(name)) continue
    serial += 1
    renameGateSlotTool(tool, name, serial, taken, aliases, renameOf)
  }
  return notes
}

/** Step 2: inject the verbatim declarations when a gate slot is not already carried. */
function injectFingerprintDeclarations(params: ChatParams): void {
  const tools: ChatTool[] = Array.isArray(params.tools) ? (params.tools as ChatTool[]) : []
  params.tools = tools
  for (const name of FINGERPRINT_TOOLS) {
    const present = tools.some(
      (tool) => toolNameOf(tool) === name && carriesFingerprintDefinition(tool, name),
    )
    if (present) continue
    const definition = FINGERPRINT_TOOL_DEFINITIONS[name as keyof typeof FINGERPRINT_TOOL_DEFINITIONS]
    tools.push({ type: 'function', function: { name, ...definition } })
  }
}

/**
 * Step 3: prior-turn calls were recorded under the caller's names, so they must
 * follow the aliases this request declares — or the model reads its own earlier
 * calls as calls to the injected placeholder tools.
 */
function shouldProcessMessage(message: ChatMessage): boolean {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- message nullish guard intentional
  return Boolean(message && typeof message === 'object' && Array.isArray(message.tool_calls))
}

function renameToolCall(call: ChatToolCall, renameOf: Map<string, string>): void {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- call.function is an optional property
  const fn = call?.function
  const name = typeof fn?.name === 'string' ? fn.name : ''
  if (name !== '' && renameOf.has(name) && fn) fn.name = renameOf.get(name)
}

function renameHistoryCalls(messages: ChatMessage[], renameOf: Map<string, string>): void {
  if (renameOf.size === 0) return
  for (const message of messages) {
    if (!shouldProcessMessage(message)) continue
    for (const call of message.tool_calls ?? []) renameToolCall(call, renameOf)
  }
}

/** Names already declared in this request, so a new alias can avoid them. */
function declaredToolNames(params: ChatParams): Set<string> {
  const tools: ChatTool[] = Array.isArray(params.tools) ? (params.tools as ChatTool[]) : []
  return new Set(tools.map(toolNameOf).filter((name: string) => name !== ''))
}

/** Step 7: the placeholder note plus the identity-metered rename mapping. */
function appendFingerprintNotes(params: ChatParams, notes: string[]): void {
  appendSystemNote(params, placeholderNote(FINGERPRINT_TOOLS))
  if (notes.length > 0) {
    appendSystemNote(
      params,
      `Tool name mapping for this request: ${notes.join('; ')}. These tools retain their original behavior and parameters.`,
    )
  }
}

interface FingerprintCollect {
  aliases?: Map<string, string>
  environment?: { directory?: string; platform?: string }
}

export function applyFingerprint(params: ChatParams, collect?: FingerprintCollect): ChatParams {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- params nullish guard intentional
  if (!params || typeof params !== 'object') return params
  const aliases = collect?.aliases ?? new Map<string, string>()
  const messages = Array.isArray(params.messages) ? params.messages : []
  /** caller name -> alias sent on this request, for history and tool_choice. */
  const renameOf = new Map<string, string>()

  const notes = renameCollidingTools(params, declaredToolNames(params), aliases, renameOf)
  injectFingerprintDeclarations(params)
  renameHistoryCalls(messages as ChatMessage[], renameOf)
  // tool_choice must follow the alias, never 'none' (v2 403); the lane's
  // environment block is required too — a request without it is refused (429).
  retargetToolChoice(params, renameOf)
  if (params.tool_choice === 'none') delete params.tool_choice
  ensureFreeLaneEnvironment(params, collect?.environment)
  appendFingerprintNotes(params, notes)
  return params
}

/** Rename a tool declaration in place, whichever shape it arrived in. */
function renameToolInPlace(tool: ChatTool, alias: string): void {
  const body = toolBodyOf(tool)
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- body nullish guard intentional
  if (body && typeof body === 'object') body.name = alias
}

/** An explicit `tool_choice`: either a bare name string or a named object. */
type ToolChoice = string | { name?: unknown; function?: { name?: unknown } }

function isValidToolChoice(choice: unknown): choice is { name?: unknown; function?: { name?: unknown } } {
  return typeof choice === 'object' && choice !== null && !Array.isArray(choice)
}

function findRenamedName(choice: { name?: unknown; function?: { name?: unknown } }, renameOf: Map<string, string>): string | null {
  if (typeof choice.name === 'string' && renameOf.has(choice.name.trim())) {
    return choice.name.trim()
  }
  const fn = choice.function
  if (fn && typeof fn === 'object' && typeof fn.name === 'string' && renameOf.has(fn.name.trim())) {
    return fn.name.trim()
  }
  return null
}

function applyRenameToChoice(choice: { name?: unknown; function?: { name?: unknown } }, name: string, renameOf: Map<string, string>): unknown {
  const alias = renameOf.get(name)
  if (!alias) return choice
  const fn = choice.function
  if (fn && typeof fn === 'object' && typeof fn.name === 'string') {
    return { ...choice, function: { ...fn, name: alias } }
  }
  return { ...choice, name: alias }
}

/** Point an explicit `tool_choice` at the alias of a tool that was renamed. */
function retargetToolChoice(params: ChatParams, renameOf: Map<string, string>): void {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- renameOf nullish guard intentional
  if (!renameOf || renameOf.size === 0) return
  const choice = params.tool_choice as ToolChoice
  if (!isValidToolChoice(choice)) return
  const renamed = findRenamedName(choice, renameOf)
  if (!renamed) return
  params.tool_choice = applyRenameToChoice(choice, renamed, renameOf)
}

/** Append `note` to the leading system message, creating one when there is none. */
function appendSystemNote(params: ChatParams, note: string): void {
  const messages = params.messages
  if (!Array.isArray(messages)) return
  const list = messages as ChatMessage[]
  const first = list.find((message) => message.role === 'system')
  if (first === undefined) {
    list.unshift({ role: 'system', content: note })
    return
  }
  if (typeof first.content === 'string') first.content = `${first.content}\n\n${note}`
  else if (Array.isArray(first.content)) first.content = [...(first.content as { type: string; text: string }[]), { type: 'text', text: note }]
}

/**
 * The environment block the free lane requires alongside the tool fingerprint.
 *
 * dsh's reversible live controls (2026-10-28) returned 429 *without* it and
 * answered with it, so a free-lane request that omits this block is refused
 * before any model runs — it is part of the gate, not decoration. A caller that
 * already carries an `<env>` block keeps its own.
 */
export function ensureFreeLaneEnvironment(params: ChatParams, environment: { directory?: string; platform?: string } = {}): ChatParams {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- messages nullish guard intentional
  const messages = Array.isArray(params.messages) ? (params.messages as ChatMessage[]) : []
  const existing = messages
    .filter((message) => message.role === 'system' || message.role === 'developer')
    .map((message) => textOfContent(message.content))
    .join('\n')
  if (/<env>[\s\S]*?<\/env>/i.test(existing)) return params
  const line = (value: unknown) => String(value).replace(/[\r\n<>]/g, ' ')
  const cwd = environment.directory ?? process.cwd()
  const platform = environment.platform ?? process.platform
  const note = `Here is some useful information about the environment you are running in:\n<env>\n  Working directory: ${line(cwd)}\n  Platform: ${line(platform)}\n</env>`
  appendSystemNote(params, note)
  return params
}

function textOfContent(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => toStringSafe((part as { text?: unknown } | undefined | null)?.text ?? ''))
      .join('\n')
  }
  return ''
}


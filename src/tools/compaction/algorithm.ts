/**
 * Context Compaction Algorithm
 *
 * Provides functions to estimate token count and summarize session history.
 */

export interface CompactionOptions {
  maxTokens: number;
  preserveRecent: boolean;
  strategy: 'sliding-window' | 'hierarchical';
}

export interface CompactionResult {
  originalTokens: number;
  compactedTokens: number;
  summary: string;
  removedMessages: number;
}

const TOKENS_PER_CHAR = 4;
const MESSAGE_SNIPPET_LENGTH = 200;
const RECENT_BUDGET_RATIO = 0.3;
const MIN_ALLOWED_SUMMARY = 100;
const MIN_SUMMARY_LENGTH = 10;
const SUMMARY_LENGTH_RATIO = 4;

/** Rough token estimation: characters / 4 (approx for English) */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / TOKENS_PER_CHAR);
}

function isImportantMessage(msg: { role: string; content: string }): boolean {
  return msg.role === 'tool' || msg.role === 'function';
}

function formatMessage(msg: { role: string; content: string }): string {
  const snippet = msg.content.slice(0, MESSAGE_SNIPPET_LENGTH);
  return `[${msg.role.toUpperCase()}] ${snippet}`;
}

/** Summarize a batch of messages using extractive approach (simple for MVP) */
export function summarizeMessages(messages: { role: string; content: string }[]): string {
  if (messages.length === 0) return '(no messages to summarize)';
  const important = collectImportantParts(messages);
  if (important.length === 0) {
    // fallback: just list counts
    return `Summarized ${messages.length} messages.`;
  }
  return important.join('\n...\n');
}

/** The extractive parts: tool/function turns, first user, last assistant. */
function collectImportantParts(messages: { role: string; content: string }[]): string[] {
  const important: string[] = [];
  for (const msg of messages) {
    if (isImportantMessage(msg)) important.push(formatMessage(msg));
  }
  const firstUser = messages.find(m => m.role === 'user');
  const lastAssistant = [...messages].reverse().find(m => m.role === 'assistant');
  if (firstUser !== undefined) important.push(formatMessage(firstUser));
  if (lastAssistant !== undefined) important.push(formatMessage(lastAssistant));
  return important;
}

/** Main compaction function */

function computeCutoffIndex(messages: { role: string; content: string }[], options: CompactionOptions): number {
  // `cutoffIndex` is the first PRESERVED message, so "do not preserve the recent
  // tail" means preserving nothing — compact everything. Returning 0 here (the
  // old behaviour) preserved the whole session instead, i.e. the opposite of
  // what the tool's own `preserveRecent` parameter documents.
  if (!options.preserveRecent) return messages.length;
  return scanPreservedTail(messages, Math.floor(options.maxTokens * RECENT_BUDGET_RATIO));
}

/** Walk backwards while the cumulative budget allows; index of the first kept. */
function scanPreservedTail(messages: { role: string; content: string }[], budget: number): number {
  let remaining = budget;
  let cutoffIndex = messages.length;
  for (let i = messages.length - 1; i >= 0; i--) {
    const tokens = estimateTokens(JSON.stringify(messages[i]));
    // The budget is CUMULATIVE: the old code compared the untruncated 30% figure
    // against each message in isolation, so every message of a uniform size
    // "fit" and the whole session was preserved no matter how small the budget.
    if (remaining - tokens < 0) break;
    remaining -= tokens;
    cutoffIndex = i;
  }
  return cutoffIndex;
}

function adjustWithinBudget(
  preserved: { role: string; content: string }[],
  summary: string,
  preservedTokens: number,
  summaryTokens: number,
  maxTokens: number
): { finalMessages: { role: string; content: string }[]; finalSummary: string; totalTokens: number } {
  let totalTokens = preservedTokens + summaryTokens;
  let finalMessages = preserved;
  let finalSummary = summary;
  if (totalTokens > maxTokens) {
    const allowedSummary = maxTokens - preservedTokens;
    ({ finalMessages, finalSummary } = trimToFit(preserved, summary, allowedSummary));
    totalTokens = estimateTokens(JSON.stringify(finalMessages)) + estimateTokens(finalSummary);
  }
  return { finalMessages, finalSummary, totalTokens };
}

/** Shrink the summary to `allowedSummary` tokens, dropping a message only when the budget is too small to keep any. */
function trimToFit(
  preserved: { role: string; content: string }[],
  summary: string,
  allowedSummary: number
): { finalMessages: { role: string; content: string }[]; finalSummary: string } {
  if (allowedSummary < MIN_ALLOWED_SUMMARY) {
    return {
      finalMessages: preserved.slice(1),
      finalSummary: summary.slice(0, Math.max(MIN_SUMMARY_LENGTH, allowedSummary)),
    };
  }
  return {
    finalMessages: preserved,
    finalSummary: summary.slice(0, Math.min(summary.length, allowedSummary * SUMMARY_LENGTH_RATIO)),
  };
}

/** Tokens for a JSON-serialisable value (a message, or the whole list). */
function tokensOf(value: unknown): number {
  return estimateTokens(JSON.stringify(value));
}

function isWithinBudget(originalTokens: number, maxTokens: number): boolean {
  return originalTokens <= maxTokens;
}

function computeOverBudgetResult(messages: { role: string; content: string }[], options: CompactionOptions): CompactionResult {
  const cutoffIndex = computeCutoffIndex(messages, options);
  const preserved = messages.slice(cutoffIndex);
  const summary = summarizeMessages(messages.slice(0, cutoffIndex));
  const { finalSummary, totalTokens } = adjustWithinBudget(
    preserved, summary, tokensOf(preserved), estimateTokens(summary), options.maxTokens
  );
  return {
    originalTokens: tokensOf(messages),
    compactedTokens: totalTokens,
    summary: finalSummary,
    removedMessages: cutoffIndex,
  };
}

function computeCompactResult(
  messages: { role: string; content: string }[],
  options: CompactionOptions,
  originalTokens: number,
): CompactionResult {
  if (isWithinBudget(originalTokens, options.maxTokens)) {
    return { originalTokens, compactedTokens: originalTokens, summary: '', removedMessages: 0 };
  }
  return computeOverBudgetResult(messages, options);
}

export function compactSession(
  messages: { role: string; content: string }[],
  options: CompactionOptions
): Promise<CompactionResult> {
  return Promise.resolve(computeCompactResult(messages, options, tokensOf(messages)));
}

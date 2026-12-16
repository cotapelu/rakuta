import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { compactSession } from './algorithm.js';

/** The rejected-call result for a missing/empty messages array. */
function missingMessagesResult(toolCallId: string): {
  content: { type: 'text'; text: string }[];
  details: { toolCallId: string; status: string; error: string };
  isError: boolean;
} {
  return {
    content: [{ type: 'text' as const, text: 'Error: messages array is required (list of {role, content} objects)' }],
    details: { toolCallId, status: 'error', error: 'Missing messages' },
    isError: true,
  };
}

const DEFAULT_MAX_TOKENS = 4000;

/** The success line: either what was compacted, or why nothing was. */
function buildCompactOutput(result: any, budget: number): string {
  if (result.summary) {
    return `Compacted ${result.removedMessages} older messages into summary.\nOriginal tokens: ~${result.originalTokens}, after: ~${result.compactedTokens}.\n\nSummary:\n${result.summary}`;
  }
  // The budget is what the history was compared against; when nothing
  // was removed `compactedTokens` merely echoes `originalTokens`.
  return `No compaction needed (${result.originalTokens} tokens <= ${budget}).`;
}

/**
 * Context Compaction Tool
 *
 * Compacts session history to fit within token budget by summarizing older messages.
 * Useful for managing LLM context window limits.
 */
// Underscore name: OpenAI-compatible providers (e.g. NVIDIA NIM) reject
// dots in function names with 400 "Validation: Function ... invalid name".
// Name also avoids the SDK's built-in "session_compact" compaction event.
export const compactContextTool: ToolDefinition = {
  name: 'compact_session',
  label: 'Context Compaction',
  description: 'Summarize session history to reduce token count while preserving key information',
  parameters: {
    type: 'object',
    properties: {
      maxTokens: { type: 'number', description: 'Target token budget (approx)', default: 4000 },
      preserveRecent: { type: 'boolean', description: 'Keep most recent messages untouched', default: true },
      strategy: {
        type: 'string',
        enum: ['sliding-window', 'hierarchical'],
        default: 'hierarchical',
        description: 'Compaction strategy',
      },
    },
  },
  async execute(toolCallId: string, params: { messages?: { role: string; content: string }[]; maxTokens?: number; preserveRecent?: boolean; strategy?: 'sliding-window' | 'hierarchical' }, _signal?: AbortSignal, _onUpdate?: any, _ctx?: any) {
    try {
      const messages = params.messages;
      if (!messages || !Array.isArray(messages) || messages.length === 0) {
        return missingMessagesResult(toolCallId);
      }
      const result = await compactSession(messages, {
        maxTokens: params.maxTokens ?? DEFAULT_MAX_TOKENS,
        preserveRecent: params.preserveRecent ?? true,
        strategy: params.strategy ?? 'hierarchical',
      });
      return {
        content: [{ type: 'text', text: buildCompactOutput(result, params.maxTokens ?? DEFAULT_MAX_TOKENS) }],
        details: { toolCallId, status: 'success', ...result },
      };
    } catch (error: any) {
      return {
        content: [{ type: 'text', text: `Error: ${error.message}` }],
        details: { toolCallId, status: 'error', error: error.message },
        isError: true,
      };
    }
  },
};

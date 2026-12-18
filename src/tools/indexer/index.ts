import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { scanCodebase } from './ast-scanner.js';

// Tool name must follow the OpenAI-compatible function-name rule
// (a-z, A-Z, 0-9, underscores, dashes). Dotted names such as
// 'codebase.index' are rejected by providers like NVIDIA NIM with
// 400 "Validation: Function ... has an invalid name".
export const codebaseIndexTool: ToolDefinition = {
  name: 'codebase_index',
  label: 'Codebase Indexer',
  description: 'Search codebase for symbols (functions, classes, interfaces) using AST',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Search query (keyword, case-insensitive)' },
      kind: { type: 'string', enum: ['function', 'class', 'interface', 'method', 'constructor', 'type', 'all'], default: 'all' },
      limit: { type: 'number', description: 'Maximum results to return', default: 50 }
    },
    required: ['query']
  },
  execute: async function (toolCallId: string, params: any, _signal?: AbortSignal, _onUpdate?: any, ctx?: any) {
    const cwd = ctx?.cwd ?? process.cwd();
    try {
      const { matches } = await scanCodebase(cwd, buildIndexerOptions(params));
      return buildIndexerSuccessResult(toolCallId, matches);
    } catch (error) {
      return buildIndexerErrorResult(toolCallId, error);
    }
  },
};

function buildIndexerOptions(params: any): { query: string; kind?: string; limit?: number } {
  return { query: params.query, kind: params.kind, limit: params.limit };
}

function formatMatches(matches: Array<{ file: string; line: number; column: number; kind: string; name: string }>): string {
  return matches.length
    ? matches.map(m => `${m.file}:${m.line}:${m.column}: ${m.kind} ${m.name}`).join('\n')
    : 'No symbols found';
}

function buildIndexerSuccessResult(toolCallId: string, matches: any[]) {
  return {
    content: [{ type: 'text' as const, text: formatMatches(matches) }],
    details: { toolCallId, status: 'success', count: matches.length }
  };
}

function buildIndexerErrorResult(toolCallId: string, error: unknown) {
  return {
    content: [{ type: 'text' as const, text: `Error: ${error instanceof Error ? error.message : String(error)}` }],
    details: { toolCallId, status: 'error', error: error instanceof Error ? error.message : String(error) }
  };
}

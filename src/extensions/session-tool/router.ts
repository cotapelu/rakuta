import type { ToolDefinition, AgentToolResult, AgentToolUpdateCallback, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { MultiSessionManager } from './manager.js';
import { operationCreate, operationSwitch, operationList, operationInfo, operationRename, operationTag, operationDelete, operationExport, operationTree, operationHistory, operationStatus, operationDiagnostics, operationCleanup, operationPrepareChild, operationChildRead, operationChildWrite, operationParentRead, operationCompleteChild, } from './operations/index.js';
import { formatListOutput } from './utils.js';
import { SESSION_TOOL_DESCRIPTION, SESSION_TOOL_PROMPT_SNIPPET, SESSION_TOOL_PROMPT_GUIDELINES, SESSION_TOOL_PARAMETERS, } from './definition.js';

export interface SessionToolContext {
  initialize: () => MultiSessionManager;
}

function toResult<T>(value: { content: { type: string; text: string }[]; details: T }): AgentToolResult<unknown> {
  return { content: value.content.map((c) => ({ type: 'text' as const, text: c.text })), details: value.details };
}

type OpHandler = (mgr: MultiSessionManager, p: any) => any;

type OpDef = { handler: OpHandler; sync?: boolean; guard?: (p: any) => void };

type OpMap = Record<string, OpDef>;

function buildOps(_mgr: MultiSessionManager): OpMap {
  return {
    create: { handler: (m, p) => operationCreate(m, p) },
    switch: { handler: (m, p) => operationSwitch(m, p) },
    list: { sync: true, handler: (m, p) => {
      const { sessions } = operationList(m, p);
      return {
        content: [{ type: 'text', text: formatListOutput(sessions, m) }],
        details: {
          operation: 'list',
          count: sessions.length,
          sessions: sessions.map((s) => ({ id: s.id, name: s.name, isActive: s.isActive, tags: s.tags, filePath: s.filePath })),
        },
      };
    } },
    info: { sync: true, handler: (m, p) => operationInfo(m, p) },
    rename: { sync: true, handler: (m, p) => operationRename(m, p) },
    tag: { sync: true, handler: (m, p) => operationTag(m, p) },
    delete: { handler: (m, p) => operationDelete(m, p) },
    export: { sync: true, handler: (m, p) => operationExport(m, p) },
    tree: { sync: true, handler: (mgr: MultiSessionManager, _p: any) => operationTree(mgr) },
    history: { sync: true, handler: (_m, _p) => operationHistory(_m, {}) },
    status: { sync: true, handler: (_m, _p) => operationStatus(_m) },
    diagnostics: { sync: true, handler: (_m, _p) => operationDiagnostics(_m) },
    cleanup: { handler: async (m, p) => operationCleanup(m, p) },
    prepare_child: {
      guard: (p) => { if (!p.contract?.mission) throw new Error('contract.mission is required for prepare_child'); },
      handler: async (m, p) => operationPrepareChild(m, {
        name: p.name,
        tags: p.tags,
        contract: {
          mission: p.contract.mission,
          allowedFiles: p.contract.allowedFiles,
          outputPath: p.contract.outputPath,
          doneCriteria: p.contract.doneCriteria,
        },
      }),
    },
    child_read: { handler: (m, p) => operationChildRead(m, { sessionId: p.sessionId }) },
    child_write: {
      guard: (p) => { if (!p.content) throw new Error('content is required for child_write'); },
      handler: async (m, p) => operationChildWrite(m, { sessionId: p.sessionId, content: p.content, checkpoint: p.checkpoint }),
    },
    parent_read: {
      guard: (p) => { if (!p.sessionId) throw new Error('sessionId is required for parent_read'); },
      handler: async (m, p) => operationParentRead(m, { sessionId: p.sessionId }),
    },
    complete_child: { handler: (m, p) => operationCompleteChild(m, { sessionId: p.sessionId }) },
  };
}

async function runOp(opDef: OpDef, mgr: MultiSessionManager, p: any): Promise<any> {
  if (opDef.guard) opDef.guard(p);
  return opDef.handler(mgr, p);
}

export function createSessionToolRouter(context: SessionToolContext): ToolDefinition {
  return {
    name: 'session',
    label: 'Session Management',
    description: SESSION_TOOL_DESCRIPTION,
    promptSnippet: SESSION_TOOL_PROMPT_SNIPPET,
    promptGuidelines: SESSION_TOOL_PROMPT_GUIDELINES,
    parameters: SESSION_TOOL_PARAMETERS,
    async execute(toolCallId: string, params: unknown, _signal?: AbortSignal, _onUpdate?: AgentToolUpdateCallback<unknown>, _ctx?: ExtensionContext): Promise<AgentToolResult<unknown>> {
      const p = params as any;
      const mgr = context.initialize();
      const ops = buildOps(mgr);
      try {
        const opDef = ops[p.operation];
        if (!opDef) throw new Error(`Unknown operation: ${p.operation}`);
        const result = await runOp(opDef, mgr, p);
        return toResult(result);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: 'text', text: `Error: ${message}` }], details: { operation: p.operation, error: message }, isError: true };
      }
    },
  };
}

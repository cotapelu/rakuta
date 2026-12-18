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

function buildBasicOps(): OpMap {
  return {
    create: { handler: (m, p) => operationCreate(m, p) },
    switch: { handler: (m, p) => operationSwitch(m, p) },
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
    child_read: { handler: (m, p) => operationChildRead(m, { sessionId: p.sessionId }) },
    complete_child: { handler: (m, p) => operationCompleteChild(m, { sessionId: p.sessionId }) },
  };
}

function buildListOp(mgr: MultiSessionManager): OpDef {
  return {
    sync: true,
    handler: (_m, _p) => {
      const { sessions } = operationList(mgr, {});
      return {
        content: [{ type: 'text', text: formatListOutput(sessions, mgr) }],
        details: {
          operation: 'list',
          count: sessions.length,
          sessions: sessions.map((s) => ({ id: s.id, name: s.name, isActive: s.isActive, tags: s.tags, filePath: s.filePath })),
        },
      };
    },
  };
}

function buildPrepareChildOp(): OpDef {
  return {
    guard: (p) => { if (!p.contract?.mission) throw new Error('contract.mission is required for prepare_child'); },
    handler: async (_m, p) => operationPrepareChild(_m, {
      name: p.name,
      tags: p.tags,
      contract: {
        mission: p.contract.mission,
        allowedFiles: p.contract.allowedFiles,
        outputPath: p.contract.outputPath,
        doneCriteria: p.contract.doneCriteria,
      },
    }),
  };
}

function buildChildWriteOp(): OpDef {
  return {
    guard: (p) => { if (!p.content) throw new Error('content is required for child_write'); },
    handler: async (m, p) => operationChildWrite(m, { sessionId: p.sessionId, content: p.content, checkpoint: p.checkpoint }),
  };
}

function buildParentReadOp(): OpDef {
  return {
    guard: (p) => { if (!p.sessionId) throw new Error('sessionId is required for parent_read'); },
    handler: async (m, p) => operationParentRead(m, { sessionId: p.sessionId }),
  };
}

function buildGuardOps(_mgr: MultiSessionManager): OpMap {
  return {
    prepare_child: buildPrepareChildOp(),
    child_write: buildChildWriteOp(),
    parent_read: buildParentReadOp(),
  };
}

function buildOps(_mgr: MultiSessionManager): OpMap {
  return {
    ...buildBasicOps(),
    list: buildListOp(_mgr),
    ...buildGuardOps(_mgr),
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
    execute: createSessionExecute(context),
  };
}

function createSessionExecute(context: SessionToolContext) {
  return async function execute(
    toolCallId: string,
    params: unknown,
    _signal?: AbortSignal,
    _onUpdate?: AgentToolUpdateCallback<unknown>,
    _ctx?: ExtensionContext,
  ): Promise<AgentToolResult<unknown>> {
    const p = params as any;
    const mgr = context.initialize();
    const ops = buildOps(mgr);
    try {
      const result = await executeOperation(ops, p, mgr);
      return toResult(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { content: [{ type: 'text', text: `Error: ${message}` }], details: { operation: p.operation, error: message }, isError: true };
    }
  };
}

async function executeOperation(ops: OpMap, p: any, mgr: MultiSessionManager): Promise<any> {
  const opDef = ops[p.operation];
  if (!opDef) throw new Error(`Unknown operation: ${p.operation}`);
  return runOp(opDef, mgr, p);
}

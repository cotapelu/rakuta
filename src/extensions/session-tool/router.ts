import type { ToolDefinition, AgentToolResult, AgentToolUpdateCallback, ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { MultiSessionManager } from './manager.js';
import { operationCreate, operationSwitch, operationList, operationInfo, operationRename, operationTag, operationDelete, operationExport, operationTree, operationHistory, operationStatus, operationDiagnostics, operationCleanup, operationPrepareChild, operationChildRead, operationChildWrite, operationParentRead, operationCompleteChild, } from './operations/index.js';
import { formatListOutput } from './utils.js';
import { SESSION_TOOL_DESCRIPTION, SESSION_TOOL_PROMPT_SNIPPET, SESSION_TOOL_PROMPT_GUIDELINES, SESSION_TOOL_PARAMETERS, } from './definition.js';

export interface SessionToolContext {
  initialize: () => MultiSessionManager;
}

type SessionResult = { content: { type: string; text: string }[]; details: unknown };

function toResult(value: SessionResult): AgentToolResult<unknown> {
  return { content: value.content.map((c) => ({ type: 'text' as const, text: c.text })), details: value.details };
}

type SessionParams = Record<string, unknown>;

type OpHandler = (mgr: MultiSessionManager, p: SessionParams) => unknown;

type OpDef = { handler: OpHandler; sync?: boolean; guard?: (p: SessionParams) => void };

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
    tree: { sync: true, handler: (mgr: MultiSessionManager, _p: SessionParams) => operationTree(mgr) },
    history: { sync: true, handler: (_m, _p: SessionParams) => operationHistory(_m, {}) },
    status: { sync: true, handler: (_m, _p: SessionParams) => operationStatus(_m) },
    diagnostics: { sync: true, handler: (_m, _p: SessionParams) => operationDiagnostics(_m) },
    cleanup: { handler: (m, p) => operationCleanup(m, p) },
    child_read: { handler: (m, p) => { const sid = p['sessionId']; return operationChildRead(m, typeof sid === 'string' ? { sessionId: sid } : {}); } },
    complete_child: { handler: (m, p) => { const sid = p['sessionId']; return operationCompleteChild(m, typeof sid === 'string' ? { sessionId: sid } : {}); } },
  };
}

function buildListOp(mgr: MultiSessionManager): OpDef {
  return {
    sync: true,
    handler: (_m, _p: SessionParams) => {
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
    guard: buildPrepareChildGuard,
    handler: async (_m, p) => await buildPrepareChildHandler(_m, p),
  };
}

function buildPrepareChildGuard(p: SessionParams): void {
  const contract = p['contract'];
  if (contract === null || typeof contract !== 'object') throw new Error('contract.mission is required for prepare_child');
  if (typeof (contract as Record<string, unknown>)['mission'] !== 'string') throw new Error('contract.mission is required for prepare_child');
}

async function buildPrepareChildHandler(_m: MultiSessionManager, p: SessionParams): Promise<unknown> {
  const contract = p['contract'] as Record<string, unknown> | undefined;
  const contractParams: { mission: string; allowedFiles?: string[]; outputPath?: string; doneCriteria?: string[] } = {
    mission: (contract?.[ 'mission'] ?? '') as string,
  };
  if (contract?.[ 'allowedFiles'] !== undefined) {
    contractParams.allowedFiles = contract['allowedFiles'] as string[];
  }
  if (contract?.[ 'outputPath'] !== undefined) {
    contractParams.outputPath = contract['outputPath'] as string;
  }
  if (contract?.[ 'doneCriteria'] !== undefined) {
    contractParams.doneCriteria = contract['doneCriteria'] as string[];
  }
  return await operationPrepareChild(_m, {
    ...(typeof p['name'] === 'string' ? { name: p['name'] } : {}),
    ...(Array.isArray(p['tags']) ? { tags: p['tags'] as string[] } : {}),
    contract: contractParams,
  });
}

function buildChildWriteOp(): OpDef {
  return {
    guard: buildChildWriteGuard,
    handler: async (m, p) => await buildChildWriteHandler(m, p),
  };
}

function buildChildWriteGuard(p: SessionParams): void {
  if (typeof p['content'] !== 'string') throw new Error('content is required for child_write');
}

async function buildChildWriteHandler(m: MultiSessionManager, p: SessionParams): Promise<unknown> {
  const sessionId = typeof p['sessionId'] === 'string' ? p['sessionId'] : undefined;
  const content = typeof p['content'] === 'string' ? p['content'] : '';
  const checkpoint = typeof p['checkpoint'] === 'string' ? p['checkpoint'] : undefined;
  const params: { sessionId?: string; content: string; checkpoint?: string } = { content };
  if (sessionId !== undefined) params.sessionId = sessionId;
  if (checkpoint !== undefined) params.checkpoint = checkpoint;
  return await operationChildWrite(m, params);
}

function buildParentReadOp(): OpDef {
  return {
    guard: buildParentReadGuard,
    handler: async (m, p) => await buildParentReadHandler(m, p),
  };
}

function buildParentReadGuard(p: SessionParams): void {
  if (typeof p['sessionId'] !== 'string') throw new Error('sessionId is required for parent_read');
}

async function buildParentReadHandler(m: MultiSessionManager, p: SessionParams): Promise<unknown> {
  return await operationParentRead(m, { sessionId: p['sessionId'] as string });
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

async function runOp(opDef: OpDef, mgr: MultiSessionManager, p: SessionParams): Promise<SessionResult> {
  if (opDef.guard !== undefined) opDef.guard(p);
  const result = await opDef.handler(mgr, p);
  return result as SessionResult;
}

function getOperation(p: SessionParams): string {
  const operation = p['operation'];
  if (typeof operation !== 'string') throw new Error(`Unknown operation: ${String(operation)}`);
  return operation;
}

async function executeOperation(ops: OpMap, p: SessionParams, mgr: MultiSessionManager): Promise<SessionResult> {
  const operation = getOperation(p);
  const opDef = ops[operation];
  if (opDef === undefined) throw new Error(`Unknown operation: ${operation}`);
  return await runOp(opDef, mgr, p);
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
    _toolCallId: string,
    params: unknown,
    _signal?: AbortSignal,
    _onUpdate?: AgentToolUpdateCallback<unknown>,
    _ctx?: ExtensionContext,
  ): Promise<AgentToolResult<unknown>> {
    const p: SessionParams = typeof params === 'object' && params !== null ? (params as Record<string, unknown>) : {};
    const mgr = context.initialize();
    const ops = buildOps(mgr);
    return await executeToolCall(ops, p, mgr);
  };
}

async function executeToolCall(ops: OpMap, p: SessionParams, mgr: MultiSessionManager): Promise<AgentToolResult<unknown>> {
  try {
    const result = await executeOperation(ops, p, mgr);
    return toResult(result);
  } catch (error) {
    const operation = typeof p['operation'] === 'string' ? p['operation'] : undefined;
    const message = error instanceof Error ? error.message : String(error);
    return { content: [{ type: 'text', text: `Error: ${message}` }], details: { operation, error: message }, isError: true };
  }
}

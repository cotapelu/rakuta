import {
  checkChild,
  listChildren,
  sendMessage,
  spawnChild,
  takeChildResult,
  terminateChild,
} from "./parent-tools.js";
import type {
  CheckChildParams,
  SpawnChildParams,
  TakeChildResultParams,
  TerminateChildParams,
} from "./types.js";

/** Parameters accepted by the `multi-agent` tool. */
export interface MultiAgentOperationParams {
  operation: string;
  type?: "llm" | "executor" | "test-runner" | "custom";
  mission?: string;
  context?: Record<string, unknown>;
  tools?: string[];
  childId?: string;
  message?: { type: string; payload?: unknown };
  status?: string;
  force?: boolean;
}

/** Result shape shared by every parent operation. */
export interface OperationResult {
  content: { type: string; text: string }[];
  details?: unknown;
}

type OperationHandler = (params: MultiAgentOperationParams) => Promise<OperationResult>;

/**
 * Validate the raw tool parameters.
 *
 * The tool is called from the model, so the payload is external input and has
 * to be checked before it reaches the runtime.
 */
export function parseOperationParams(params: unknown): MultiAgentOperationParams {
  if (!params || typeof params !== "object" || Array.isArray(params)) {
    throw new Error("Invalid multi-agent parameters: expected an object");
  }
  const candidate = params as MultiAgentOperationParams;
  if (typeof candidate.operation !== "string" || candidate.operation.length === 0) {
    throw new Error("Invalid multi-agent parameters: 'operation' is required");
  }
  return candidate;
}

async function runSpawnChild(params: MultiAgentOperationParams): Promise<OperationResult> {
  if (!params.mission) throw new Error("mission is required for spawn_child");
  const spawnParams: SpawnChildParams = {
    type: params.type ?? "llm",
    mission: params.mission,
    tools: params.tools ?? [],
  };
  if (params.context !== undefined) spawnParams.context = params.context;
  return await spawnChild(spawnParams);
}

async function runSendMessage(params: MultiAgentOperationParams): Promise<OperationResult> {
  if (!params.childId) throw new Error("childId is required for send_message");
  if (!params.message) throw new Error("message is required for send_message");
  return await sendMessage({ childId: params.childId, message: params.message as never });
}

async function runListChildren(params: MultiAgentOperationParams): Promise<OperationResult> {
  return await listChildren({ status: params.status as never });
}

async function runTerminateChild(params: MultiAgentOperationParams): Promise<OperationResult> {
  if (!params.childId) throw new Error("childId is required for terminate_child");
  const terminateParams: TerminateChildParams = { childId: params.childId };
  if (params.force !== undefined) terminateParams.force = params.force;
  return await terminateChild(terminateParams);
}

async function runCheckChild(params: MultiAgentOperationParams): Promise<OperationResult> {
  if (!params.childId) throw new Error("childId is required for check_child");
  const checkParams: CheckChildParams = { childId: params.childId };
  return await checkChild(checkParams);
}

async function runTakeChildResult(params: MultiAgentOperationParams): Promise<OperationResult> {
  if (!params.childId) throw new Error("childId is required for take_child_result");
  const checkParams: TakeChildResultParams = { childId: params.childId };
  const taken = await takeChildResult(checkParams);
  if (taken.details === null) {
    return {
      content: [{ type: 'text' as const, text: `Child ${params.childId} not found` }],
      details: null,
    };
  }
  const outputText = typeof taken.details.output === 'string'
    ? taken.details.output
    : JSON.stringify(taken.details.output, null, 2);
  return {
    content: [{ type: 'text' as const, text: `Child ${params.childId} (${taken.details.status}): ${outputText}` }],
    details: taken.details,
  };
}

/** Every supported operation, keyed by the operation name. */
export const OPERATION_HANDLERS: Record<string, OperationHandler> = {
  spawn_child: runSpawnChild,
  send_message: runSendMessage,
  list_children: runListChildren,
  terminate_child: runTerminateChild,
  check_child: runCheckChild,
  take_child_result: runTakeChildResult,
};

/** Execute one operation and return its result. */
export async function executeOperation(
  params: MultiAgentOperationParams,
): Promise<OperationResult> {
  const handler = OPERATION_HANDLERS[params.operation];
  if (!handler) throw new Error(`Unknown operation: ${params.operation}`);
  return await handler(params);
}

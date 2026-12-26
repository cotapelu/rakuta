import { messageBus } from './message-bus.js';
import type { MultiAgentRuntime } from './multi-agent-runtime.js';
import type { SpawnChildParams, SendMessageParams, ListChildrenParams, TerminateChildParams, CheckChildParams, TakeChildResultParams, ChildInfo, ChildStatus } from './types.js';

/**
 * Runtime instance for parent tools (set by MultiAgentRuntime)
 */
let runtimeInstance: MultiAgentRuntime | null = null;

/**
 * Set the multi-agent runtime instance. Internal use only.
 * @param runtime - The runtime to use for child operations
 */
export function setRuntime(runtime: MultiAgentRuntime): void {
  runtimeInstance = runtime;
}

/**
 * Get the current runtime instance.
 * @throws {Error} If runtime not initialized
 * @internal
 */
function getRuntime(): MultiAgentRuntime {
  if (!runtimeInstance) {
    throw new Error('MultiAgentRuntime not initialized. Call setRuntime() first.');
  }
  return runtimeInstance;
}

/**
 * Spawn a new child agent.
 *
 * Creates a new child agent with specified type, mission, context, and tools.
 * Returns immediately with child ID; child starts asynchronously.
 *
 * @param params - Spawn configuration (type, mission, context, tools)
 * @returns Confirmation with child ID
 * @throws {Error} If runtime not initialized
 */
export async function spawnChild(params: SpawnChildParams): Promise<{ content: { type: 'text'; text: string }[]; details: { childId: string } }> {
  const runtime = getRuntime();
  const childId = await runtime.spawnChild({
    type: params.type,
    mission: params.mission,
    context: params.context ?? {},
    tools: params.tools ?? [],
  });
  return {
    content: [{ type: 'text' as const, text: `Spawned child ${childId} (${params.type}): ${params.mission}` }],
    details: { childId },
  };
}

/**
 * Send a message to a child agent.
 *
 * Fire-and-forget communication to child. Does not wait for response.
 * Use {@link (checkChild)} to poll status or {@link (takeChildResult)} to consume emitted results.
 *
 * @param params - Message parameters (childId, message object)
 * @returns Confirmation that message was sent
 * @throws {Error} If child not found
 */
export async function sendMessage(params: SendMessageParams): Promise<{ content: { type: 'text'; text: string }[] }> {
  await Promise.resolve();
  const runtime = getRuntime();
  const child = runtime.getChild(params.childId);
  if (!child) {
    throw new Error(`Child not found: ${params.childId}`);
  }
  // Gửi qua message bus (các handler JS locally) và trực tiếp đến child in-process.
  messageBus.sendToChild(params.childId, params.message);
  runtime.sendToChild(params.childId, params.message);
  return { content: [{ type: 'text' as const, text: `Message sent to child ${params.childId}` }] };
}

/**
/**
 * List all child agents, optionally filtered by status.
 *
 * Returns summary lines and detailed child info array.
 *
 * @param params - Filter parameters (status optional)
 * @returns List of children with their IDs, types, status, and missions
 */
export async function listChildren(params: ListChildrenParams): Promise<{ content: { type: 'text'; text: string }[]; details: ChildInfo[] }> {
  await Promise.resolve();
  const runtime = getRuntime();
  const children = runtime.listChildren(params.status);
  const text = children.length === 0
    ? 'No children'
    : children.map((c) => `${c.id} (${c.type}) [${c.status}]: ${c.mission}`).join('\n');

  return {
    content: [{ type: 'text' as const, text }],
    details: children,
  };
}

/**
 * Terminate a child agent.
 *
 * Stops the child agent and cleans up resources. If force is true,
 * terminates even if child is busy; otherwise graceful shutdown.
 *
 * @param params - Termination parameters (childId, force)
 * @returns Confirmation message
 */
export async function terminateChild(params: TerminateChildParams): Promise<{ content: { type: 'text'; text: string }[] }> {
  const runtime = getRuntime();
  await runtime.terminateChild(params.childId, params.force);
  return { content: [{ type: 'text' as const, text: `Child ${params.childId} terminated` }] };
}

/**
 * Check whether a child has finished its task, without blocking.
 *
 * Returns immediately with the child's current status. If status is
 * 'completed', the result is included. If 'error', the error message is
 * included. Otherwise the caller learns the child is still busy and can
 * poll again later.
 *
 * @param params - Check parameters (childId)
 * @returns Child status and result (if completed)
 */
export async function checkChild(params: CheckChildParams): Promise<{ content: { type: 'text'; text: string }[]; details: ChildInfo | null }> {
  await Promise.resolve();
  const runtime = getRuntime();
  const child = runtime.getChild(params.childId);
  if (!child) {
    throw new Error(`Child not found: ${params.childId}`);
  }

  const text = child.status === 'completed'
    ? `Child ${params.childId} completed: ${JSON.stringify(child.result ?? '(no output)')}`
    : child.status === 'error'
      ? `Child ${params.childId} error: ${child.error ?? '(unknown)'}`
      : `Child ${params.childId} still ${child.status}`;

  return {
    content: [{ type: 'text' as const, text }],
    details: child,
  };
}

/**
 * Take (consume) a result that the child already emitted (pushed via messageBus)
 * but the parent has not read yet. Returns null if nothing pending.
 *
 * @param params - Take parameters (childId)
 * @returns The taken result or null
 */
export async function takeChildResult(params: TakeChildResultParams): Promise<{ content: { type: 'text'; text: string }[]; details: { status: ChildStatus; result: unknown; output: unknown } | null }> {
  await Promise.resolve();
  const runtime = getRuntime();
  const taken = await runtime.takeChildResult(params.childId);
  if (!taken) {
    return {
      content: [{ type: 'text' as const, text: `Child ${params.childId} not found` }],
      details: null,
    };
  }
  const outputText = typeof taken.output === 'string'
    ? taken.output
    : JSON.stringify(taken.output, null, 2);
  return {
    content: [{ type: 'text' as const, text: `Child ${params.childId} (${taken.status}): ${outputText}` }],
    details: taken,
  };
}

/**
 * Parent-side tool collection for multi-agent operations.
 *
 * Provides high-level functions for spawning, communicating with,
 * and managing child agents.
 */
export const parentTools = {
  spawnChild,
  sendMessage,
  checkChild,
  takeChildResult,
  listChildren,
  terminateChild,
};
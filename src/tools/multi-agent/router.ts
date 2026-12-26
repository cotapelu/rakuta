import type {
  AgentSessionRuntime,
  AgentToolResult,
  AgentToolUpdateCallback,
  ExtensionContext,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import { multiAgentRuntime } from './multi-agent-runtime.js';
import { setRuntime } from './parent-tools.js';
import { getCurrentRuntime } from '../../runtime/context.js';
import { executeOperation, parseOperationParams } from './operations.js';
import type { ParentConfig } from './types.js';
import {
	MULTI_AGENT_TOOL_DESCRIPTION,
	MULTI_AGENT_TOOL_PROMPT_SNIPPET,
	MULTI_AGENT_TOOL_PROMPT_GUIDELINES,
	MULTI_AGENT_TOOL_PARAMETERS,
} from './definition.js';

setRuntime(multiAgentRuntime);

function toResult<T>(value: { content: { type: string; text: string }[]; details?: T; isError?: boolean }): AgentToolResult<unknown> {
	return {
		content: value.content.map((c) => ({ type: 'text' as const, text: c.text })),
		details: value.details,
		isError: value.isError ?? false,
	};
}

function buildParentConfig(runtime: AgentSessionRuntime): ParentConfig | null {
  const services = runtime.services;
  if (!services) return null;
  const sessionManager = runtime.session?.sessionManager;
  return {
    cwd: runtime.cwd,
    agentDir: runtime.services.agentDir ?? process.cwd(),
    tools: [],
    services,
    sessionManager,
  };
}

/** Configure the parent runtime from the current session runtime (best effort). */
function ensureParentConfig(): void {
  const existing = multiAgentRuntime.parentConfig;
  if (existing?.services) return;
  try {
    const runtime = getCurrentRuntime();
    const config = buildParentConfig(runtime as AgentSessionRuntime);
    if (!config) return;
    multiAgentRuntime.setParentConfig(config);
  } catch {
    // runtime chưa sẵn sàng; spawnChild sẽ ném lỗi rõ ràng
  }
}

/** Build the error result for a failed operation. */
function toErrorResult(error: unknown, operation: string): AgentToolResult<unknown> {
	const message = error instanceof Error ? error.message : String(error);
	return toResult({
		content: [{ type: 'text', text: `Error: ${message}` }],
		details: { operation, error: message },
		isError: true,
	});
}

/** Static metadata of the `multi-agent` tool. */
const MULTI_AGENT_TOOL_METADATA = {
	name: 'multi-agent',
	label: 'Multi-Agent Orchestration',
	description: MULTI_AGENT_TOOL_DESCRIPTION,
	promptSnippet: MULTI_AGENT_TOOL_PROMPT_SNIPPET,
	promptGuidelines: MULTI_AGENT_TOOL_PROMPT_GUIDELINES,
	parameters: MULTI_AGENT_TOOL_PARAMETERS,
};

/** Run one multi-agent operation and convert the outcome into a tool result. */
async function executeMultiAgentOperation(params: unknown): Promise<AgentToolResult<unknown>> {
	ensureParentConfig();
	try {
		const operation = parseOperationParams(params);
		return toResult(await executeOperation(operation));
	} catch (error) {
		const operationName =
			params && typeof params === 'object' && !Array.isArray(params)
				? (params as { operation?: string }).operation
				: undefined;
		return toErrorResult(error, operationName ?? 'unknown');
	}
}

export function createMultiAgentTool(): ToolDefinition {
	return {
		...MULTI_AGENT_TOOL_METADATA,
		async execute(
			_toolCallId: string,
			params: unknown,
			_signal?: AbortSignal,
			_onUpdate?: AgentToolUpdateCallback<unknown>,
			_ctx?: ExtensionContext
		): Promise<AgentToolResult<unknown>> {
			return await executeMultiAgentOperation(params);
		},
	};
}

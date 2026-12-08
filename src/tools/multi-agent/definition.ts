import type { ChildStatus, ChildType } from './types.js';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';

export const MULTI_AGENT_TOOL_DESCRIPTION =
  'Low-level multi-agent orchestration. Spawn/manage true parallel child agents in worker threads with isolated LLM contexts. 5 operations: spawn_child, send_message, await_result, list_children, terminate_child. Child tools: reportProgress, askQuestion, complete, error. Parent config auto-configured from session runtime.';

export const MULTI_AGENT_TOOL_PROMPT_SNIPPET =
`multi-agent({ operation: 'spawn_child', type: 'llm', mission: 'analyze auth', context: { files: ['src/auth/*'] }, tools: ['read','grep'] })
multi-agent({ operation: 'send_message', childId: 'agent-1', message: { type: 'input', payload: { answer: 'yes' } } })
multi-agent({ operation: 'await_result', childId: 'agent-1', timeoutMs: 60000 })
multi-agent({ operation: 'list_children', status: 'running' })
multi-agent({ operation: 'terminate_child', childId: 'child-1', force: 'false' })`;

export const MULTI_AGENT_TOOL_PROMPT_GUIDELINES = [
  "LOW-LEVEL: Spawn/manage parallel child agents. YOU control everything.",
  "",
  "OPERATIONS (required 'operation' field):",
  "",
  "1. spawn_child - Create new agent",
  "   multi-agent({ operation: 'spawn_child',",
  "     type: 'llm',                    // 'llm'|'executor'|'test-runner'|'custom' (default: 'llm')",
  "     mission: 'analyze auth module', // REQUIRED: concise mission",
  "     context: { files: ['src/auth/*'] }, // OPTIONAL: frozen context passed to child",
  "     tools: ['read','grep','bash']   // OPTIONAL: tool allowlist (default: all parent tools)",
  "   }) -> returns { childId }",
  "",
  "2. send_message - Send to running child",
  "   multi-agent({ operation: 'send_message',",
  "     childId: 'agent-1',",
  "     message: { type: 'input', payload: { answer: 'yes' } },",
  "   }) -> type: 'input'|'output'|'cancel'",
  "",
  "3. await_result - Wait for completion",
  "   multi-agent({ operation: 'await_result', childId: 'agent-1', timeoutMs?: 120000 })",
  "   -> Blocks until child completes or timeout. Returns child's final output.",
  "",
  "4. list_children - Inspect all children",
  "   multi-agent({ operation: 'list_children', status?: 'running'|'completed'|'error'... })",
  "",
  "5. terminate_child - Stop early",
  "   multi-agent({ operation: 'terminate_child', childId: 'agent-1', force?: 'true'|'false' })",
  "   -> prefer force: 'false' for graceful shutdown",
  "",
  "CHILD TOOLS (available inside child only):",
  "  - reportProgress, askQuestion, complete, error",
  "",
  "BEST FOR: Fine-grained control, passing context, interactive guidance, awaiting results",
  "NOT FOR: Simple parallel tasks (use team_run)",
  "",
  "KEY: After spawn_child, IMMEDIATELY continue parent work. Only await_result if parent DEPENDS on child output.",
  "KEY: Pass context in spawn_child - children DON'T inherit parent session/history/tools",
  "KEY: Child runs in worker thread with isolated LLM context, inherits parent services (model, auth, tools)"
];

export const MULTI_AGENT_TOOL_PARAMETERS = {
	type: 'object',
	properties: {
		operation: {
			type: 'string',
			enum: ['spawn_child', 'send_message', 'await_result', 'list_children', 'terminate_child'],
			description: 'The operation to perform',
		},
		type: {
			type: 'string',
			enum: ['llm', 'executor', 'test-runner', 'custom'] as ChildType[],
			description: 'Child agent type (default: llm)',
		},
		mission: {
			type: 'string',
			description: 'Concise mission statement for the child agent',
		},
		context: {
			type: 'object',
			description: 'Frozen context passed to the child; use this instead of expecting parent session memory',
			additionalProperties: true,
		},
		tools: {
			type: 'array',
			items: { type: 'string' },
			description: 'Tool names available to the child (default: same as parent allowlist)',
		},
		childId: {
			type: 'string',
			description: 'Target child agent ID returned by spawn_child',
		},
		message: {
			type: 'object',
			description: 'Message to send to the child',
			properties: {
				type: { type: 'string', enum: ['input', 'output', 'cancel'], description: 'Message kind' },
				payload: { type: 'object', description: 'Message body', additionalProperties: true },
			},
			required: ['type'],
		},
		timeoutMs: {
			type: 'number',
			description: 'Timeout for await_result in milliseconds (default: 120000)',
		},
		status: {
			type: 'string',
			enum: ['idle', 'starting', 'running', 'waiting-input', 'completed', 'error', 'terminated'] as ChildStatus[],
			description: 'Filter children by status',
		},
		force: {
			type: 'string',
			description: 'Force behavior for send or terminate (true/false/ask)',
		},
	},
	required: ['operation'],
} as const;

export function buildMultiAgentToolDefinition(): Omit<ToolDefinition, 'execute'> {
	return {
		name: 'multi-agent',
		label: 'Multi-Agent Orchestration',
		description: MULTI_AGENT_TOOL_DESCRIPTION,
		promptSnippet: MULTI_AGENT_TOOL_PROMPT_SNIPPET,
		promptGuidelines: MULTI_AGENT_TOOL_PROMPT_GUIDELINES,
		parameters: MULTI_AGENT_TOOL_PARAMETERS,
	};
}

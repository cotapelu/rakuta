import type { ChildStatus, ChildType } from './types.js';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';

export const MULTI_AGENT_TOOL_DESCRIPTION =
  'Low-level multi-agent orchestration. Spawn/manage parallel child agents in-process with isolated AgentSessionRuntime per child. 6 operations: spawn_child, send_message, check_child, take_child_result, list_children, terminate_child. Child tools: reportProgress, askQuestion, complete, error, emitFinding. Parent config auto-configured from session runtime.';

export const MULTI_AGENT_TOOL_PROMPT_SNIPPET =
`multi-agent({ operation: 'spawn_child', type: 'llm', mission: 'analyze auth', context: { files: ['src/auth/*'] }, tools: ['read','grep'] })
multi-agent({ operation: 'send_message', childId: 'agent-1', message: { type: 'input', payload: { answer: 'yes' } } })
multi-agent({ operation: 'check_child', childId: 'agent-1' })
multi-agent({ operation: 'take_child_result', childId: 'agent-1' })
multi-agent({ operation: 'list_children', status: 'running' })
multi-agent({ operation: 'check_child', childId: 'agent-1' })
multi-agent({ operation: 'take_child_result', childId: 'agent-1' })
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
  "3. list_children - Inspect all children",
  "   multi-agent({ operation: 'list_children', status?: 'running'|'completed'|'error'... })",
  "",
  "4. check_child - Check status without blocking",
  "   multi-agent({ operation: 'check_child', childId: 'agent-1' })",
  "   -> Returns immediately with child status: 'running', 'completed', or 'error'",
  "",
  "5. take_child_result - Consume emitted result",
  "   multi-agent({ operation: 'take_child_result', childId: 'agent-1' })",
  "   -> Returns the result the child already pushed via messageBus",
  "",
  "6. terminate_child - Stop early",
  "   multi-agent({ operation: 'terminate_child', childId: 'agent-1', force?: 'true'|'false' })",
  "   -> prefer force: 'false' for graceful shutdown",
  "",
  "CHILD TOOLS (available inside child only):",
  "  - reportProgress, askQuestion, complete, error, emitFinding",
  "",
  "BEST FOR: Fine-grained control, passing context, interactive guidance, awaiting results",
  "NOT FOR: Simple parallel tasks (use team_run)",
  "",
  "KEY: After spawn_child, IMMEDIATELY continue parent work. Do NOT block waiting for child output.",
  "KEY: Pass context in spawn_child - children DON'T inherit parent session/history/tools",
  "KEY: Child runs in-process with its OWN AgentSessionRuntime (isolated context window). Does NOT share session with parent or other children.",
  "KEY: Child pushes findings to parent in real-time via emitFinding(). Parent listens via onChildFinding(childId, handler) — no blocking needed for every update.",
  "KEY: After task completes, child session stays alive. Parent can send more tasks to same childId, or call terminate_child(childId) to dispose.",
  "KEY: Before spawn_child, call list_children first. If an existing child has status 'completed' and a similar mission, prefer send_message to that childId instead of spawning a new one. This reuses the child's isolated session and avoids creating duplicate AgentSessionRuntimes.",
  "KEY: Use send_message({ operation: 'send_message', childId: '<existing-id>', message: { type: 'task', payload: { mission, context, tools } } }) to give a new task to an already-completed child.",
  "KEY: Only spawn_child when you truly need a fresh isolated session (e.g. different tool set, unrelated topic, or no existing child available).",
  "KEY: Use getChildFindings(childId) to retrieve all findings collected during the session. Use getChildRuntime(childId) to access the child AgentSessionRuntime directly.",
  "KEY: Non-blocking pattern — spawn_child then continue parent work. Later, call check_child({ childId }) to see if the child finished without blocking. If status is 'completed', read child.result. If still 'running', keep doing other work and check again later.",
  "KEY: If you forgot to check_child, call take_child_result({ childId }) later to consume the result the child already emitted (pushed via messageBus). Returns null if nothing pending.",
  "KEY: There is no blocking await_result. If you need the result immediately, do the work yourself instead of delegating to a child."
];

export const MULTI_AGENT_TOOL_PARAMETERS = {
	type: 'object',
	properties: {
		operation: {
			type: 'string',
			enum: ['spawn_child', 'send_message', 'check_child', 'take_child_result', 'list_children', 'terminate_child'],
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

/**
 * multi-agent definition tests — coverage for tool metadata constants
 * (was 0% functions coverage).
 */

import { describe, it, expect } from 'vitest';
import {
  MULTI_AGENT_TOOL_DESCRIPTION,
  MULTI_AGENT_TOOL_PROMPT_SNIPPET,
  MULTI_AGENT_TOOL_PROMPT_GUIDELINES,
  MULTI_AGENT_TOOL_PARAMETERS,
  buildMultiAgentToolDefinition,
} from '../definition.js';

describe('MULTI_AGENT_TOOL_DESCRIPTION', () => {
  it('is a non-empty string', () => {
    expect(typeof MULTI_AGENT_TOOL_DESCRIPTION).toBe('string');
    expect(MULTI_AGENT_TOOL_DESCRIPTION.length).toBeGreaterThan(0);
  });
});

describe('MULTI_AGENT_TOOL_PROMPT_SNIPPET', () => {
  it('is a non-empty string with all operations', () => {
    expect(typeof MULTI_AGENT_TOOL_PROMPT_SNIPPET).toBe('string');
    expect(MULTI_AGENT_TOOL_PROMPT_SNIPPET.length).toBeGreaterThan(0);
    for (const op of ['spawn_child', 'send_message', 'await_result', 'list_children', 'terminate_child']) {
      expect(MULTI_AGENT_TOOL_PROMPT_SNIPPET).toContain(op);
    }
  });
});

describe('MULTI_AGENT_TOOL_PROMPT_GUIDELINES', () => {
  it('is an array of non-empty strings', () => {
    expect(Array.isArray(MULTI_AGENT_TOOL_PROMPT_GUIDELINES)).toBe(true);
    expect(MULTI_AGENT_TOOL_PROMPT_GUIDELINES.length).toBeGreaterThan(0);
    for (const line of MULTI_AGENT_TOOL_PROMPT_GUIDELINES) {
      expect(typeof line).toBe('string');
    }
  });
});

describe('MULTI_AGENT_TOOL_PARAMETERS', () => {
  it('has operation as required field', () => {
    expect(MULTI_AGENT_TOOL_PARAMETERS.type).toBe('object');
    expect(MULTI_AGENT_TOOL_PARAMETERS.required).toEqual(['operation']);
    expect(MULTI_AGENT_TOOL_PARAMETERS.properties.operation).toBeDefined();
    expect(MULTI_AGENT_TOOL_PARAMETERS.properties.type).toBeDefined();
    expect(MULTI_AGENT_TOOL_PARAMETERS.properties.mission).toBeDefined();
    expect(MULTI_AGENT_TOOL_PARAMETERS.properties.childId).toBeDefined();
    expect(MULTI_AGENT_TOOL_PARAMETERS.properties.message).toBeDefined();
    expect(MULTI_AGENT_TOOL_PARAMETERS.properties.timeoutMs).toBeDefined();
    expect(MULTI_AGENT_TOOL_PARAMETERS.properties.status).toBeDefined();
    expect(MULTI_AGENT_TOOL_PARAMETERS.properties.force).toBeDefined();
  });

  it('operation enum contains all 5 operations', () => {
    const enumValues = MULTI_AGENT_TOOL_PARAMETERS.properties.operation.enum as string[];
    expect(enumValues).toEqual([
      'spawn_child',
      'send_message',
      'await_result',
      'list_children',
      'terminate_child',
    ]);
  });

  it('type enum contains all child types', () => {
    const enumValues = MULTI_AGENT_TOOL_PARAMETERS.properties.type.enum as string[];
    expect(enumValues).toEqual(['llm', 'executor', 'test-runner', 'custom']);
  });

  it('status enum contains all child statuses', () => {
    const enumValues = MULTI_AGENT_TOOL_PARAMETERS.properties.status.enum as string[];
    expect(enumValues).toEqual([
      'idle', 'starting', 'running', 'waiting-input', 'completed', 'error', 'terminated',
    ]);
  });
});

describe('buildMultiAgentToolDefinition', () => {
  it('returns tool definition with correct metadata', () => {
    const def = buildMultiAgentToolDefinition();
    expect(def.name).toBe('multi-agent');
    expect(def.label).toBe('Multi-Agent Orchestration');
    expect(def.description).toBe(MULTI_AGENT_TOOL_DESCRIPTION);
    expect(def.promptSnippet).toBe(MULTI_AGENT_TOOL_PROMPT_SNIPPET);
    expect(def.promptGuidelines).toBe(MULTI_AGENT_TOOL_PROMPT_GUIDELINES);
    expect(def.parameters).toBe(MULTI_AGENT_TOOL_PARAMETERS);
    expect(def.execute).toBeUndefined();
  });
});

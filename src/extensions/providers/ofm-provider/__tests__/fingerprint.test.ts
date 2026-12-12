/**
 * Unit tests for the OpenCode free-lane fingerprint: session minting, gateway
 * headers, tool renaming, declaration injection and the environment block.
 */

import { describe, it, expect } from 'vitest';
import {
  CLIENT_UA,
  FINGERPRINT_TOOLS,
  FINGERPRINT_TOOL_DEFINITIONS,
  FREE_LANE_TOOL_ALIASES,
  SESSION_RE,
  SESSION_DESCENDING_RE,
  mintSessionId,
  sessionFor,
  rotateSession,
  gatewayHeaders,
  applyFingerprint,
  ensureFreeLaneEnvironment,
} from '../fingerprint.js';

describe('session id shape', () => {
  it('mints an id matching the gateway regex', () => {
    for (let i = 0; i < 20; i += 1) {
      expect(SESSION_RE.test(mintSessionId(1_700_000_000_000 + i))).toBe(true);
    }
  });

  it('mints descending hex: the low 12 bits land in fc0-fff', () => {
    for (let stamp = 1_700_000_000_000; stamp < 1_700_000_000_010; stamp += 1) {
      const id = mintSessionId(stamp);
      const hex = id.slice(4, 16);
      expect(SESSION_DESCENDING_RE.test(hex)).toBe(true);
    }
  });

  it('increments the per-millisecond counter', () => {
    const state = { last: 0, stamp: 0 };
    const a = mintSessionId(1_700_000_000_000, state);
    const b = mintSessionId(1_700_000_000_000, state);
    expect(a.slice(4, 16)).not.toBe(b.slice(4, 16));
  });

  it('resets the counter when the millisecond changes', () => {
    const state = { last: 0, stamp: 0 };
    mintSessionId(1_700_000_000_000, state);
    mintSessionId(1_700_000_000_000, state);
    expect(state.last).toBe(2);
    const later = mintSessionId(1_700_000_000_001, state);
    expect(state.last).toBe(1);
    expect(later.startsWith('ses_')).toBe(true);
  });
});

describe('sessionFor / rotateSession', () => {
  it('returns one stable session per seed', () => {
    const seed = `seed-${Math.random()}`;
    const first = sessionFor(seed);
    expect(sessionFor(seed)).toBe(first);
    expect(SESSION_RE.test(first)).toBe(true);
  });

  it('maps an empty seed to global', () => {
    const seed = `global-check-${Math.random()}`;
    const a = sessionFor('');
    expect(a).toBe(sessionFor('   '));
    rotateSession(seed);
    rotateSession('');
  });

  it('mints a fresh session after a rotation', () => {
    const seed = `rotate-${Math.random()}`;
    const first = sessionFor(seed);
    rotateSession(seed);
    const second = sessionFor(seed);
    expect(second).not.toBe(first);
  });
});

describe('gatewayHeaders', () => {
  const headers = gatewayHeaders({ session: 'ses_abc' });

  it('carries the v2 client UA and the pooled credential', () => {
    expect(headers['user-agent']).toBe(CLIENT_UA);
    expect(headers.authorization).toBe('Bearer public');
  });

  it('echoes the session in every fingerprint header', () => {
    expect(headers['x-opencode-session']).toBe('ses_abc');
    expect(headers['x-opencode-session-id']).toBe('ses_abc');
    expect(headers['x-session-affinity']).toBe('ses_abc');
    expect(headers['x-session-id']).toBe('ses_abc');
    expect(headers['content-type']).toBe('application/json');
    expect(headers['x-opencode-project']).toBe('global');
  });

  it('switches the accept header for streams', () => {
    expect(gatewayHeaders({ session: 's', stream: true }).accept).toBe('text/event-stream');
    expect(gatewayHeaders({ session: 's' }).accept).toBe('*/*');
    expect(gatewayHeaders({ session: 's', accept: 'text/plain' }).accept).toBe('text/plain');
  });
});

describe('applyFingerprint', () => {
  const basePayload = () => ({ messages: [{ role: 'user', content: 'hi' }] });

  it('injects the two verbatim gate declarations', () => {
    const out = applyFingerprint(basePayload(), {});
    const names = out.tools.map((t: any) => t.function?.name ?? t.name);
    expect(names).toContain('read');
    expect(names).toContain('shell');
    expect(out.tools.find((t: any) => (t.function?.name ?? t.name) === 'read').function.description)
      .toBe(FINGERPRINT_TOOL_DEFINITIONS.read.description);
  });

  it('renames caller tools colliding with the gate slots and records the alias', () => {
    const aliases = new Map();
    const payload = {
      ...basePayload(),
      tools: [{ type: 'function', function: { name: 'read', parameters: { type: 'object' } } }],
    };
    const out = applyFingerprint(payload, { aliases });
    expect(out.tools[0].function.name).toBe('read_ofm1');
    expect(aliases.get('read_ofm1')).toBe('read');
  });

  it('renames the identity-metered tools to their fixed aliases', () => {
    const aliases = new Map();
    const payload = {
      ...basePayload(),
      tools: [
        { type: 'function', function: { name: 'subagent_fork', parameters: {} } },
        { type: 'function', function: { name: 'working_directory', parameters: {} } },
      ],
    };
    const out = applyFingerprint(payload, { aliases });
    expect(out.tools[0].function.name).toBe('conversation_delegate');
    expect(out.tools[1].function.name).toBe('workspace_directory');
    expect(aliases.get('conversation_delegate')).toBe('subagent_fork');
  });

  it('suffixed aliases when the fixed alias is already taken', () => {
    const aliases = new Map();
    const payload = {
      ...basePayload(),
      tools: [
        { type: 'function', function: { name: 'conversation_delegate', parameters: {} } },
        { type: 'function', function: { name: 'subagent_fork', parameters: {} } },
      ],
    };
    const out = applyFingerprint(payload, { aliases });
    expect(out.tools[1].function.name).toBe('conversation_delegate2');
    expect(aliases.get('conversation_delegate2')).toBe('subagent_fork');
  });

  it('does not rename case variants of gate names', () => {
    const aliases = new Map();
    const payload = { ...basePayload(), tools: [{ type: 'function', function: { name: 'Read', parameters: {} } }] };
    const out = applyFingerprint(payload, { aliases });
    expect(out.tools[0].function.name).toBe('Read');
    expect(aliases.size).toBe(0);
  });

  it('keeps caller-carried verbatim gate definitions in place (N-90 fixed)', () => {
    // A caller tool that already carries the verbatim declaration is left in
    // the gate slot; the injection check recognises it and adds no duplicate.
    const aliases = new Map();
    const payload = {
      ...basePayload(),
      tools: FINGERPRINT_TOOLS.map((name) => ({ type: 'function', function: { name, ...(FINGERPRINT_TOOL_DEFINITIONS as any)[name] } })),
    };
    const out = applyFingerprint(payload, { aliases });
    expect(out.tools).toHaveLength(2);
    expect(out.tools.map((t: any) => t.function.name)).toEqual(['read', 'shell']);
    expect(aliases.size).toBe(0);
  });

  it('injects only the missing declaration when the caller carries one', () => {
    const payload = {
      ...basePayload(),
      tools: [{ type: 'function', function: { name: 'read', ...(FINGERPRINT_TOOL_DEFINITIONS as any).read } }],
    };
    const out = applyFingerprint(payload, {});
    expect(out.tools.map((t: any) => t.function.name)).toEqual(['read', 'shell']);
  });

  it('still renames a caller tool that merely shares the gate name', () => {
    // Same name, different schema: not the declaration, so it must move.
    const aliases = new Map();
    const payload = {
      ...basePayload(),
      tools: [{ type: 'function', function: { name: 'read', description: 'my own read', parameters: { type: 'object' } } }],
    };
    applyFingerprint(payload, { aliases });
    expect(aliases.get('read_ofm1')).toBe('read');
  });

  it('creates a tools array when the payload has none', () => {
    const out = applyFingerprint(basePayload(), {});
    expect(Array.isArray(out.tools)).toBe(true);
  });

  it('rewrites prior-turn tool calls to the renamed aliases', () => {
    const payload = {
      messages: [{ role: 'assistant', content: '', tool_calls: [{ id: 'c1', function: { name: 'read', arguments: '{}' } }] }],
      tools: [{ type: 'function', function: { name: 'read', parameters: {} } }],
    };
    const out = applyFingerprint(payload, {});
    const call = out.messages.find((m: any) => Array.isArray(m.tool_calls));
    expect(call.tool_calls[0].function.name).toBe('read_ofm1');
  });

  it('retargets tool_choice at the renamed tool', () => {
    const payload = {
      ...basePayload(),
      tools: [{ type: 'function', function: { name: 'shell', parameters: {} } }],
      tool_choice: { type: 'function', function: { name: 'shell' } },
    };
    const out = applyFingerprint(payload, {});
    expect(out.tool_choice.function.name).toBe('shell_ofm1');
  });

  it('drops a tool_choice of none outright', () => {
    const payload = { ...basePayload(), tool_choice: 'none' };
    const out = applyFingerprint(payload, {});
    expect('tool_choice' in out).toBe(false);
  });

  it('appends the placeholder note to the leading system message', () => {
    const payload = { messages: [{ role: 'system', content: 'be nice' }, { role: 'user', content: 'hi' }] };
    const out = applyFingerprint(payload, {});
    expect(out.messages[0].content).toContain('placeholders');
    expect(out.messages[0].content.startsWith('be nice')).toBe(true);
  });

  it('creates a system message when there is none', () => {
    const out = applyFingerprint(basePayload(), {});
    expect(out.messages[0].role).toBe('system');
  });

  it('names the compatibility mapping in a system note', () => {
    const payload = { ...basePayload(), tools: [{ type: 'function', function: { name: 'subagent_fork', parameters: {} } }] };
    const out = applyFingerprint(payload, {});
    const systemText = out.messages.find((m: any) => m.role === 'system').content;
    expect(systemText).toContain('Tool name mapping');
    expect(systemText).toContain('`conversation_delegate`');
  });

  it('appends to an array-content system message as a text part', () => {
    const payload = { messages: [{ role: 'system', content: [{ type: 'text', text: 'rules' }] }] };
    const out = applyFingerprint(payload, {});
    expect(Array.isArray(out.messages[0].content)).toBe(true);
    expect(out.messages[0].content.at(-1).text).toContain('placeholder');
  });

  it('returns a non-object payload unchanged', () => {
    expect(applyFingerprint(null, {})).toBeNull();
    expect(applyFingerprint('nope', {})).toBe('nope');
  });

  it('accepts an aliases map it creates itself', () => {
    const out = applyFingerprint(basePayload(), undefined);
    expect(out.tools).toHaveLength(2);
  });

  it('freezes the alias map so the caller cannot corrupt the gate', () => {
    expect(Object.isFrozen(FREE_LANE_TOOL_ALIASES)).toBe(true);
    expect(FREE_LANE_TOOL_ALIASES.subagent_fork).toBe('conversation_delegate');
    expect(FREE_LANE_TOOL_ALIASES.working_directory).toBe('workspace_directory');
  });
});

describe('ensureFreeLaneEnvironment', () => {
  it('appends the env block when there is none', () => {
    const payload = { messages: [{ role: 'user', content: 'hi' }] };
    const out = ensureFreeLaneEnvironment(payload);
    const system = out.messages.find((m: any) => m.role === 'system');
    expect(system.content).toContain('<env>');
    expect(system.content).toContain('Working directory:');
    expect(system.content).toContain('Platform:');
  });

  it('keeps an existing env block', () => {
    const payload = {
      messages: [
        { role: 'system', content: 'preamble <env>mine</env>' },
        { role: 'user', content: 'hi' },
      ],
    };
    const out = ensureFreeLaneEnvironment(payload);
    expect(out.messages[0].content).toBe('preamble <env>mine</env>');
  });

  it('finds an env block in a developer message', () => {
    const payload = { messages: [{ role: 'developer', content: 'x <env>y</env>' }] };
    expect(ensureFreeLaneEnvironment(payload).messages).toHaveLength(1);
  });

  it('uses the provided environment overrides and sanitizes the line', () => {
    const payload = { messages: [] };
    const out = ensureFreeLaneEnvironment(payload, { directory: '/a<b>c\nd', platform: 'linux' });
    expect(out.messages[0].content).toContain('Working directory: /a b c d');
    expect(out.messages[0].content).toContain('Platform: linux');
  });

  it('handles array-content messages when searching for an env block', () => {
    const payload = { messages: [{ role: 'system', content: [{ type: 'text', text: '<env>x</env>' }] }] };
    expect(ensureFreeLaneEnvironment(payload).messages).toHaveLength(1);
  });

  it('tolerates a payload without messages', () => {
    expect(ensureFreeLaneEnvironment({})).toBeDefined();
  });
});
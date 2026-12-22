import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  createRegistry,
  resetCapabilityRegistry,
  getCapabilityRegistry,
} from '../registry.js';

/**
 * `registry.ts` is the capability registry singleton. It sat at 72.88% branch
 * coverage: the duplicate-registration throw in `register`, the `sortBy`
 * branches ('name' / 'plugin') in `sortCapabilities`, the `maxCapabilities <= 0`
 * early return in `limitCapabilities`, and the tag filter branches were never
 * all exercised.
 *
 * Tests use the isolated `createRegistry()` plus the global singleton via
 * `resetCapabilityRegistry()`.
 */

function makeCapability(overrides: Record<string, unknown> = {}) {
  return {
    id: 'cap-' + Math.random().toString(36).slice(2),
    pluginId: 'test-plugin',
    name: 'Test Capability',
    description: 'A test capability',
    tags: ['test', 'demo'],
    promptGuidelines: ['guideline 1', 'guideline 2'],
    parameters: {
      type: 'object',
      properties: { foo: { type: 'string' }, bar: { type: 'number' } },
      required: ['foo'],
    },
    ...overrides,
  } as never;
}

describe('registry — registration', () => {
  beforeEach(() => resetCapabilityRegistry());

  afterEach(() => resetCapabilityRegistry());

  it('registers and looks up a capability', () => {
    const reg = createRegistry();
    const cap = makeCapability({ id: 'cap-a' });

    reg.register(cap);

    expect(reg.get('cap-a')).toBe(cap);
    expect(reg.has('cap-a')).toBe(true);
    expect(reg.has('ghost')).toBe(false);
  });

  it('throws when registering a duplicate id', () => {
    const reg = createRegistry();
    const cap = makeCapability({ id: 'cap-dup' });

    reg.register(cap);

    expect(() => reg.register(makeCapability({ id: 'cap-dup' }))).toThrow(
      "Capability 'cap-dup' is already registered",
    );
  });

  it('unregisters an existing capability and returns true', () => {
    const reg = createRegistry();
    reg.register(makeCapability({ id: 'cap-del' }));

    expect(reg.unregister('cap-del')).toBe(true);
    expect(reg.get('cap-del')).toBeUndefined();
    expect(reg.has('cap-del')).toBe(false);
  });

  it('returns false when unregistering an unknown id', () => {
    const reg = createRegistry();

    expect(reg.unregister('ghost')).toBe(false);
  });

  it('removes the plugin tracking entry when its last capability is unregistered', () => {
    const reg = createRegistry();
    reg.register(makeCapability({ id: 'cap-p1', pluginId: 'plugin-x' }));
    reg.register(makeCapability({ id: 'cap-p2', pluginId: 'plugin-y' }));

    reg.unregister('cap-p1');
    reg.unregister('cap-p2');

    expect(reg.listByPlugin('plugin-x')).toEqual([]);
    expect(reg.listByPlugin('plugin-y')).toEqual([]);
  });

  it('lists capabilities by plugin', () => {
    const reg = createRegistry();
    reg.register(makeCapability({ id: 'cap-a', pluginId: 'plugin-x' }));
    reg.register(makeCapability({ id: 'cap-b', pluginId: 'plugin-y' }));
    reg.register(makeCapability({ id: 'cap-c', pluginId: 'plugin-x' }));

    const byX = reg.listByPlugin('plugin-x').map((c) => c.id).sort();
    expect(byX).toEqual(['cap-a', 'cap-c']);
    expect(reg.listByPlugin('ghost')).toEqual([]);
  });

  it('lists all capabilities', () => {
    const reg = createRegistry();
    reg.register(makeCapability({ id: 'cap-a' }));
    reg.register(makeCapability({ id: 'cap-b' }));

    expect(reg.listAll().map((c) => c.id).sort()).toEqual(['cap-a', 'cap-b']);
  });

  it('lists capabilities by tag', () => {
    const reg = createRegistry();
    reg.register(makeCapability({ id: 'cap-a', tags: ['alpha'] }));
    reg.register(makeCapability({ id: 'cap-b', tags: ['beta'] }));
    reg.register(makeCapability({ id: 'cap-c', tags: ['alpha', 'beta'] }));

    const byAlpha = reg.listByTag('alpha').map((c) => c.id).sort();
    expect(byAlpha).toEqual(['cap-a', 'cap-c']);
    expect(reg.listByTag('ghost')).toEqual([]);
  });

  it('searches by name, description, id, and tag', () => {
    const reg = createRegistry();
    reg.register(makeCapability({ id: 'cap-auth', name: 'Auth Capability', description: 'login flow' }));
    reg.register(makeCapability({ id: 'cap-db', name: 'DB Capability', description: 'query db' }));

    expect(reg.search('auth').map((c) => c.id)).toEqual(['cap-auth']);
    expect(reg.search('db').map((c) => c.id)).toEqual(['cap-db']);
    expect(reg.search('login').map((c) => c.id)).toEqual(['cap-auth']);
    expect(reg.search('ghost').map((c) => c.id)).toEqual([]);
  });
});

describe('registry — system prompt + filters', () => {
  beforeEach(() => resetCapabilityRegistry());

  afterEach(() => resetCapabilityRegistry());

  it('generates a system prompt section with guidelines and parameters', () => {
    const reg = createRegistry();
    reg.register(
      makeCapability({
        id: 'cap-sp',
        name: 'SP Cap',
        description: 'system prompt cap',
        tags: ['sp'],
      }),
    );

    const prompt = reg.getSystemPromptSection();
    expect(prompt).toContain('## Available Capabilities');
    expect(prompt).toContain('### SP Cap');
    expect(prompt).toContain('ID: `cap-sp`');
    expect(prompt).toContain('system prompt cap');
    expect(prompt).toContain('- guideline 1');
    expect(prompt).toContain('**Parameters:**');
  });

  it('returns empty string when no capabilities match the filter', () => {
    const reg = createRegistry();
    reg.register(makeCapability({ id: 'cap-x', tags: ['a'] }));

    const prompt = reg.getSystemPromptSection({ filterTags: ['ghost'] });
    expect(prompt).toBe('');
  });

  it('filters by include tags', () => {
    const reg = createRegistry();
    reg.register(makeCapability({ id: 'cap-a', tags: ['a'] }));
    reg.register(makeCapability({ id: 'cap-b', tags: ['b'] }));

    const filtered = reg.getSystemPromptSection({ filterTags: ['a'] });
    expect(filtered).toContain('cap-a');
    expect(filtered).not.toContain('cap-b');
  });

  it('excludes by tags', () => {
    const reg = createRegistry();
    reg.register(makeCapability({ id: 'cap-a', tags: ['a'] }));
    reg.register(makeCapability({ id: 'cap-b', tags: ['b'] }));

    const filtered = reg.getSystemPromptSection({ excludeTags: ['a'] });
    expect(filtered).not.toContain('cap-a');
    expect(filtered).toContain('cap-b');
  });

  it('sorts by name', () => {
    const reg = createRegistry();
    reg.register(makeCapability({ id: 'cap-z', name: 'Zebra' }));
    reg.register(makeCapability({ id: 'cap-a', name: 'Alpha' }));

    const sorted = reg.getSystemPromptSection({ sortBy: 'name' });
    expect(sorted.indexOf('### Alpha')).toBeLessThan(sorted.indexOf('### Zebra'));
  });

  it('sorts by plugin', () => {
    const reg = createRegistry();
    reg.register(makeCapability({ id: 'cap-z', pluginId: 'plugin-b', name: 'Zebra' }));
    reg.register(makeCapability({ id: 'cap-a', pluginId: 'plugin-a', name: 'Alpha' }));

    const sorted = reg.getSystemPromptSection({ sortBy: 'plugin' });
    expect(sorted.indexOf('### Alpha')).toBeLessThan(sorted.indexOf('### Zebra'));
  });

  it('limits number of capabilities', () => {
    const reg = createRegistry();
    reg.register(makeCapability({ id: 'cap-a' }));
    reg.register(makeCapability({ id: 'cap-b' }));
    reg.register(makeCapability({ id: 'cap-c' }));

    const limited = reg.getSystemPromptSection({ maxCapabilities: 2 });
    const count = (limited.match(/### /g) ?? []).length;
    expect(count).toBe(2);
  });
});

describe('registry — singleton', () => {
  beforeEach(() => resetCapabilityRegistry());

  afterEach(() => resetCapabilityRegistry());

  it('getCapabilityRegistry returns a singleton', () => {
    const a = getCapabilityRegistry();
    const b = getCapabilityRegistry();
    expect(a).toBe(b);
  });

  it('resetCapabilityRegistry clears the singleton', () => {
    const a = getCapabilityRegistry();
    resetCapabilityRegistry();
    const b = getCapabilityRegistry();
    expect(a).not.toBe(b);
  });
});

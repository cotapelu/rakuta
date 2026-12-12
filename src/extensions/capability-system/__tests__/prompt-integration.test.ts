/**
 * Unit tests for prompt integration: insertion points, slash-command parsing
 * and the discovery capability.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { Type } from 'typebox';
import {
  enhancePromptWithCapabilities,
  getCapabilitiesSection,
  generateSlashCommands,
  parseSlashCommand,
  createCapabilityDiscoveryCapability,
} from '../prompt-integration.js';
import { getCapabilityRegistry } from '../registry.js';

const registry = getCapabilityRegistry();

const fakeCapability = (id: string, tags: string[] = ['test-tag']) => ({
  id,
  name: `Capability ${id}`,
  description: `Description for ${id}`,
  pluginId: 'test-plugin',
  promptSnippet: `{ capability: '${id}' }`,
  promptGuidelines: ['Guideline one', 'Guideline two', 'Guideline three'],
  parameters: Type.Object({}),
  execute: async () => ({ content: [], details: {}, isError: false }),
  tags,
  dependencies: [],
});

let registered: string[] = [];
afterEach(() => {
  for (const id of registered) registry.unregister(id);
  registered = [];
});

const withCapability = (id: string, tags?: string[]) => {
  registry.register(fakeCapability(id, tags) as any);
  registered.push(id);
};

describe('enhancePromptWithCapabilities', () => {
  it('returns the prompt unchanged when there is no section', () => {
    expect(enhancePromptWithCapabilities('just rules')).toBe('just rules');
  });

  it('inserts before the Guidelines section', () => {
    withCapability('test.one');
    const base = 'intro\n\n## Guidelines\n- be good';
    const out = enhancePromptWithCapabilities(base);
    expect(out.indexOf('## Available Capabilities')).toBeLessThan(out.indexOf('## Guidelines'));
    expect(out.startsWith('intro\n\n')).toBe(true);
  });

  it('inserts before the Notes section when there is no Guidelines', () => {
    withCapability('test.one');
    const base = 'intro\n\n## Notes\nremember';
    const out = enhancePromptWithCapabilities(base);
    expect(out.indexOf('## Available Capabilities')).toBeLessThan(out.indexOf('## Notes'));
    expect(out.endsWith('remember')).toBe(true);
  });

  it('appends when neither section exists', () => {
    withCapability('test.one');
    const out = enhancePromptWithCapabilities('intro');
    expect(out.startsWith('intro\n\n')).toBe(true);
    expect(out).toContain('## Available Capabilities');
  });
});

describe('getCapabilitiesSection', () => {
  it('is empty with no capabilities', () => {
    expect(getCapabilitiesSection()).toBe('');
  });

  it('contains the registered capability with its id and guidelines', () => {
    withCapability('test.two', ['test-tag']);
    const section = getCapabilitiesSection();
    expect(section).toContain('Capability test.two');
    expect(section).toContain('ID: `test.two`');
    expect(section).toContain('Guideline one');
    expect(section).toContain('Description for test.two');
  });

  it('honours the tag filter through the options', () => {
    withCapability('test.tagged', ['alpha']);
    withCapability('test.untagged', ['beta']);
    const section = getCapabilitiesSection({ filterTags: ['alpha'] } as any);
    expect(section).toContain('test.tagged');
    expect(section).not.toContain('test.untagged');
  });

  it('excludes tags when asked', () => {
    withCapability('test.kept', ['alpha']);
    withCapability('test.dropped', ['beta']);
    const section = getCapabilitiesSection({ excludeTags: ['beta'] } as any);
    expect(section).toContain('test.kept');
    expect(section).not.toContain('test.dropped');
  });
});

describe('generateSlashCommands', () => {
  it('returns an empty list with no capabilities', () => {
    expect(generateSlashCommands()).toEqual([]);
  });

  it('lists one entry per capability sorted by plugin then short name', () => {
    withCapability('plug.b.zzz');
    withCapability('plug.a.aaa');
    const list = generateSlashCommands('plugin');
    expect(list).toHaveLength(2);
    expect(list[0].command).toBe('/plug.a.aaa');
    expect(list[1].command).toBe('/plug.b.zzz');
    expect(list[0].capabilityId).toBe('plug.a.aaa');
    expect(list[0].description).toContain('Description');
  });

  it('sorts by display name when asked', () => {
    withCapability('plug.a.zzz');
    withCapability('plug.z.aaa');
    // Names are "Capability plug.a.zzz" / "Capability plug.z.aaa": the
    // display-name sort orders by the a/z segment, not the id tail.
    const list = generateSlashCommands('name');
    expect(list.map((entry) => entry.command)).toEqual(['/plug.a.zzz', '/plug.z.aaa']);
  });
});

describe('parseSlashCommand', () => {
  it('rejects input without a leading slash', () => {
    expect(parseSlashCommand('git.status')).toBeNull();
  });

  it('rejects an empty command', () => {
    expect(parseSlashCommand('/')).toBeNull();
    expect(parseSlashCommand('/   ')).toBeNull();
  });

  it('rejects an unsafe capability id', () => {
    expect(parseSlashCommand('/git status; rm -rf')).toBeNull();
  });

  it('resolves a registered capability from spaced words', () => {
    withCapability('git.status');
    expect(parseSlashCommand('/git status')).toBe('git.status');
  });

  it('returns null for an unknown capability', () => {
    withCapability('git.status');
    expect(parseSlashCommand('/nope nothing')).toBeNull();
  });
});

describe('createCapabilityDiscoveryCapability', () => {
  it('carries the system.capabilities identity', () => {
    const capability = createCapabilityDiscoveryCapability();
    expect(capability.id).toBe('system.capabilities');
    expect(capability.tags).toContain('system');
    expect(capability.promptGuidelines.length).toBeGreaterThan(0);
  });

  it('lists capabilities and honours the tag filter in execute', async () => {
    withCapability('test.one', ['alpha']);
    withCapability('test.two', ['beta']);
    const capability = createCapabilityDiscoveryCapability();
    const all = await capability.execute!('call-1', {}, null, undefined, undefined);
    expect(JSON.parse(all.content[0].text)).toHaveLength(2);
    const filtered = await capability.execute!('call-2', { tag: 'alpha' }, null, undefined, undefined);
    const list = JSON.parse(filtered.content[0].text);
    expect(list).toHaveLength(1);
    expect(filtered.details.filter).toBe('alpha');
    expect(filtered.isError).toBe(false);
  });

  it('trims guidelines to the first two entries', async () => {
    withCapability('test.three');
    const capability = createCapabilityDiscoveryCapability();
    const result = await capability.execute!('call-3', {}, null, undefined, undefined);
    const entry = JSON.parse(result.content[0].text).find((item: any) => item.id === 'test.three');
    expect(entry.guidelines).toHaveLength(2);
  });
});
/**
 * Unit tests for the chain model: id minting, normalization, command parsing
 * and the decideLink state machine.
 */

import { describe, it, expect } from 'vitest';
import {
  CHAIN_PREFIX,
  chainId,
  normalizeChains,
  chainByName,
  parseLinkList,
  buildChainEdit,
  parseChainSetLinks,
  evaluateAdd,
  parseChainAdd,
  intersectCapabilities,
  decideLink,
  isAdvanceable,
} from '../chains.js';

describe('chainId', () => {
  it('slugs a simple name', () => {
    expect(chainId('My Chain')).toBe('chain:my-chain');
  });

  it('trims surrounding separators and caps at 48 chars', () => {
    const id = chainId('  --a very long chain name that keeps going well past the cap--  ');
    expect(id.startsWith(CHAIN_PREFIX)).toBe(true);
    expect(id.length - CHAIN_PREFIX.length).toBeLessThanOrEqual(48);
  });

  it('returns an empty string for an empty name', () => {
    expect(chainId('')).toBe('');
    expect(chainId('   ')).toBe('');
    expect(chainId(null as unknown as string)).toBe('');
  });

  it('appends a hash when the name carries non-ASCII characters', () => {
    const id = chainId('Châine');
    expect(id.startsWith(`${CHAIN_PREFIX}ch-ine-`) || id.startsWith(`${CHAIN_PREFIX}ch_ine-`)).toBe(true);
    expect(id).toMatch(/-[0-9a-f]{8}$/);
  });

  it('appends a hash when the name slugs away entirely', () => {
    const id = chainId('???');
    expect(id).toMatch(new RegExp(`^${CHAIN_PREFIX}chain-[0-9a-f]{8}$`));
  });

  it('is stable for the same name', () => {
    expect(chainId('Beta Chain')).toBe(chainId('Beta Chain'));
  });
});

describe('normalizeChains', () => {
  it('returns an empty list for non-array input', () => {
    expect(normalizeChains(null)).toEqual([]);
    expect(normalizeChains({} as unknown as unknown[])).toEqual([]);
  });

  it('normalizes a valid row and defaults the strategy', () => {
    const [chain] = normalizeChains([{ name: 'C', models: ['p/a', 'p/b'] }]);
    expect(chain).toEqual({
      id: 'chain:c',
      name: 'C',
      models: ['p/a', 'p/b'],
      strategy: 'fallback',
      stickyLimit: 1,
      enabled: true,
    });
  });

  it('preserves a stored chain id', () => {
    const [chain] = normalizeChains([{ id: 'chain:keepme', name: 'C', models: ['p/a'] }]);
    expect(chain.id).toBe('chain:keepme');
  });

  it('drops duplicate ids', () => {
    const out = normalizeChains([
      { id: 'chain:x', name: 'A', models: ['p/a'] },
      { id: 'chain:x', name: 'B', models: ['p/b'] },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].name).toBe('A');
  });

  it('drops links that are not provider/model', () => {
    const [chain] = normalizeChains([{ name: 'C', models: ['p/a', 'not-a-link', 'p/b'] }]);
    expect(chain.models).toEqual(['p/a', 'p/b']);
  });

  it('drops a link pointing at the chain itself', () => {
    const id = chainId('Loop');
    const out = normalizeChains([{ name: 'Loop', models: [id, 'p/a'] }]);
    expect(out[0].models).toEqual(['p/a']);
  });

  it('drops chains with no valid links or no id', () => {
    expect(normalizeChains([{ name: '', models: ['p/a'] }])).toEqual([]);
    expect(normalizeChains([{ name: 'C', models: [] }])).toEqual([]);
    expect(normalizeChains([{ name: 'C', models: [null] }])).toEqual([]);
  });

  it('falls back to "fallback" for an unknown strategy', () => {
    const [chain] = normalizeChains([{ name: 'C', models: ['p/a'], strategy: 'nonsense' }]);
    expect(chain.strategy).toBe('fallback');
  });

  it('keeps a known strategy', () => {
    const [chain] = normalizeChains([{ name: 'C', models: ['p/a', 'p/b'], strategy: 'round-robin', stickyLimit: 3 }]);
    expect(chain.strategy).toBe('round-robin');
    expect(chain.stickyLimit).toBe(3);
  });

  it('clamps stickyLimit into 1..16 and rejects junk', () => {
    expect(normalizeChains([{ name: 'C', models: ['p/a'], stickyLimit: 99 }])[0].stickyLimit).toBe(16);
    expect(normalizeChains([{ name: 'C', models: ['p/a'], stickyLimit: 0 }])[0].stickyLimit).toBe(1);
    expect(normalizeChains([{ name: 'C', models: ['p/a'], stickyLimit: 'abc' }])[0].stickyLimit).toBe(1);
    expect(normalizeChains([{ name: 'C', models: ['p/a'], stickyLimit: 2.7 }])[0].stickyLimit).toBe(2);
  });

  it('skips non-object rows', () => {
    const out = normalizeChains(['string', null, 42, { name: 'C', models: ['p/a'] }]);
    expect(out).toHaveLength(1);
  });

  it('honours enabled:false but defaults to enabled', () => {
    expect(normalizeChains([{ name: 'C', models: ['p/a'], enabled: false }])[0].enabled).toBe(false);
    expect(normalizeChains([{ name: 'C', models: ['p/a'], enabled: undefined }])[0].enabled).toBe(true);
  });
});

describe('chainByName', () => {
  const chains = normalizeChains([{ name: 'My Chain', models: ['p/a'] }]);

  it('finds by stored id', () => {
    expect(chainByName(chains, 'chain:my-chain')).toBe(chains[0]);
  });

  it('finds by the id a name would mint', () => {
    expect(chainByName(chains, 'My Chain')).toBe(chains[0]);
  });

  it('finds by display name', () => {
    chains.push({ ...chains[0], id: 'chain:other', name: 'Other' });
    expect(chainByName(chains, 'Other')?.name).toBe('Other');
  });

  it('returns undefined for an empty or unknown name', () => {
    expect(chainByName(chains, '')).toBeUndefined();
    expect(chainByName(chains, 'missing')).toBeUndefined();
  });
});

describe('parseLinkList', () => {
  it('splits on newlines and pipes, drops comments and blanks', () => {
    const out = parseLinkList('# comment\np/a\n\np/b | p/c');
    expect(out).toEqual({ links: ['p/a', 'p/b', 'p/c'] });
  });

  it('reports the first bad link while returning all parsed links', () => {
    const out = parseLinkList('p/a\nbad | p/b');
    expect(out.links).toEqual(['p/a', 'bad', 'p/b']);
    expect(out.bad).toBe('bad');
  });

  it('deduplicates links preserving order', () => {
    expect(parseLinkList('p/a | p/b | p/a').links).toEqual(['p/a', 'p/b']);
  });
});

describe('buildChainEdit', () => {
  const current = normalizeChains([{ name: 'C', models: ['p/a'], strategy: 'pace', stickyLimit: 4 }])[0];

  it('refuses when there is no such chain', () => {
    expect(buildChainEdit({ current: undefined, name: 'X', links: ['p/a'] })).toEqual({ error: 'no such chain' });
  });

  it('accepts an array of links', () => {
    const out = buildChainEdit({ current, links: ['p/x', 'p/y'] });
    expect(out.chain.models).toEqual(['p/x', 'p/y']);
  });

  it('accepts a free-form link string', () => {
    const out = buildChainEdit({ current, links: 'p/x | p/y' });
    expect(out.chain.models).toEqual(['p/x', 'p/y']);
  });

  it('requires at least one link', () => {
    expect(buildChainEdit({ current, links: [] }).error).toBe('the chain needs at least one link');
  });

  it('falls back to fallback on a typo (not the current strategy)', () => {
    expect(buildChainEdit({ current, links: ['p/a'], strategy: 'nope' }).chain.strategy).toBe('fallback');
  });

  it('keeps the current strategy when none is supplied', () => {
    expect(buildChainEdit({ current, links: ['p/a'] }).chain.strategy).toBe('pace');
  });

  it('clamps an integer sticky window into 1..16', () => {
    expect(buildChainEdit({ current, links: ['p/a'], stickyLimit: 99 }).chain.stickyLimit).toBe(16);
    expect(buildChainEdit({ current, links: ['p/a'], stickyLimit: 0 }).chain.stickyLimit).toBe(current.stickyLimit);
    expect(buildChainEdit({ current, links: ['p/a'], stickyLimit: 2.5 }).chain.stickyLimit).toBe(current.stickyLimit);
  });

  it('keeps the current name when none is given', () => {
    expect(buildChainEdit({ current, links: ['p/a'], name: '  ' }).chain.name).toBe('C');
    expect(buildChainEdit({ current, links: ['p/a'], name: 'New' }).chain.name).toBe('New');
  });

  it('preserves id and other fields', () => {
    const out = buildChainEdit({ current, links: ['p/a'] });
    expect(out.chain.id).toBe(current.id);
    expect(out.chain.enabled).toBe(current.enabled);
  });
});

describe('parseChainSetLinks', () => {
  it('parses target and link list', () => {
    expect(parseChainSetLinks('chain:c links p/a | p/b')).toEqual({ target: 'chain:c', models: ['p/a', 'p/b'] });
  });

  it('reports a usage error without the keyword', () => {
    expect(parseChainSetLinks('chain:c').error).toMatch(/^usage: /);
  });

  it('refuses a bad link spelling', () => {
    expect(parseChainSetLinks('c links p/a | bad')?.error).toBe('"bad" is not a provider/model link');
  });
});

describe('evaluateAdd', () => {
  const resolvesAll = () => true;
  const resolvesNone = () => false;

  it('accepts when every link resolves', () => {
    const out = evaluateAdd({ models: ['p/a'] }, resolvesAll);
    expect(out.ok).toBe(true);
    expect(out.dead).toEqual([]);
  });

  it('accepts with dead links named', () => {
    const out = evaluateAdd({ models: ['p/a', 'p/b'] }, (address) => address === 'p/a');
    expect(out.ok).toBe(true);
    expect(out.dead).toEqual(['p/b']);
  });

  it('refuses when nothing resolves', () => {
    const out = evaluateAdd({ models: ['p/a'] }, resolvesNone);
    expect(out.ok).toBe(false);
    expect(out.error).toContain('no link resolves right now');
  });

  it('treats a throwing resolver as a dead link', () => {
    const out = evaluateAdd({ models: ['p/a'] }, () => {
      throw new Error('boom');
    });
    expect(out.ok).toBe(false);
  });

  it('handles a parsed object without models', () => {
    expect(evaluateAdd({}, resolvesAll).error).toContain('no link resolves right now');
  });
});

describe('parseChainAdd', () => {
  it('parses name and links', () => {
    expect(parseChainAdd('C | p/a | p/b')).toEqual({
      name: 'C', models: ['p/a', 'p/b'], strategy: 'fallback', stickyLimit: 1,
    });
  });

  it('parses a trailing strategy', () => {
    expect(parseChainAdd('C | p/a | p/b | round-robin').strategy).toBe('round-robin');
  });

  it('parses a strategy with a sticky window', () => {
    const out = parseChainAdd('C | p/a | p/b | round-robin:3');
    expect(out.stickyLimit).toBe(3);
  });

  it('clamps the sticky window at 16', () => {
    expect(parseChainAdd('C | p/a | p/b | round-robin:99').stickyLimit).toBe(16);
  });

  it('accepts every CHAIN_STRATEGIES member', () => {
    for (const strategy of ['fallback', 'round-robin', 'smart', 'usage', 'pace']) {
      expect(parseChainAdd(`C | p/a | p/b | ${strategy}`).strategy).toBe(strategy);
    }
  });

  it('does not treat a lone link named like a strategy as a strategy', () => {
    // links.length >= 2 is required for the trailing field to be a strategy.
    expect(parseChainAdd('C | p/a')).toEqual({
      name: 'C', models: ['p/a'], strategy: 'fallback', stickyLimit: 1,
    });
  });

  it('requires a name and at least one link', () => {
    expect(parseChainAdd('C')?.error).toMatch(/^usage: /);
    expect(parseChainAdd('C | ')?.error).toMatch(/^usage: /);
  });

  it('refuses a bad link spelling', () => {
    expect(parseChainAdd('C | p/a | bad')?.error).toBe('"bad" is not a provider/model link');
  });

  it('trims empty trailing fields', () => {
    const out = parseChainAdd('C | p/a | p/b |  ');
    expect((out as { models: string[] }).models).toEqual(['p/a', 'p/b']);
  });
});

describe('intersectCapabilities', () => {
  it('returns an empty object for no members', () => {
    expect(intersectCapabilities([])).toEqual({});
  });

  it('intersects input kinds and windows', () => {
    const models = [
      { id: 'a', provider: 'p', input: ['text', 'image'], contextWindow: 200_000, maxTokens: 8_192 },
      { id: 'b', provider: 'p', input: ['text'], contextWindow: 100_000, maxTokens: 4_096 },
    ];
    const out = intersectCapabilities(models);
    expect(out.input).toEqual(['text']);
    expect(out.contextWindow).toBe(100_000);
    expect(out.maxTokens).toBe(4_096);
  });

  it('offers only the levels every member supports', () => {
    const models = [
      { id: 'a', provider: 'p', input: ['text'], thinkingLevelMap: { off: 'off', low: 'low', medium: 'medium', high: 'high' } },
      { id: 'b', provider: 'p', input: ['text'], thinkingLevelMap: { off: 'off', low: 'low', medium: 'medium' } },
    ];
    const out = intersectCapabilities(models);
    expect(out.thinkingLevels).toEqual(['off', 'low', 'medium']);
  });

  it('drops a level only one member supports', () => {
    const models = [
      { id: 'a', provider: 'p', input: ['text'], thinkingLevelMap: { off: 'off', low: 'low' } },
      { id: 'b', provider: 'p', input: ['text'], thinkingLevelMap: { off: 'off', medium: 'medium' } },
    ];
    expect(intersectCapabilities(models).thinkingLevels).toEqual(['off']);
  });

  it('falls back to [off] when no member maps any level', () => {
    const models = [{ id: 'a', provider: 'p', input: ['text'], thinkingLevelMap: { off: null } }];
    expect(intersectCapabilities(models).thinkingLevels).toEqual(['off']);
  });

  it('treats a missing map as off-only', () => {
    const out = intersectCapabilities([{ id: 'a', provider: 'p', input: ['text'] }]);
    expect(out.thinkingLevels).toEqual(['off']);
  });

  it('treats a missing contextWindow as unbounded', () => {
    const out = intersectCapabilities([{ id: 'a', provider: 'p', input: ['text'] }]);
    expect(out.contextWindow).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe('decideLink', () => {
  const members = [
    { id: 'a', provider: 'p1' },
    { id: 'b', provider: 'p1' },
    { id: 'c', provider: 'p2' },
  ];
  const address = (m: { provider: string; id: string }) => `${m.provider}/${m.id}`;

  it('starts a fresh chain at link 0 and records the pick', () => {
    const out = decideLink({ chain: { strategy: 'fallback' }, members, request: { reason: 'user', state: {}, messages: [] } });
    expect(out.index).toBe(0);
    expect(out.state.lastPick).toBe('p1/a');
  });

  it('stays on the answering model for a continuation', () => {
    const out = decideLink({
      chain: { strategy: 'fallback' },
      members,
      request: { reason: 'continuation', previous: { model: members[1] }, state: { index: 0, lastPick: 'p1/b' }, messages: [] },
    });
    expect(out.index).toBe(1);
  });

  it('advances past a dead pick on retry when the answer moved on', () => {
    const out = decideLink({
      chain: { strategy: 'fallback' },
      members,
      request: { reason: 'retry', state: { index: 0, lastPick: 'p1/a', walks: 0 }, messages: [] },
    });
    expect(out.index).toBe(1);
    expect(out.state.walks).toBe(1);
  });

  it('does not advance on a non-advanceable failure (context overflow)', () => {
    const out = decideLink({
      chain: { strategy: 'fallback' },
      members,
      request: {
        reason: 'retry',
        failed: { model: members[0], message: { errorMessage: 'context length exceeded' } },
        state: { index: 0, lastPick: 'p1/a', walks: 0 },
        messages: [],
      },
    });
    expect(out.index).toBe(0);
  });

  it('advances on an advanceable failed model', () => {
    const out = decideLink({
      chain: { strategy: 'fallback' },
      members,
      request: {
        reason: 'retry',
        failed: { model: members[0], message: { errorMessage: '429 FreeUsageLimitError' } },
        state: { index: 0, lastPick: 'p1/a', walks: 0 },
        messages: [],
      },
    });
    expect(out.index).toBe(1);
  });

  it('stops walking when the streak is exhausted', () => {
    // 3 links → at most 2 failures per streak; walks already at the cap.
    const out = decideLink({
      chain: { strategy: 'fallback' },
      members,
      request: { reason: 'retry', state: { index: 0, lastPick: 'p1/a', walks: 2 }, messages: [] },
    });
    expect(out.index).toBe(0);
  });

  it('resets the streak when the last pick answered', () => {
    const out = decideLink({
      chain: { strategy: 'fallback' },
      members,
      request: { reason: 'user', previous: { model: members[0] }, state: { index: 1, lastPick: 'p1/a', walks: 5 }, messages: [] },
    });
    expect(out.state.walks).toBe(0);
  });

  it('counts per-address failures and skips links above the threshold', () => {
    const out = decideLink({
      chain: { strategy: 'fallback' },
      members,
      request: { reason: 'user', state: { failures: { 'p1/a': 3 } }, messages: [] },
    });
    expect(out.index).toBe(1);
  });

  it('rotates round-robin after the sticky window', () => {
    const chain = { strategy: 'round-robin', stickyLimit: 2 };
    const first = decideLink({ chain, members, request: { reason: 'user', state: {}, messages: [] } });
    expect(first.index).toBe(0);
    // previous answers lastPick, so the chain does not treat the pick as dead
    // (a user turn with a dead pick advances before any strategy runs).
    const keepAlive = (state: { lastPick: string }) => ({ previous: { model: members.find((m) => `${m.provider}/${m.id}` === state.lastPick) }, state, reason: 'user', messages: [] });
    const second = decideLink({ chain, members, request: keepAlive(first.state) });
    expect(second.index).toBe(0); // still inside the sticky window
    const third = decideLink({ chain, members, request: keepAlive(second.state) });
    expect(third.index).toBe(1); // window full → advance the cursor
  });

  it('wraps the round-robin cursor', () => {
    const chain = { strategy: 'round-robin', stickyLimit: 1 };
    const keepAlive = (state: { lastPick: string }) => ({ previous: { model: members.find((m) => `${m.provider}/${m.id}` === state.lastPick) }, state, reason: 'user', messages: [] });
    const one = decideLink({ chain, members, request: { reason: 'user', state: {}, messages: [] } });
    const two = decideLink({ chain, members, request: keepAlive(one.state) });
    const three = decideLink({ chain, members, request: keepAlive(two.state) });
    expect([one.index, two.index, three.index]).toEqual([0, 1, 2]);
    const four = decideLink({ chain, members, request: keepAlive(three.state) });
    expect(four.index).toBe(0);
  });

  it('picks the least-used link for the usage strategy', () => {
    const out = decideLink({
      chain: { strategy: 'usage' },
      members,
      request: { reason: 'user', usage: { 'p1/a': 10, 'p1/b': 1, 'p2/c': 5 }, state: {}, messages: [] },
    });
    expect(out.index).toBe(1);
  });

  it('keeps the index inside the chain when state is nonsense', () => {
    const out = decideLink({
      chain: { strategy: 'fallback' },
      members,
      request: { reason: 'user', state: { index: 99 }, messages: [] },
    });
    expect(out.index).toBe(0); // 99 % 3 === 0
  });

  it('reads the previous answer from the transcript when request.previous is absent', () => {
    const messages = [
      { role: 'assistant', provider: 'p1', model: 'a', stopReason: 'stop' },
      { role: 'assistant', provider: 'p2', model: 'c', stopReason: 'stop' },
    ];
    const out = decideLink({
      chain: { strategy: 'fallback' },
      members,
      request: { reason: 'continuation', state: { lastPick: 'p1/c' }, messages },
    });
    // previousAddress resolves to p2/c from the transcript, so continuation stays on it.
    expect(out.index).toBe(2);
  });

  it('ignores errored assistant messages in the transcript', () => {
    const messages = [
      { role: 'assistant', provider: 'p1', model: 'a', stopReason: 'stop' },
      { role: 'assistant', provider: 'p1', model: 'b', stopReason: 'error' },
    ];
    const out = decideLink({
      chain: { strategy: 'fallback' },
      members,
      request: { reason: 'continuation', state: { lastPick: 'x/y' }, messages },
    });
    expect(out.index).toBe(0); // p1/a from the transcript
  });

  it('advances the smart strategy past a dead pick like fallback', () => {
    const out = decideLink({
      chain: { strategy: 'smart' },
      members,
      request: { reason: 'user', previous: { model: members[0] }, state: { index: 0, lastPick: 'p1/a', walks: 1 }, messages: [] },
    });
    // previous answered → streak reset → smart pick with no quota data → index 0
    expect(out.index).toBe(0);
  });
});

describe('isAdvanceable', () => {
  it('treats a missing or malformed message as non-advanceable', () => {
    expect(isAdvanceable(undefined)).toBe(false);
    expect(isAdvanceable('boom')).toBe(false);
  });

  it('treats an abort as non-advanceable', () => {
    expect(isAdvanceable({ stopReason: 'aborted', errorMessage: '429' })).toBe(false);
  });

  it('treats context-overflow wording as non-advanceable', () => {
    expect(isAdvanceable({ errorMessage: 'context length exceeded' })).toBe(false);
    expect(isAdvanceable({ errorMessage: 'maximum context length exceeded for this model' })).toBe(false);
    expect(isAdvanceable({ errorMessage: 'the context window overflowed' })).toBe(false);
  });

  it('treats quota, region and transport failures as advanceable', () => {
    expect(isAdvanceable({ errorMessage: '429 FreeUsageLimitError' })).toBe(true);
    expect(isAdvanceable({ errorMessage: 'HTTP 500' })).toBe(true);
    expect(isAdvanceable({ errorMessage: '' })).toBe(true);
  });
});

describe('address helper parity', () => {
  it('addresses members as provider/id', () => {
    const m = { id: 'c', provider: 'p2' };
    expect(`${m.provider}/${m.id}`).toBe('p2/c');
  });
});
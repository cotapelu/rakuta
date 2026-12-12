/**
 * Unit tests for the lane catalogs: effort mapping, id shaping, row mapping,
 * the offline snapshots and the Kilo roster.
 */

import { describe, it, expect } from 'vitest';
import {
  OPENECODE_BASE,
  OPENECODE_LISTING,
  OPENECODE_CHAT_BASE,
  KILO_BASE,
  KILO_LISTING,
  effortMap,
  kiloEffortMap,
  safeId,
  isOpencodeFreeId,
  opencodeModel,
  kiloModel,
  staticUpstreamIds,
  staticOpencodeModels,
  staticKiloModels,
  upstreamIdMap,
  createKiloRoster,
} from '../catalog.js';

describe('endpoints', () => {
  it('strips trailing slashes from the env overrides', () => {
    for (const base of [OPENECODE_BASE, KILO_BASE, OPENECODE_CHAT_BASE]) {
      expect(base.endsWith('/')).toBe(false);
    }
    expect(OPENECODE_LISTING).toBe(`${OPENECODE_BASE}/inference/v1/models`);
    expect(KILO_LISTING).toBe(`${KILO_BASE}/models`);
  });
});

describe('effortMap', () => {
  it('maps declared rungs to themselves and nulls the rest', () => {
    const map = effortMap(['low', 'high']);
    expect(map.low).toBe('low');
    expect(map.high).toBe('high');
    expect(map.medium).toBeNull();
    expect(map.off).toBeNull();
  });

  it('lets xhigh ride max and max ride xhigh', () => {
    expect(effortMap(['max']).xhigh).toBe('max');
    expect(effortMap(['xhigh']).max).toBe('xhigh');
  });

  it('maps off from none or disabled', () => {
    expect(effortMap(['none']).off).toBe('none');
    expect(effortMap(['disabled']).off).toBe('none');
    expect(effortMap(['low']).off).toBeNull();
  });

  it('handles an empty or missing menu', () => {
    expect(effortMap([]).off).toBeNull();
    expect(effortMap(undefined).low).toBeNull();
  });
});

describe('kiloEffortMap', () => {
  it('returns undefined when the row declares no reasoning parameter', () => {
    expect(kiloEffortMap({ id: 'x', supported_parameters: ['temperature'] })).toBeUndefined();
    expect(kiloEffortMap({})).toBeUndefined();
  });

  it('offers off for a standard row', () => {
    expect(kiloEffortMap({ id: 'acme/model', supported_parameters: ['reasoning'] }).off).toBe('off');
  });

  it('refuses off for mandatory-thinking families', () => {
    for (const id of ['stepfun/model', 'liquid/model', 'thinkingmachines/inkling']) {
      expect(kiloEffortMap({ id, supported_parameters: ['reasoning'] }).off).toBeNull();
    }
  });

  it('refuses off for the auto-routers', () => {
    expect(kiloEffortMap({ id: 'kilo-auto/free', supported_parameters: ['reasoning'] }).off).toBeNull();
    expect(kiloEffortMap({ id: 'openrouter/free', supported_parameters: ['reasoning'] }).off).toBeNull();
  });

  it('always nulls the rungs the gateway does not speak', () => {
    const map = kiloEffortMap({ id: 'x/y', supported_parameters: ['reasoning'] })!;
    expect(map.minimal).toBeNull();
    expect(map.xhigh).toBeNull();
    expect(map.max).toBeNull();
  });
});

describe('safeId', () => {
  it('replaces pi separators with dashes', () => {
    expect(safeId('kilo-auto/free')).toBe('kilo-auto-free');
    expect(safeId('reflection/beam:free')).toBe('reflection-beam-free');
  });
});

describe('isOpencodeFreeId', () => {
  it('accepts the always-free ids', () => {
    expect(isOpencodeFreeId('union-alpha')).toBe(true);
    expect(isOpencodeFreeId('big-pickle')).toBe(true);
  });

  it('accepts -free, _free and free segments', () => {
    expect(isOpencodeFreeId('beam-free')).toBe(true);
    expect(isOpencodeFreeId('some_free_id')).toBe(true);
    expect(isOpencodeFreeId('free-thing')).toBe(true);
  });

  it('rejects paid ids', () => {
    expect(isOpencodeFreeId('paid-model')).toBe(false);
    expect(isOpencodeFreeId('freedom')).toBe(false);
  });
});

describe('opencodeModel', () => {
  const row = (overrides: Record<string, unknown> = {}) => ({
    id: 'beam-free',
    name: 'Beam Free',
    api: { 'chat-completions': {} },
    ...overrides,
  });

  it('rejects a non-free row', () => {
    expect(opencodeModel(row({ id: 'paid' }))).toBeNull();
  });

  it('rejects a row without a chat-completions api block', () => {
    expect(opencodeModel(row({ api: {} }))).toBeNull();
    expect(opencodeModel(row({ api: { 'responses': {} } }))).toBeNull();
  });

  it('maps the override capacities over the listing limit', () => {
    // pulse-alpha-free carries a per-id override with an efforts menu.
    const model = opencodeModel(row({ id: 'pulse-alpha-free', limit: { context: 1000, output: 100 } }))!;
    expect(model.contextWindow).toBe(1048576);
    expect(model.maxTokens).toBe(131072);
    expect(model.reasoning).toBe(true);
    expect(model.thinkingLevelMap).toBeDefined();
  });

  it('falls to the defaults for an unknown free id', () => {
    // beam-free has no per-id override and matches no family rule.
    const model = opencodeModel(row())!;
    expect(model.contextWindow).toBe(131072);
    expect(model.maxTokens).toBe(32768);
    expect(model.reasoning).toBe(false);
    expect(model.thinkingLevelMap).toBeUndefined();
  });

  it('accepts a vl segment as vision for a non-vision family', () => {
    const model = opencodeModel(row({ id: 'nemotron-vl-free' }))!;
    expect(model.input).toEqual(['text', 'image']);
  });

  it('falls back to the family capabilities then the defaults', () => {
    expect(opencodeModel(row({ id: 'deepseek-x-free' }))!.contextWindow).toBe(128000);
    expect(opencodeModel(row({ id: 'unknown-free' }))!.contextWindow).toBe(131072);
  });

  it('inherits vision from the listing modalities when the override says none', () => {
    const model = opencodeModel(row({ id: 'longcat-2.5-preview-free', modalities: { input: ['text', 'image/png'] } }))!;
    expect(model.input).toEqual(['text', 'image']);
  });

  it('keeps the wire base_url when the row declares one', () => {
    const model = opencodeModel(row({ api: { 'chat-completions': { base_url: 'https://up/x' } } }))!;
    expect(model.baseUrl).toBe('https://up/x');
  });

  it('uses the declared efforts menu when present', () => {
    const model = opencodeModel(row({ capabilities: { reasoning: { effort: ['low', 'high'] } } }))!;
    expect(model.thinkingLevelMap.low).toBe('low');
  });

  it('is free of cost fields', () => {
    const model = opencodeModel(row())!;
    expect(model.cost).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  });
});

describe('kiloModel', () => {
  const row = (overrides: Record<string, unknown> = {}) => ({
    id: 'acme/model:free',
    isFree: true,
    name: 'Acme',
    ...overrides,
  });

  it('rejects non-free, empty or malformed rows', () => {
    expect(kiloModel(row({ isFree: false }))).toBeNull();
    expect(kiloModel(row({ id: '  ' }))).toBeNull();
    expect(kiloModel(null)).toBeNull();
  });

  it('maps the wire id safe and carries the compat flags', () => {
    const model = kiloModel(row())!;
    expect(model.id).toBe('acme-model-free');
    expect(model.compat).toEqual({ supportsStore: false, maxTokensField: 'max_tokens' });
  });

  it('reads vision from the architecture', () => {
    expect(kiloModel(row({ architecture: { input_modalities: ['image', 'text'] } }))!.input).toEqual(['text', 'image']);
    expect(kiloModel(row())!.input).toEqual(['text']);
  });

  it('falls back to the listing limits', () => {
    const model = kiloModel(row({ context_length: 1234, top_provider: { max_completion_tokens: 4321 } }))!;
    expect(model.contextWindow).toBe(1234);
    expect(model.maxTokens).toBe(4321);
    expect(kiloModel(row())!.contextWindow).toBe(200000);
    expect(kiloModel(row())!.maxTokens).toBe(32000);
  });

  it('carries a thinking map only when reasoning is declared', () => {
    expect(kiloModel(row({ supported_parameters: ['reasoning'] }))!.thinkingLevelMap).toBeDefined();
    expect(kiloModel(row())!.thinkingLevelMap).toBeUndefined();
  });
});

describe('static snapshots', () => {
  it('maps the offline wire ids', () => {
    const map = staticUpstreamIds();
    expect(map.get('reflection-beam-free')).toBe('reflection/beam-free');
    expect(map.size).toBeGreaterThan(10);
  });

  it('emits opencode snapshot rows in the chat-model shape', () => {
    const models = staticOpencodeModels();
    const beam = models.find((m) => m.id === 'beam-free')!;
    expect(beam.reasoning).toBe(true);
    expect(beam.thinkingLevelMap).toBeDefined();
    expect(models.find((m) => m.id === 'big-pickle')!.reasoning).toBe(false);
  });

  it('emits kilo snapshot rows with thinking off nulled for canDisable rows', () => {
    const models = staticKiloModels();
    const router = models.find((m) => m.id === 'kilo-auto-free')!;
    expect(router.thinkingLevelMap.off).toBeNull();
    expect(models.find((m) => m.id === 'reflection-beam-free')!.thinkingLevelMap.off).toBe('off');
  });
});

describe('upstreamIdMap', () => {
  it('skips rows the mapper rejects', () => {
    const map = upstreamIdMap([{ id: 'a/b:free' }, { id: 'paid' }], (row) => (row.id === 'a/b:free' ? { id: 'a-b-free' } : null));
    expect(map.get('a-b-free')).toBe('a/b:free');
    expect(map.size).toBe(1);
  });
});

describe('createKiloRoster', () => {
  const liveRow = (id: string) => ({ id, isFree: true, name: id });

  it('serves the snapshot before any listing answers', () => {
    const roster = createKiloRoster();
    expect(roster.models()).toHaveLength(staticKiloModels().length);
    expect(roster.wireId('reflection-beam-free')).toBe('reflection/beam-free');
  });

  it('keeps a wire id safe on the fallback path', () => {
    const roster = createKiloRoster();
    expect(roster.wireId('never-seen')).toBe('never-seen');
  });

  it('accepts a live listing and learns its wire ids', () => {
    const roster = createKiloRoster();
    const models = roster.accept([liveRow('vendor/model:free')]);
    expect(models).toHaveLength(1);
    expect(roster.models()).toHaveLength(1);
    expect(roster.wireId('vendor-model-free')).toBe('vendor/model:free');
  });

  it('degrades an empty free slice like a failure', () => {
    const roster = createKiloRoster();
    roster.accept([liveRow('vendor/model:free')]);
    const models = roster.accept([]);
    expect(models).toHaveLength(staticKiloModels().length);
    expect(roster.models()).toHaveLength(staticKiloModels().length);
  });

  it('keeps the last live roster when a refresh learns nothing', () => {
    const roster = createKiloRoster();
    roster.accept([liveRow('vendor/model:free')]);
    expect(roster.degrade()).toHaveLength(1);
  });

  it('never unlearns a wire id after a degrade', () => {
    const roster = createKiloRoster();
    roster.accept([liveRow('vendor/model:free')]);
    roster.degrade();
    expect(roster.wireId('vendor-model-free')).toBe('vendor/model:free');
  });
});
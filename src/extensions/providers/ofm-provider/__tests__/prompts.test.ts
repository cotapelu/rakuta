/**
 * Unit tests for the prompt families (caveman / ponytail).
 */

import { describe, it, expect } from 'vitest';
import {
  CAVEMAN_LEVELS,
  PONYTAIL_LEVELS,
  OFF,
  cavemanPrompt,
  ponytailPrompt,
  activePrompts,
} from '../token-saver/prompts.js';

describe('levels', () => {
  it('lists every caveman rung with off first', () => {
    expect(CAVEMAN_LEVELS[0]).toBe(OFF);
    expect(CAVEMAN_LEVELS).toContain('wenyan-lite');
    expect(CAVEMAN_LEVELS).toHaveLength(7);
  });

  it('lists every ponytail rung with off first', () => {
    expect(PONYTAIL_LEVELS[0]).toBe(OFF);
    expect(PONYTAIL_LEVELS).toEqual(['off', 'lite', 'full', 'ultra']);
  });
});

describe('cavemanPrompt', () => {
  it('returns null for off, missing or unknown levels', () => {
    expect(cavemanPrompt(OFF)).toBeNull();
    expect(cavemanPrompt(undefined)).toBeNull();
    expect(cavemanPrompt('nonsense')).toBeNull();
    expect(cavemanPrompt(42 as unknown as string)).toBeNull();
  });

  it('returns text for every real level', () => {
    for (const level of CAVEMAN_LEVELS) {
      if (level === OFF) continue;
      const prompt = cavemanPrompt(level);
      expect(prompt).toBeTypeOf('string');
      expect(prompt!.length).toBeGreaterThan(50);
    }
  });

  it('carries the shared safety boundaries at every level', () => {
    for (const level of CAVEMAN_LEVELS) {
      if (level === OFF) continue;
      const prompt = cavemanPrompt(level)!;
      expect(prompt).toContain('Code blocks, file paths, commands, errors, URLs: keep exact');
    }
  });

  it('escalates terseness with the level', () => {
    const lite = cavemanPrompt('lite')!;
    const ultra = cavemanPrompt('ultra')!;
    expect(lite).not.toBe(ultra);
  });
});

describe('ponytailPrompt', () => {
  it('returns null for off, missing or unknown levels', () => {
    expect(ponytailPrompt(OFF)).toBeNull();
    expect(ponytailPrompt(undefined)).toBeNull();
    expect(ponytailPrompt('nonsense')).toBeNull();
  });

  it('returns text for every real level', () => {
    for (const level of PONYTAIL_LEVELS) {
      if (level === OFF) continue;
      expect(ponytailPrompt(level)).toBeTypeOf('string');
    }
  });
});

describe('activePrompts', () => {
  it('returns nothing when both families are off', () => {
    expect(activePrompts({ caveman: 'off', ponytail: 'off' })).toEqual([]);
    expect(activePrompts({})).toEqual([]);
  });

  it('lists caveman before ponytail', () => {
    const active = activePrompts({ caveman: 'full', ponytail: 'lite' });
    expect(active.map((entry) => entry.id)).toEqual(['caveman', 'ponytail']);
    expect(active[0].level).toBe('full');
  });

  it('includes a lone family', () => {
    expect(activePrompts({ ponytail: 'lite' }).map((e) => e.id)).toEqual(['ponytail']);
    expect(activePrompts({ caveman: 'lite' }).map((e) => e.id)).toEqual(['caveman']);
  });

  it('ignores unknown levels', () => {
    expect(activePrompts({ caveman: 'typo', ponytail: 'typo' })).toEqual([]);
  });
});
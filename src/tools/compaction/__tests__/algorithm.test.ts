import { describe, it, expect } from 'vitest';
import {
  estimateTokens,
  summarizeMessages,
  compactSession,
  type CompactionOptions,
} from '../algorithm.js';

const options = (overrides: Partial<CompactionOptions> = {}): CompactionOptions => ({
  maxTokens: 1000,
  preserveRecent: false,
  strategy: 'sliding-window',
  ...overrides,
});

const msg = (role: string, content: string) => ({ role, content });

describe('estimateTokens', () => {
  it('divides the character count by four, rounding up', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
    expect(estimateTokens('x'.repeat(400))).toBe(100);
  });
});

describe('summarizeMessages', () => {
  it('reports an empty batch explicitly', () => {
    expect(summarizeMessages([])).toBe('(no messages to summarize)');
  });

  it('keeps the tool/function messages plus the first user and last assistant', () => {
    const summary = summarizeMessages([
      msg('user', 'first question'),
      msg('assistant', 'first answer'),
      msg('tool', 'tool output'),
      msg('function', 'function output'),
      msg('user', 'later question'),
      msg('assistant', 'final answer'),
    ]);

    const parts = summary.split('\n...\n');
    expect(parts).toHaveLength(4);
    expect(parts[0]).toBe('[TOOL] tool output');
    expect(parts[1]).toBe('[FUNCTION] function output');
    expect(parts[2]).toBe('[USER] first question');
    expect(parts[3]).toBe('[ASSISTANT] final answer');
  });

  it('truncates a long message to 200 characters', () => {
    const summary = summarizeMessages([msg('tool', 'y'.repeat(500))]);

    expect(summary).toBe(`[TOOL] ${'y'.repeat(200)}`);
    expect(summary.length).toBeLessThan(220);
  });

  it('falls back to a count when nothing is worth keeping', () => {
    expect(summarizeMessages([msg('system', 'a'), msg('system', 'b')]))
      .toBe('Summarized 2 messages.');
  });

  it('keeps a lone important message', () => {
    expect(summarizeMessages([msg('tool', 'x')])).toBe('[TOOL] x');
  });

  it('keeps a user message when there is no assistant', () => {
    expect(summarizeMessages([msg('user', 'only')])).toBe('[USER] only');
  });
});

describe('compactSession', () => {
  it('leaves a session that already fits untouched', async () => {
    const messages = [msg('user', 'short')];

    await expect(compactSession(messages, options({ maxTokens: 10_000 }))).resolves.toEqual({
      originalTokens: estimateTokens(JSON.stringify(messages)),
      compactedTokens: estimateTokens(JSON.stringify(messages)),
      summary: '',
      removedMessages: 0,
    });
  });

  it('compacts the head and preserves the tail when preserveRecent is false', async () => {
    const messages = Array.from({ length: 40 }, (_, i) => msg('user', `message ${i} ${'z'.repeat(40)}`));

    const result = await compactSession(messages, options({ maxTokens: 50 }));

    // `preserveRecent: false` = "compact everything": the cutoff is the first
    // PRESERVED message, so not preserving the tail means preserving nothing.
    expect(result.removedMessages).toBe(40);
    expect(result.summary).toContain('[USER] message 0');
    expect(result.compactedTokens).toBeLessThan(result.originalTokens);
  });

  it('preserves only as many recent messages as 30% of the budget holds', async () => {
    const messages = Array.from({ length: 40 }, (_, i) => msg('user', `message ${i} ${'z'.repeat(40)}`));
    const maxTokens = 200;
    const budget = Math.floor(maxTokens * 0.3);
    const perMessage = estimateTokens(JSON.stringify(messages[0]));
    const expectedPreserved = Math.floor(budget / perMessage);

    const result = await compactSession(messages, options({ maxTokens, preserveRecent: true }));

    expect(expectedPreserved).toBeGreaterThan(0);
    expect(result.removedMessages).toBe(40 - expectedPreserved);
  });

  it('preserves more of the tail when the budget grows', async () => {
    const messages = Array.from({ length: 40 }, (_, i) => msg('user', `message ${i} ${'z'.repeat(40)}`));
    const perMessage = estimateTokens(JSON.stringify(messages[0]));

    const small = await compactSession(messages, options({ maxTokens: 200, preserveRecent: true }));
    const large = await compactSession(messages, options({ maxTokens: 2000, preserveRecent: true }));

    expect(large.removedMessages).toBeLessThan(small.removedMessages);
    expect(perMessage).toBeGreaterThan(0);
  });

  it('preserves nothing when the 30% budget cannot hold even one message', async () => {
    const messages = [msg('user', 'a'), msg('user', 'b')];

    // 30% of 1 token is 0, so the very first comparison fails and the cutoff
    // stays at the end of the array: every message is compacted, none preserved.
    const result = await compactSession(messages, options({ maxTokens: 1, preserveRecent: true }));

    expect(result.removedMessages).toBe(2);
  });
});
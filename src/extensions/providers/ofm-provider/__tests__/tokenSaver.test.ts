/**
 * Unit tests for the request-side token saver: the size gates, the safe apply,
 * shape autodetection and the per-wire walkers.
 */

import { describe, it, expect, vi } from 'vitest';
import { compressText, compressRequest, describeSavings } from '../token-saver/index.js';
import { autoDetectFilter } from '../token-saver/autodetect.js';
import { safeApply } from '../token-saver/applyFilter.js';
import { MIN_COMPRESS_SIZE, RAW_CAP } from '../token-saver/constants.js';

const stats = () => ({ enabled: true, bytesBefore: 0, bytesAfter: 0, saved: 0, hits: [] as Array<{ shape: string; filter: string; saved: number }> });

/**
 * A blob big enough to pass the 500-byte minimum gate in a recognisable
 * shape: many matches in a few files, so the per-file headers are amortised
 * and the compaction shrinks the blob.
 */
const grepBlob = () => Array.from({ length: 30 }, (_, i) => {
  const file = ['alpha', 'beta', 'gamma'][i % 3];
  return `src/some/deep/path/${file}.ts:${i + 1}:const matchValue${i} = compute(${i})`;
}).join('\n');

describe('compressText', () => {
  it('leaves a blob under the minimum alone', () => {
    const s = stats();
    expect(compressText('small', s, 'chat')).toBe('small');
    expect(s.bytesBefore).toBe(5);
    expect(s.bytesAfter).toBe(5);
    expect(s.hits).toHaveLength(0);
  });

  it('leaves an unrecognised blob alone', () => {
    const s = stats();
    // One shapeless line long enough to clear the minimum: no filter fits it.
    const text = `a\nb${'x'.repeat(MIN_COMPRESS_SIZE + 10)}`;
    expect(compressText(text, s, 'chat')).toBe(text);
    expect(s.hits).toHaveLength(0);
  });

  it('compacts a recognisable blob and records the hit', () => {
    const s = stats();
    const out = compressText(grepBlob(), s, 'chat');
    expect(out.length).toBeLessThan(grepBlob().length);
    expect(s.hits).toHaveLength(1);
    expect(s.hits[0].filter).toBe('grep');
    expect(s.hits[0].saved).toBeGreaterThan(0);
    expect(s.bytesBefore - s.bytesAfter).toBe(s.hits[0].saved);
  });

  it('keeps the original when the filter answer is not smaller', () => {
    const s = stats();
    // A duplicate-free blob hits the dedup-log fallback, whose output is the
    // same length as its input — the growth guard keeps the original.
    const text = Array.from({ length: 30 }, (_, i) => `unique prose line number ${i} with filler`).join('\n');
    expect(text.length).toBeGreaterThanOrEqual(MIN_COMPRESS_SIZE);
    expect(compressText(text, s, 'chat')).toBe(text);
    expect(s.bytesAfter).toBe(s.bytesBefore);
    expect(s.hits).toHaveLength(0);
  });

  it('treats the raw cap as a passthrough', () => {
    const s = stats();
    const text = 'a'.repeat(RAW_CAP - 1) + '\n' + grepBlob();
    expect(compressText(text, s, 'chat')).toBe(text);
    expect(s.hits).toHaveLength(0);
  });
});

describe('safeApply', () => {
  it('returns the text when the filter throws', () => {
    // Cycle 38: the extension logger writes to stderr; spying on console.warn
    // pinned the removed echo. Assert through the stderr stream instead.
    const warn = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const boom = Object.assign(() => { throw new Error('filter panicked'); }, { filterName: 'boom' });
    expect(safeApply(boom, 'raw')).toBe('raw');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("filter 'boom' panicked"));
    warn.mockRestore();
  });

  it('returns the text when the filter answers a non-string', () => {
    // Cycle 38: the extension logger writes to stderr; spying on console.warn
    // pinned the removed echo. Assert through the stderr stream instead.
    const warn = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const weird = (() => undefined) as unknown as (input: string) => string;
    expect(safeApply(weird, 'raw')).toBe('raw');
    warn.mockRestore();
  });

  it('returns the text for a non-function filter', () => {
    expect(safeApply('nope' as unknown as (input: string) => string, 'raw')).toBe('raw');
  });

  it('returns the filter output when it is a string', () => {
    const up = Object.assign((input: string) => input.toUpperCase(), { filterName: 'up' });
    expect(safeApply(up, 'raw')).toBe('RAW');
  });
});

describe('autoDetectFilter', () => {
  const nameOf = (text: string) => autoDetectFilter(text)?.filterName ?? null;

  it('prefers git log over everything', () => {
    expect(nameOf('commit 1234567890abcdef1234567890abcdef12345678\nAuthor: a <a@b.c>')).toBe('git-log');
  });

  it('detects git diff by header and by hunk', () => {
    expect(nameOf('diff --git a/f b/f\n--- a/f\n+++ b/f')).toBe('git-diff');
    expect(nameOf('@@ -1,2 +1,2 @@\n-a\n+b')).toBe('git-diff');
  });

  it('detects long-form git status', () => {
    expect(nameOf('On branch main\nChanges to be committed:')).toBe('git-status');
  });

  it('detects build output before the porcelain heuristic', () => {
    expect(nameOf('   Compiling serde v1.0.0\nadded 42 packages')).toBe('build-output');
  });

  it('detects porcelain status by density', () => {
    const rows = Array.from({ length: 5 }, (_, i) => `M  file${i}.ts`).join('\n');
    expect(nameOf(rows)).toBe('git-status');
  });

  it('does not read two-column indentation as porcelain', () => {
    const rows = Array.from({ length: 5 }, (_, i) => `    indented ${i}`).join('\n');
    expect(nameOf(rows)).toBe('dedup-log');
  });

  it('requires a full-output grep match, refusing a mixed blob', () => {
    expect(nameOf(grepBlob())).toBe('grep');
    const mixed = ['src/a.ts:1:hit', 'a plausible prose timestamp 12:30'].join('\n');
    expect(nameOf(mixed)).toBeNull();
  });

  it('detects find when every line is path-like', () => {
    const paths = Array.from({ length: 4 }, (_, i) => `src/dir/file${i}.ts`).join('\n');
    expect(nameOf(paths)).toBe('find');
  });

  it('detects tree glyphs', () => {
    expect(nameOf('.\n├── src\n└── b.ts')).toBe('tree');
  });

  it('detects ls from the total header and from row density', () => {
    expect(nameOf('total 8\n-rw-r--r-- 1 u g 10 Jan 1 2024 a.ts')).toBe('ls');
    const rows = Array.from({ length: 3 }, (_, i) => `-rw-r--r-- 1 u g 10 Jan 1 2024 f${i}.ts`).join('\n');
    expect(nameOf(rows)).toBe('ls');
  });

  it('detects the cursor search-list header', () => {
    expect(nameOf("Result of search in 'src' (total 2 files):\n- a\n- b")).toBe('search-list');
  });

  it('detects a dense numbered dump', () => {
    // 250 lines of minimal width land inside the 1024-char detect window.
    const lines = Array.from({ length: 250 }, () => '1|c').join('\n');
    expect(nameOf(lines)).toBe('read-numbered');
  });

  it('detects a real-size numbered dump (N-92 fixed)', () => {
    // The gate counts the whole blob, so a dump whose 250 lines exceed the
    // 1024-char detect window is still recognised as a numbered dump.
    const lines = Array.from({ length: 260 }, (_, i) => `${i + 1}|const x${i} = ${i}`).join('\n');
    expect(nameOf(lines)).toBe('read-numbered');
  });

  it('compacts a numbered dump (was a dedup-log no-op before N-92)', () => {
    const s = stats();
    const text = Array.from({ length: 260 }, (_, i) => `${i + 1}|const value${i} = compute(${i})`).join('\n');
    const out = compressText(text, s, 'chat');
    expect(out.length).toBeLessThan(text.length);
    expect(s.hits).toHaveLength(1);
    expect(s.hits[0].filter).toBe('read-numbered');
  });

  it('falls back to dedup log then smart truncate', () => {
    expect(nameOf(Array.from({ length: 6 }, (_, i) => `noise ${i}`).join('\n'))).toBe('dedup-log');
    // dedup-log needs >=5 non-empty lines; a mostly-blank long blob skips it.
    const mostlyBlank = ['prose one', 'prose two', 'prose three', 'prose four',
      ...Array.from({ length: 256 }, () => '   ')].join('\n');
    expect(mostlyBlank.split('\n').length).toBeGreaterThanOrEqual(250);
    expect(nameOf(mostlyBlank)).toBe('smart-truncate');
  });

  it('returns null for a shapeless short blob', () => {
    expect(autoDetectFilter('hi')).toBeNull();
    expect(autoDetectFilter('')).toBeNull();
  });

  it('only inspects the detection window', () => {
    const head = `commit ${'a'.repeat(40)}`;
    const text = `${head}\n${'x'.repeat(2000)}\ncommit ${'b'.repeat(40)}`;
    // The second commit header is outside the window; the first is inside.
    expect(nameOf(text)).toBe('git-log');
  });
});

describe('compressRequest', () => {
  it('returns the payload untouched when disabled', () => {
    const payload = { messages: [{ role: 'tool', content: grepBlob() }] };
    const result = compressRequest(payload, 'chat', { enabled: false });
    expect(result.payload).toBe(payload);
    expect(result.stats.enabled).toBe(false);
    expect((payload.messages[0] as { content: string }).content).toBe(grepBlob());
  });

  it('compacts tool results on the chat wire', () => {
    const payload = { messages: [{ role: 'tool', content: grepBlob() }] };
    const result = compressRequest(payload, 'chat') as { payload: { messages: Array<{ content: string }> } };
    expect(result.payload.messages[0].content.length).toBeLessThan(grepBlob().length);
    expect(result.stats.hits[0].shape).toBe('openai-tool');
  });

  it('leaves assistant tool_calls arguments alone', () => {
    const call = { role: 'assistant', content: '', tool_calls: [{ id: 'c', function: { name: 'f', arguments: grepBlob() } }] };
    const before = JSON.stringify(call);
    compressRequest({ messages: [call] }, 'chat');
    expect(JSON.stringify(call)).toBe(before);
  });

  it('compacts text blocks inside a tool message array', () => {
    const payload = { messages: [{ role: 'tool', content: [{ type: 'text', text: grepBlob() }] }] };
    const result = compressRequest(payload, 'chat') as { payload: { messages: Array<{ content: Array<{ text: string }> }> } };
    expect(result.payload.messages[0].content[0].text.length).toBeLessThan(grepBlob().length);
    expect(result.stats.hits[0].shape).toBe('openai-tool-array');
  });

  it('compacts tool_result blocks on the messages wire', () => {
    const payload = { messages: [{ role: 'user', content: [{ type: 'tool_result', content: grepBlob() }] }] };
    const result = compressRequest(payload, 'messages') as { stats: { hits: Array<{ shape: string }> } };
    expect(result.stats.hits[0].shape).toBe('claude-string');
  });

  it('never compacts an errored tool result', () => {
    const payload = { messages: [{ role: 'user', content: [{ type: 'tool_result', is_error: true, content: grepBlob() }] }] };
    compressRequest(payload, 'messages');
    expect((payload.messages[0] as { content: Array<{ content: string }> }).content[0].content).toBe(grepBlob());
  });

  it('compacts function_call_output on the responses wire', () => {
    const payload = { input: [{ type: 'function_call_output', output: grepBlob() }] };
    const result = compressRequest(payload, 'responses') as { stats: { hits: Array<{ shape: string }> } };
    expect(result.stats.hits[0].shape).toBe('openai-responses-string');
  });

  it('keeps the books straight: bytesBefore - bytesAfter === saved', () => {
    const payload = { messages: [{ role: 'tool', content: grepBlob() }, { role: 'tool', content: 'tiny' }] };
    const result = compressRequest(payload, 'chat');
    expect(result.stats.bytesBefore - result.stats.bytesAfter).toBe(result.stats.saved);
    expect(result.stats.hits.reduce((sum, h) => sum + h.saved, 0)).toBe(result.stats.saved);
  });

  it('returns empty stats for a non-object payload', () => {
    const result = compressRequest(null, 'chat');
    expect(result.payload).toBeNull();
    expect(result.stats.saved).toBe(0);
  });

  it('treats a missing options object as enabled', () => {
    const payload = { messages: [{ role: 'tool', content: grepBlob() }] };
    const result = compressRequest(payload, 'chat', undefined);
    expect(result.stats.enabled).toBe(true);
  });
});

describe('describeSavings', () => {
  it('returns null for missing stats or a disabled pass', () => {
    expect(describeSavings(null)).toBeNull();
    expect(describeSavings(undefined)).toBeNull();
    expect(describeSavings({ ...stats(), enabled: false })).toBeNull();
  });

  it('reports an enabled pass with no hits', () => {
    expect(describeSavings(stats())).toContain('no tool output compacted');
  });

  it('names the filters and the block count', () => {
    const s = { ...stats(), bytesBefore: 2048, bytesAfter: 1024 };
    s.hits.push({ shape: 'openai-tool', filter: 'grep', saved: 1024 });
    const line = describeSavings(s)!;
    expect(line).toContain('50%');
    expect(line).toContain('grep');
    expect(line).toContain('1 blocks');
  });

  it('renders human byte units', () => {
    const s = { ...stats(), bytesBefore: 1024 * 1024, bytesAfter: 512 };
    s.hits.push({ shape: 'x', filter: 'ls', saved: 1024 * 1024 - 512 });
    expect(describeSavings(s)).toContain('1.0 MB');
    expect(describeSavings(s)).toContain('512 B');
  });
});
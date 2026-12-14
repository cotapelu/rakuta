/**
 * Tool-level tests for compactContextTool.execute.
 *
 * compactSession is pure logic (algorithm.ts) and runs for real: the tool's
 * contract under test is the validation, the two output shapes and the
 * error path.
 */
import { describe, it, expect, vi } from 'vitest';
import { compactContextTool } from '../index.js';

const bigMessages = [
  { role: 'user', content: 'x'.repeat(4000) },
  { role: 'assistant', content: 'y'.repeat(4000) },
  { role: 'user', content: 'z'.repeat(4000) },
];

describe('compactContextTool', () => {
  it('exposes the schema and a dot-free name', () => {
    expect(compactContextTool.name).toBe('compact_session');
    expect(compactContextTool.parameters).toMatchObject({
      type: 'object',
      properties: expect.objectContaining({ maxTokens: expect.anything() }),
    });
  });

  it('rejects a missing messages array', async () => {
    const result = await compactContextTool.execute!('call-1', {} as any);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('messages array is required');
    expect(result.details).toMatchObject({ status: 'error', error: 'Missing messages' });
  });

  it('rejects an empty messages array', async () => {
    const result = await compactContextTool.execute!('call-2', { messages: [] } as any);

    expect(result.isError).toBe(true);
    expect(result.details.error).toBe('Missing messages');
  });

  it('compactable history reports what was compacted', async () => {
    const result = await compactContextTool.execute!(
      'call-3',
      { messages: bigMessages, maxTokens: 100 } as any,
    );

    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toContain('Compacted');
    expect(result.content[0].text).toContain('Summary:');
    expect(result.details).toMatchObject({ status: 'success' });
  });

  it('history under the budget needs no compaction', async () => {
    const result = await compactContextTool.execute!(
      'call-4',
      { messages: bigMessages, maxTokens: 100_000 } as any,
    );

    expect(result.content[0].text).toContain('No compaction needed');
    expect(result.details).toMatchObject({ status: 'success' });
  });

  it('converts a compaction failure into an error result', async () => {
    // A message whose serialization throws (JSON.stringify calls toJSON) is a
    // genuine failure of compactSession — the tool must catch it, not bubble.
    const boom = { role: 'user', content: 'x', toJSON() { throw new Error('serialize failed'); } };
    const result = await compactContextTool.execute!(
      'call-5',
      { messages: [boom] as any, maxTokens: 100 } as any,
    );

    expect(result.isError).toBe(true);
    expect(result.details.status).toBe('error');
    expect(result.content[0].text).toContain('Error: serialize failed');
  });
});
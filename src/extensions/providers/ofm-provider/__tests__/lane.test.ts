/**
 * Unit tests for the lane plumbing: alias restoration, error translation,
 * quota detection, fetch composition and the SSE guard.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  restoreAliases,
  translateError,
  isQuotaExhausted,
  composeFetches,
  fetchWithoutHeader,
  sseGuard,
  sessionSeedOf,
} from '../lane.js';
import { sessionFor, rotateSession } from '../fingerprint.js';

const collect = async (stream: AsyncIterable<unknown>) => {
  const events: any[] = [];
  for await (const event of stream) events.push(event);
  return events;
};

async function* eventsOf(events: any[], options: { fail?: unknown } = {}) {
  for (const event of events) yield event;
  if (options.fail !== undefined) throw options.fail;
}

describe('restoreAliases', () => {
  it('forwards events untouched when there are no aliases', async () => {
    const events = [{ type: 'text_delta', delta: 'hi' }];
    const out = await collect(restoreAliases(eventsOf(events), null));
    expect(out).toEqual(events);
  });

  it('renames tool-call blocks back from the fingerprint aliases', async () => {
    const aliases = new Map([['read_ofm1', 'read']]);
    const events = [{
      type: 'toolcall_delta',
      contentIndex: 0,
      partial: { content: [{ type: 'toolCall', name: 'read_ofm1' }] },
      toolCall: { name: 'read_ofm1' },
    }];
    const out = await collect(restoreAliases(eventsOf(events), aliases));
    expect(out[0].partial.content[0].name).toBe('read');
    expect(out[0].toolCall.name).toBe('read');
  });

  it('scrubs DSML markup from text deltas when asked', async () => {
    const events = [{ type: 'text_delta', delta: 'a<｜DSML｜x>', partial: { content: [{ type: 'text', text: '' }] }, contentIndex: 0 }];
    const seen: any[] = [];
    const out = await collect(restoreAliases(eventsOf(events), null, { scrubDsml: true, onEvent: (e) => seen.push(e) }));
    expect(out[0].delta).toBe('a');
    expect(out[0].partial.content[0].text).toBe('a');
    expect(seen).toHaveLength(1);
  });

  it('moves the stream error into the outer stream on failure', async () => {
    const failure = new Error('socket hang up');
    const events: any[] = [];
    for await (const event of restoreAliases(eventsOf([], { fail: failure }), null)) events.push(event);
    const error = events.find((e) => e.type === 'error');
    expect(error).toBeDefined();
    expect(error.reason).toBe('error');
    expect(error.error?.errorMessage).toContain('socket hang up');
    expect(error.error?.stopReason).toBe('error');
  });
});

describe('translateError', () => {
  it('passes non-error events through', () => {
    const event = { type: 'text_delta', delta: 'x' };
    expect(translateError(event)).toBe(event);
  });

  it('rewrites a known gateway refusal', () => {
    const event = { type: 'error', error: { errorMessage: 'FreeTierError: nope' } };
    const out = translateError(event);
    expect(out.error.errorMessage).toContain('client fingerprint');
  });

  it('leaves an unknown error message alone', () => {
    const event = { type: 'error', error: { errorMessage: 'weird failure' } };
    expect(translateError(event).error.errorMessage).toBe('weird failure');
  });

  it('tolerates an error event without an error payload', () => {
    expect(translateError({ type: 'error' })).toEqual({ type: 'error' });
  });
});

describe('isQuotaExhausted', () => {
  it('detects the free-lane quota discriminator', () => {
    expect(isQuotaExhausted({ type: 'error', error: { errorMessage: '429 FreeUsageLimitError' } })).toBe(true);
    expect(isQuotaExhausted({ type: 'error', error: { errorMessage: 'quota usage limit reached' } })).toBe(true);
    expect(isQuotaExhausted({ type: 'error', error: { errorMessage: 'HTTP 429 Too Many Requests' } })).toBe(true);
  });

  it('is false for other events', () => {
    expect(isQuotaExhausted({ type: 'error', error: { errorMessage: '500 server error' } })).toBe(false);
    expect(isQuotaExhausted({ type: 'text_delta' })).toBe(false);
    expect(isQuotaExhausted(undefined)).toBe(false);
  });
});

describe('composeFetches', () => {
  it('returns the base fetch when no wrapper is given', () => {
    const base = (() => {}) as unknown as typeof fetch;
    expect(composeFetches(base)).toBe(base);
  });

  it('runs the wrappers outermost-last: a around b around base', async () => {
    const order: string[] = [];
    const base = (async () => { order.push('base'); return new Response('base'); }) as unknown as typeof fetch;
    const a = (next: typeof fetch) => async (input: any, init?: any) => {
      order.push('a');
      return next(input, init);
    };
    const b = (next: typeof fetch) => async (input: any, init?: any) => {
      order.push('b');
      return next(input, init);
    };
    const composed = composeFetches(base, a, b);
    await composed('http://x');
    expect(order).toEqual(['a', 'b', 'base']);
  });

  it('falls back to the global fetch when base is not a function', () => {
    const wrapper = (next: typeof fetch) => next;
    expect(composeFetches(undefined as unknown as typeof fetch, wrapper)).toBeTypeOf('function');
  });

  it('ignores non-function wrappers', async () => {
    const base = (async () => new Response('ok')) as unknown as typeof fetch;
    const composed = composeFetches(base, 'nope' as unknown as (n: typeof fetch) => typeof fetch);
    const response = await composed('http://x');
    expect(await response.text()).toBe('ok');
  });
});

describe('fetchWithoutHeader', () => {
  it('removes the header case-insensitively from a string request', async () => {
    let seen: Headers | undefined;
    const next = (async (_input: any, init?: any) => {
      seen = init?.headers;
      return new Response('ok');
    }) as unknown as typeof fetch;
    const fetch_ = fetchWithoutHeader('Authorization')(next);
    await fetch_('http://x', { headers: { Authorization: 'Bearer public', 'x-keep': '1' } });
    expect(seen?.has('authorization')).toBe(false);
    expect(seen?.get('x-keep')).toBe('1');
  });

  it('removes the header from a Request object', async () => {
    let seen: Request | undefined;
    const next = (async (input: any) => {
      seen = input;
      return new Response('ok');
    }) as unknown as typeof fetch;
    const fetch_ = fetchWithoutHeader('authorization')(next);
    await fetch_(new Request('http://x', { headers: { authorization: 'Bearer public' } }));
    expect(seen?.headers.has('authorization')).toBe(false);
  });
});

describe('sseGuard', () => {
  const jsonResponse = (body: string) => new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });

  it('passes an error response through untouched', async () => {
    const next = (async () => new Response('nope', { status: 429 })) as unknown as typeof fetch;
    const guarded = sseGuard(next);
    const response = await guarded('http://x');
    expect(response.status).toBe(429);
    expect(await response.text()).toBe('nope');
  });

  it('passes a bodiless response through', async () => {
    const next = (async () => new Response(null, { status: 200 })) as unknown as typeof fetch;
    const guarded = sseGuard(next);
    expect((await guarded('http://x')).body).toBeNull();
  });

  it('accepts a response that already claims to be SSE', async () => {
    const next = (async () => new Response('data: hi\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } })) as unknown as typeof fetch;
    const guarded = sseGuard(next);
    const response = await guarded('http://x');
    expect(response.headers.get('content-type')).toBe('text/event-stream');
  });

  it('re-wraps a mislabelled SSE body as SSE', async () => {
    const next = (async () => new Response('data: hi\n\n', { status: 200, headers: { 'content-type': 'text/plain' } })) as unknown as typeof fetch;
    const guarded = sseGuard(next);
    const response = await guarded('http://x');
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    expect(await response.text()).toBe('data: hi\n\n');
  });

  it('folds a JSON body that answers a stream request', async () => {
    const next = (async () => jsonResponse(JSON.stringify({ id: 'x', choices: [{ index: 0, message: { role: 'assistant', content: 'hi' } }] }))) as unknown as typeof fetch;
    const guarded = sseGuard(next);
    const response = await guarded('http://x');
    const text = await response.text();
    expect(text).toContain('"delta"');
    expect(text).toContain('data: [DONE]');
  });

  it('turns an empty 200 body into a typed error', async () => {
    const next = (async () => jsonResponse('')) as unknown as typeof fetch;
    const guarded = sseGuard(next);
    await expect(guarded('http://x')).rejects.toThrow(/empty body/);
  });

  it('names the body in the error for an unreadable shape', async () => {
    const next = (async () => jsonResponse('garbage text')) as unknown as typeof fetch;
    const guarded = sseGuard(next);
    await expect(guarded('http://x')).rejects.toThrow(/non-stream body/);
  });
});

describe('sessionSeedOf', () => {
  it('uses the trimmed session id when present', () => {
    expect(sessionSeedOf({ sessionId: 'abc' })).toBe('abc');
    expect(sessionSeedOf({ sessionId: ' abc ' })).toBe('abc');
  });

  it('falls back to global', () => {
    expect(sessionSeedOf()).toBe('global');
    expect(sessionSeedOf({ sessionId: '   ' })).toBe('global');
  });
});
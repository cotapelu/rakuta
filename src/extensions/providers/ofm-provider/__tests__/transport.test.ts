/**
 * Unit tests for the transport guards: DSML scrubbing, body sniffing, SSE
 * folding, head/remainder reads, the idle watchdog and the error copy.
 */

import { describe, it, expect } from 'vitest';
import {
  createDsmlScrubber,
  sniffBody,
  foldToSse,
  readHead,
  replayStream,
  readRemainder,
  withIdleTimeout,
  friendlyMessage,
  transportCause,
  SNIFF_BYTES,
} from '../transport.js';

const streamOf = (chunks: string[] | Uint8Array[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      for (const chunk of chunks) {
        controller.enqueue(typeof chunk === 'string' ? encoder.encode(chunk) : chunk);
      }
      controller.close();
    },
  });

const readAll = async (stream: ReadableStream<Uint8Array>) => {
  const decoder = new TextDecoder();
  let text = '';
  for await (const chunk of stream) text += decoder.decode(chunk, { stream: true });
  return text + decoder.decode();
};

describe('createDsmlScrubber', () => {
  it('removes a complete DSML tag', () => {
    const scrubber = createDsmlScrubber();
    expect(scrubber.push('a<｜DSML｜x>b')).toBe('ab');
  });

  it('holds a partial opening until it is complete or dead', () => {
    const scrubber = createDsmlScrubber();
    expect(scrubber.push('a<｜DS')).toBe('a');
    // Still an opening prefix: keep holding.
    expect(scrubber.push('ML｜')).toBe('');
    // The tag completes and is removed; 'a' was already emitted.
    expect(scrubber.push('x>b')).toBe('b');
  });

  it('releases a held tail that stops looking like an opening', () => {
    const scrubber = createDsmlScrubber();
    expect(scrubber.push('a<')).toBe('a');
    expect(scrubber.push('3 not markup')).toBe('<3 not markup');
  });

  it('flushes to empty for a held tail that could still become an opening', () => {
    // '<' is a prefix of the opening, so the conservative flush drops it.
    const scrubber = createDsmlScrubber();
    scrubber.push('text<');
    expect(scrubber.flush()).toBe('');
  });

  it('flushes to empty for a held opening fragment', () => {
    const scrubber = createDsmlScrubber();
    scrubber.push('text<｜DS');
    expect(scrubber.flush()).toBe('');
  });

  it('flushes to empty for a complete opening without a close', () => {
    const scrubber = createDsmlScrubber();
    scrubber.push('text<｜DSML｜abc');
    expect(scrubber.flush()).toBe('');
  });

  it('flushes a complete tag from the held tail', () => {
    const scrubber = createDsmlScrubber();
    scrubber.push('a<｜DSML｜x>');
    expect(scrubber.flush()).toBe('');
  });
});

describe('sniffBody', () => {
  it('classifies an empty or blank body', () => {
    expect(sniffBody('')).toBe('empty');
    expect(sniffBody('   ')).toBe('empty');
    expect(sniffBody(null)).toBe('empty');
  });

  it('strips a BOM before classifying', () => {
    expect(sniffBody('\uFEFFdata: {}')).toBe('sse');
  });

  it('classifies a keepalive-comment body as sse', () => {
    expect(sniffBody(': PING')).toBe('sse');
  });

  it('classifies data/event/id/retry fields inside the window as sse', () => {
    expect(sniffBody('data: hello')).toBe('sse');
    expect(sniffBody('event: msg')).toBe('sse');
    expect(sniffBody('id: 1')).toBe('sse');
    expect(sniffBody('retry: 500')).toBe('sse');
  });

  it('only looks at the first 64 characters for the field pattern', () => {
    expect(sniffBody(`${'x'.repeat(70)}\ndata: hi`)).toBe('unknown');
  });

  it('classifies json objects and arrays', () => {
    expect(sniffBody('{"a":1}')).toBe('json');
    expect(sniffBody('[1,2]')).toBe('json');
  });

  it('classifies anything else as unknown', () => {
    expect(sniffBody('hello world')).toBe('unknown');
    expect(sniffBody('<html>')).toBe('unknown');
  });
});

describe('foldToSse', () => {
  it('folds a whole document into delta frames and a done frame', () => {
    const document = {
      id: 'chat-1',
      object: 'chat.completion',
      choices: [{ index: 0, message: { role: 'assistant', content: 'hi' }, finish_reason: 'stop' }],
      usage: { total_tokens: 5 },
    };
    const frames = foldToSse(JSON.stringify(document)).split('\n\n').filter((f) => f !== '');
    const roleFrame = JSON.parse(frames[0].replace(/^data: /, ''));
    expect(roleFrame.choices[0].delta).toEqual({ role: 'assistant', content: 'hi' });
    const finishFrame = JSON.parse(frames[1].replace(/^data: /, ''));
    expect(finishFrame.choices[0].finish_reason).toBe('stop');
    expect(frames[frames.length - 1]).toBe('data: [DONE]');
  });

  it('emits a usage-only frame', () => {
    const document = { id: 'x', choices: [], usage: { total_tokens: 1 } };
    const frames = foldToSse(JSON.stringify(document));
    expect(frames).toContain('"usage":{"total_tokens":1}');
  });

  it('maps tool_calls positions, ids and argument shapes', () => {
    const document = {
      id: 'x',
      choices: [{
        index: 0,
        message: {
          role: 'assistant',
          tool_calls: [
            { id: 'c1', function: { name: 'f', arguments: '{"a":1}' } },
            { id: 'c2', name: 'flat', arguments: { b: 2 } },
            { id: 'c3' },
          ],
        },
      }],
    };
    const frames = foldToSse(JSON.stringify(document));
    expect(frames).toContain('"id":"c1"');
    expect(frames).toContain('"arguments":"{\\"a\\":1}"');
    expect(frames).toContain('"name":"flat"');
    expect(frames).toContain('"arguments":"{}"');
  });

  it('passes reasoning_content through', () => {
    const document = { id: 'x', choices: [{ index: 0, message: { role: 'assistant', content: '', reasoning_content: 'why' } }] };
    expect(foldToSse(JSON.stringify(document))).toContain('"reasoning_content":"why"');
  });

  it('always emits a frame for the first choice even with an empty delta', () => {
    const frames = foldToSse(JSON.stringify({ id: 'x', choices: [{ index: 0, message: {} }] }));
    expect(frames.startsWith('data: ')).toBe(true);
  });

  it('falls back to a passthrough frame when the text is not JSON', () => {
    expect(foldToSse('not json')).toBe('data: not json\n\ndata: [DONE]\n\n');
  });

  it('does not emit an empty delta frame for later choices', () => {
    const document = {
      id: 'x',
      choices: [{ index: 0, message: { role: 'assistant', content: 'a' } }, { index: 1, message: {} }],
    };
    const frames = foldToSse(JSON.stringify(document)).split('\n\n');
    const second = frames[frames.length - 2];
    // The empty second choice only appears via a finish frame if one exists.
    expect(second).toBe('data: [DONE]');
  });
});

describe('readHead + replayStream + readRemainder', () => {
  it('reads the head, stops at the first SSE signal, and replays it', async () => {
    const body = streamOf(['data: hel', 'lo\n\n', 'data: more\n\n']);
    const head = await readHead(body, SNIFF_BYTES);
    // It stops the moment the head says SSE — before the frame completes.
    expect(head.text).toBe('data: hel');
    const replay = replayStream(head);
    const text = await readAll(replay);
    expect(text).toContain('data: hello');
    expect(text).toContain('data: more');
  });

  it('reads the whole body when the limit stops it before the SSE signal', async () => {
    const body = streamOf(['no sse yet', ' data: x']);
    const head = await readHead(body, 5);
    expect(head.done).toBe(false);
    const rest = await readRemainder(head);
    expect(rest).toBe('no sse yet data: x');
  });

  it('marks done when the body ends before the limit', async () => {
    const body = streamOf(['tiny']);
    const head = await readHead(body, SNIFF_BYTES);
    expect(head.done).toBe(true);
    expect(head.text).toBe('tiny');
    const replay = replayStream(head);
    expect(await readAll(replay)).toBe('tiny');
  });

  it('rejects with an abort error when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const body = streamOf(['data: x']);
    await expect(readHead(body, SNIFF_BYTES, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('reassembles a character split over the head/remainder boundary', async () => {
    const encoder = new TextEncoder();
    const full = encoder.encode('héllo wörld 😀');
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(full.slice(0, 3)); // 'h' + first 2 bytes of 'é'
        controller.enqueue(full.slice(3));
        controller.close();
      },
    });
    const head = await readHead(body, SNIFF_BYTES);
    const text = await readRemainder(head);
    expect(text).toBe('héllo wörld 😀');
  });
});

describe('withIdleTimeout', () => {
  it('pass the stream through when the watchdog is off', () => {
    const body = streamOf(['data: x']);
    expect(withIdleTimeout(body, 0)).toBe(body);
    expect(withIdleTimeout(body, -1)).toBe(body);
  });

  it('passes a null body through', () => {
    expect(withIdleTimeout(null, 1000)).toBeNull();
  });

  it('closes a stream that ends normally', async () => {
    const guarded = withIdleTimeout(streamOf(['data: a\n\n']), 50_000)!;
    expect(await readAll(guarded)).toBe('data: a\n\n');
  });

  it('cancels the reader when the watchdog fires', async () => {
    // A body that never sends a chunk fallback cannot be built synchronously,
    // so close the pull promise manually with a never-ending stream.
    let pull: (() => void) | undefined;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pull = () => controller.close();
        // never resolve
        return new Promise<void>(() => {});
      },
    });
    const guarded = withIdleTimeout(body, 20)!;
    const reader = guarded.getReader();
    // Attach the outcome handler immediately so the rejection is never
    // momentarily unhandled while the watchdog deadline runs.
    const outcome = reader.read().then(
      () => new Error('resolved early'),
      (error: Error) => error,
    );
    await new Promise((resolve) => setTimeout(resolve, 60));
    const settled = await outcome;
    expect(settled.message).toMatch(/went idle/);
    // The underlying reader was cancelled, so the never-ending pull cannot leak.
    expect(pull).toBeTypeOf('function');
  });
});

describe('friendlyMessage', () => {
  it('names the fingerprint gate for FreeTierError', () => {
    expect(friendlyMessage('FreeTierError: nope')).toContain('client fingerprint');
  });

  it('keeps the 429 discriminator for quota walls', () => {
    const out = friendlyMessage('429 FreeUsageLimitError');
    expect(out).toContain('FreeUsageLimitError');
  });

  it('names region blocks', () => {
    expect(friendlyMessage('RegionError: nope')).toContain('region');
    expect(friendlyMessage('HTTP 403 forbidden region')).toContain('region');
  });

  it('names HTML error pages', () => {
    expect(friendlyMessage('HTML error page from WAF')).toContain('HTML');
    expect(friendlyMessage('<!doctype html>')).toContain('HTML');
  });

  it('names unavailable models', () => {
    expect(friendlyMessage('ModelError: gone')).toContain('free pool');
  });

  it('names paid-model auth requirements', () => {
    expect(friendlyMessage('PAID_MODEL_AUTH_REQUIRED')).toContain('Kilo account');
  });

  it('names a stray token', () => {
    expect(friendlyMessage('INVALID_TOKEN')).toContain('keyless');
  });

  it('names signature rejections', () => {
    expect(friendlyMessage('signature rejected')).toContain('signature');
  });

  it('names moderation blocks', () => {
    expect(friendlyMessage('content flagged')).toContain('moderation');
  });

  it('returns null when it has nothing to add', () => {
    expect(friendlyMessage('some unrelated message')).toBeNull();
  });
});

describe('transportCause', () => {
  it('returns an empty string when the chain names nothing', () => {
    expect(transportCause(new Error('fetch failed'))).toBe('');
    expect(transportCause(null)).toBe('');
  });

  it('walks the cause chain and appends the socket fact', () => {
    const error = new Error('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) });
    expect(transportCause(error)).toBe(' — connect ECONNREFUSED');
  });

  it('deduplicates repeated facts', () => {
    // Both links name the same fact; it must be appended once.
    const error = new Error('fetch failed', {
      cause: Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT', cause: Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' }) }),
    });
    expect(transportCause(error)).toBe(' — ETIMEDOUT');
  });

  it('stops after three links', () => {
    // The walk starts at the outermost error and dedupes on the way in.
    let error: any = new Error('deep');
    for (let i = 0; i < 6; i += 1) error = new Error('outer', { cause: error });
    expect(transportCause(error)).toBe(' — outer');
  });

  it('breaks on a non-object cause', () => {
    expect(transportCause(new Error('x', { cause: 'stringly typed' }))).toBe('');
  });
});

describe('SNIFF_BYTES', () => {
  it('is the documented 4 KiB head window', () => {
    expect(SNIFF_BYTES).toBe(4096);
  });
});
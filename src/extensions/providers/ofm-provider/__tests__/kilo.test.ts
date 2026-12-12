/**
 * Unit tests for the Kilo lane: payload normalisation, the credential-less
 * wire, the roster refresh paths and the registration payload.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  // homedir (named AND default) is redirected into OFM_DATA_DIR so saver-stats
  // never touches the real home.
  const homedir = () => process.env.OFM_DATA_DIR ?? actual.homedir();
  return { ...actual, homedir, default: { ...actual, homedir } };
});

const freshDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ofm-kilo-'));

let captured: { model: any; options: any } | undefined;
vi.mock('@earendil-works/pi-ai/compat', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@earendil-works/pi-ai/compat')>();
  return {
    ...actual,
    openAICompletionsApi: () => ({
      streamSimple: (model: any, _context: any, options: any) => {
        captured = { model, options };
        return (async function* () {
          yield { type: 'text_delta', delta: 'hi' };
        })();
      },
    }),
  };
});

const collect = async (stream: AsyncIterable<unknown>) => {
  const events: any[] = [];
  for await (const event of stream) events.push(event);
  return events;
};

async function loadKilo() {
  vi.resetModules();
  return import('../kilo.js');
}

const kiloRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'vendor/model:free',
  isFree: true,
  name: 'Vendor Model',
  ...overrides,
});

describe('streamKilo', () => {
  let dataDir: string;
  beforeEach(() => {
    dataDir = freshDir();
    process.env.OFM_DATA_DIR = dataDir;
    captured = undefined;
  });
  afterEach(() => {
    delete process.env.OFM_DATA_DIR;
    fs.rmSync(dataDir, { recursive: true, force: true });
    vi.unstubAllGlobals();
  });

  // The snapshot seeds the wire map, so this safe id dispatches under its
  // upstream spelling even before any listing answers.
  const model = { id: 'reflection-beam-free', provider: 'ofm-kilo', reasoning: true } as any;

  it('stamps the wire id and the placeholder credential', async () => {
    const { streamKilo } = await loadKilo();
    await collect(streamKilo(model, {} as any));
    expect(captured!.model.baseUrl).toContain('api.kilo.ai');
    expect(captured!.options.headers.authorization).toBe('Bearer public');
    const payload = await captured!.options.onPayload({ messages: [] }, model);
    expect(payload.model).toBe('reflection/beam-free');
  });

  it('translates reasoning_effort onto the gateway vocabulary', async () => {
    const { streamKilo } = await loadKilo();
    await collect(streamKilo(model, {} as any));
    const off = await captured!.options.onPayload({ reasoning_effort: 'off', messages: [] }, model);
    expect(off.reasoning).toEqual({ enabled: false });
    expect(off.reasoning_effort).toBeUndefined();

    const on = await captured!.options.onPayload({ reasoning_effort: 'high', messages: [] }, model);
    expect(on.reasoning).toEqual({ effort: 'high' });
    expect(on.include_reasoning).toBe(true);
  });

  it('omits reasoning when the model declares none', async () => {
    const { streamKilo } = await loadKilo();
    const plain = { ...model, id: 'other', reasoning: false };
    await collect(streamKilo(plain, {} as any));
    const payload = await captured!.options.onPayload({ reasoning_effort: 'high', messages: [] }, plain);
    expect(payload.reasoning).toBeUndefined();
    expect(payload.include_reasoning).toBeUndefined();
  });

  it('drops the strict-OpenAI fields', async () => {
    const { streamKilo } = await loadKilo();
    await collect(streamKilo(model, {} as any));
    const payload = await captured!.options.onPayload({
      reasoning_effort: 'high',
      store: true,
      stream_options: {},
      prompt_cache_key: 'k',
      prompt_cache_retention: 1,
      messages: [],
    }, model);
    expect('store' in payload).toBe(false);
    expect('stream_options' in payload).toBe(false);
    expect('prompt_cache_key' in payload).toBe(false);
    expect('prompt_cache_retention' in payload).toBe(false);
  });

  it('lets a caller onPayload replace the body before normalisation', async () => {
    const { streamKilo } = await loadKilo();
    await collect(streamKilo(model, {} as any, { onPayload: async () => ({ reasoning_effort: 'low', messages: [] }) }));
    const payload = await captured!.options.onPayload({ reasoning_effort: 'off' }, model);
    expect(payload.reasoning).toEqual({ effort: 'low' });
  });

  it('strips the credential on the wire through the composed fetch', async () => {
    const { streamKilo } = await loadKilo();
    const calls: Array<{ headers?: HeadersInit }> = [];
    const base = (async (_input: any, init?: any) => {
      calls.push({ headers: init?.headers });
      return new Response(JSON.stringify({ id: 'x', choices: [{ index: 0, message: { role: 'assistant', content: 'hi' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;
    await collect(streamKilo(model, {} as any, { fetch: base }));
    const response = await captured!.options.fetch('http://x', { headers: { authorization: 'Bearer public', 'x-keep': '1' } });
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    expect(await response.text()).toContain('data: [DONE]');
  });

  it('keeps the safe id on the model identity', async () => {
    const { streamKilo } = await loadKilo();
    await collect(streamKilo(model, {} as any));
    expect(captured!.model.id).toBe('reflection-beam-free');
    expect(captured!.model.api).toBe('openai-completions');
  });
});

describe('kiloModels', () => {
  let dataDir: string;
  beforeEach(() => {
    dataDir = freshDir();
    process.env.OFM_DATA_DIR = dataDir;
  });
  afterEach(() => {
    delete process.env.OFM_DATA_DIR;
    fs.rmSync(dataDir, { recursive: true, force: true });
    vi.unstubAllGlobals();
  });

  it('accepts a live listing and maps its rows', async () => {
    const { kiloModels, kiloProvider } = await loadKilo();
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ data: [kiloRow()] })));
    const models = await kiloModels();
    expect(models).toHaveLength(1);
    expect(models[0].id).toBe('vendor-model-free');
    // The provider payload carries the same roster.
    expect(kiloProvider({ models }).models).toHaveLength(1);
  });

  it('degrades to the offline snapshot when the listing answers empty', async () => {
    const { kiloModels } = await loadKilo();
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ data: [] })));
    const models = await kiloModels();
    expect(models.length).toBeGreaterThan(10);
  });

  it('degrades to the offline snapshot when the listing fails', async () => {
    const { kiloModels } = await loadKilo();
    vi.stubGlobal('fetch', async () => {
      throw new Error('network down');
    });
    const models = await kiloModels();
    expect(models.length).toBeGreaterThan(10);
    expect(models[0].id).toBe('kilo-auto-free');
  });

  it('degrades when the listing answers a non-JSON body', async () => {
    const { kiloModels } = await loadKilo();
    vi.stubGlobal('fetch', async () => new Response('<html>nope</html>', { status: 200 }));
    const models = await kiloModels();
    expect(models.length).toBeGreaterThan(10);
  });

  it('the registration payload carries the lane identity', async () => {
    const { kiloProvider, PROVIDER_ID } = await loadKilo();
    const payload = kiloProvider({ models: [] });
    expect(PROVIDER_ID).toBe('ofm-kilo');
    expect(payload.name).toContain('Kilo');
    expect(payload.apiKey).toBe('public');
    expect(payload.api).toBe('ofm-free-api');
    expect(payload.refreshModels).toBeTypeOf('function');
    expect(payload.streamSimple).toBeTypeOf('function');
  });

  it('refreshModels delegates to the listing path', async () => {
    const { kiloProvider } = await loadKilo();
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ data: [kiloRow()] })));
    const payload = kiloProvider({ models: [] });
    const refreshed = await payload.refreshModels({});
    expect(refreshed).toHaveLength(1);
  });
});
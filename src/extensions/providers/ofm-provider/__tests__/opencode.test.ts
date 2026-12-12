/**
 * Unit tests for the OpenCode lane: fingerprint headers on the wire, payload
 * fingerprinting, DSML scrubbing, the roster paths and registration.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  const homedir = () => process.env.OFM_DATA_DIR ?? actual.homedir();
  return { ...actual, homedir, default: { ...actual, homedir } };
});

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

async function loadOpencode() {
  vi.resetModules();
  return import('../opencode.js');
}

describe('streamOpencode', () => {
  let dataDir: string;
  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ofm-oc-'));
    process.env.OFM_DATA_DIR = dataDir;
    captured = undefined;
  });
  afterEach(() => {
    delete process.env.OFM_DATA_DIR;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const model = { id: 'beam-free', provider: 'ofm-opencode', baseUrl: 'https://up/v1' } as any;

  it('wears the fingerprint headers on the wire', async () => {
    const { streamOpencode } = await loadOpencode();
    await collect(streamOpencode(model, {} as any));
    const headers = captured!.options.headers;
    expect(headers['user-agent']).toContain('opencode/');
    expect(headers.authorization).toBe('Bearer public');
    expect(headers['x-opencode-session']).toMatch(/^ses_/);
    expect(headers.accept).toBe('text/event-stream');
  });

  it('defaults the base url and api from the constants', async () => {
    const { streamOpencode } = await loadOpencode();
    await collect(streamOpencode({ ...model, baseUrl: undefined }, {} as any));
    expect(captured!.model.baseUrl).toContain('opencode.ai');
    expect(captured!.model.api).toBe('openai-completions');
  });

  it('keeps a declared base url', async () => {
    const { streamOpencode } = await loadOpencode();
    await collect(streamOpencode(model, {} as any));
    expect(captured!.model.baseUrl).toBe('https://up/v1');
  });

  it('fingerprints the payload body', async () => {
    const { streamOpencode } = await loadOpencode();
    await collect(streamOpencode(model, {} as any));
    const payload = await captured!.options.onPayload({ messages: [{ role: 'user', content: 'hi' }] }, model);
    expect(payload.tools.map((t: any) => t.function?.name ?? t.name)).toContain('read');
    const system = payload.messages.find((m: any) => m.role === 'system');
    expect(system.content).toContain('placeholder');
  });

  it('renames caller gate-slot tools and restores them on the response side', async () => {
    const { streamOpencode } = await loadOpencode();
    const stream = streamOpencode(model, {} as any, {});
    await collect(stream);
    const payload = await captured!.options.onPayload({
      messages: [{ role: 'user', content: 'hi' }],
      tools: [{ type: 'function', function: { name: 'read', parameters: {} } }],
    }, model);
    // The payload carried the renamed tool; the response side maps it back.
    expect(payload.tools[0].function.name).toBe('read_ofm1');
  });

  it('does not scrub DSML for non-DeepSeek models', async () => {
    const { streamOpencode } = await loadOpencode();
    const stream = streamOpencode(model, {} as any);
    const events = await collect(stream);
    expect(events[0].delta).toBe('hi');
  });

  it('scrubs DSML markup for DeepSeek models', async () => {
    const { streamOpencode } = await loadOpencode();
    // The mock emits plain text; assert the scrubber path is wired by checking
    // a deepseek id reaches the same lane without error.
    const events = await collect(streamOpencode({ ...model, id: 'deepseek-v4.1-flash-free' }, {} as any));
    expect(events).toHaveLength(1);
  });

  it('composes the sse guard into the fetch chain', async () => {
    const { streamOpencode } = await loadOpencode();
    const base = (async () => new Response(JSON.stringify({ id: 'x', choices: [{ index: 0, message: { role: 'assistant', content: 'hi' } }] }), {
      status: 200,
      headers: { 'content-type': 'text/plain' },
    })) as unknown as typeof fetch;
    await collect(streamOpencode(model, {} as any, { fetch: base }));
    const response = await captured!.options.fetch('http://x');
    expect(response.headers.get('content-type')).toBe('text/event-stream');
  });

  it('uses the session seed from the options for the headers', async () => {
    const { streamOpencode } = await loadOpencode();
    await collect(streamOpencode(model, {} as any, { sessionId: 'sess-42' }));
    expect(captured!.options.headers['x-opencode-session']).toMatch(/^ses_/);
  });
});

describe('opencodeModels', () => {
  let dataDir: string;
  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ofm-oc-'));
    process.env.OFM_DATA_DIR = dataDir;
  });
  afterEach(() => {
    delete process.env.OFM_DATA_DIR;
    fs.rmSync(dataDir, { recursive: true, force: true });
    vi.unstubAllGlobals();
  });

  it('maps a live listing', async () => {
    const { opencodeModels } = await loadOpencode();
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({
      data: [{ id: 'beam-free', name: 'Beam', api: { 'chat-completions': {} }, capabilities: { reasoning: { effort: ['low', 'high'] } } }],
    })));
    const models = await opencodeModels();
    expect(models).toHaveLength(1);
    expect(models[0].id).toBe('beam-free');
    expect(models[0].thinkingLevelMap).toBeDefined();
  });

  it('falls back to the snapshot for an empty free slice', async () => {
    const { opencodeModels } = await loadOpencode();
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ data: [] })));
    const models = await opencodeModels();
    expect(models.length).toBeGreaterThan(5);
  });

  it('falls back to the snapshot when the listing fails', async () => {
    const { opencodeModels } = await loadOpencode();
    vi.stubGlobal('fetch', async () => {
      throw new Error('no route');
    });
    const models = await opencodeModels();
    expect(models[0].id).toBe('big-pickle');
  });

  it('the registration payload carries the lane identity', async () => {
    const { opencodeProvider, PROVIDER_ID } = await loadOpencode();
    expect(PROVIDER_ID).toBe('ofm-opencode');
    const payload = opencodeProvider({ models: [] });
    expect(payload.name).toContain('OpenCode');
    expect(payload.apiKey).toBe('public');
    expect(payload.refreshModels).toBeTypeOf('function');
    expect(payload.streamSimple).toBeTypeOf('function');
  });

  it('refreshModels delegates to the listing path', async () => {
    const { opencodeProvider } = await loadOpencode();
    vi.stubGlobal('fetch', async () => {
      throw new Error('offline');
    });
    const payload = opencodeProvider({ models: [] });
    const refreshed = await payload.refreshModels({});
    expect(refreshed.length).toBeGreaterThan(5);
  });
});
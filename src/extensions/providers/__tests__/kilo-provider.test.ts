import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * `kilo-provider.ts` combines a build-time roster with a live fetch from Kilo's
 * gateway. The generated roster is stubbed (it is regenerated from models.dev on
 * every build, so asserting on its contents would test the generator, not this
 * module) and `fetch` is stubbed. Everything under test is the real mapping,
 * merging and registration code.
 *
 * NOTE: mock paths resolve relative to THIS file — `../models/index.js` is
 * `src/extensions/providers/models/index.js` (Cycle 44 lesson).
 */
const rosterMock = vi.hoisted(() => ({ KILO_MODELS_ALL: [] as any[] }));
// A GETTER, not a captured value: `registerKiloProvider` reads the binding on
// every call, and a plain property would freeze whatever the array held when
// the mock factory first ran (the tests would silently see an empty roster).
vi.mock('../models/index.js', () => ({ get KILO_MODELS_ALL() { return rosterMock.KILO_MODELS_ALL; } }));

const { kiloRowToModel, fetchKiloModels, registerKiloProvider, KILO_BASE_URL, KILO_MODELS_URL } = await import('../kilo-provider.js');

/** One gateway row as Kilo's listing returns it. */
function row(overrides: Record<string, unknown> = {}): any {
  return {
    id: 'kilo/model-a',
    name: 'Model A',
    isFree: false,
    architecture: { input_modalities: ['text'] },
    supported_parameters: [],
    pricing: { prompt: '0.000004', completion: '0.000008', input_cache_read: '0.000001', input_cache_write: '0.000005' },
    context_length: 128_000,
    top_provider: { max_completion_tokens: 8192, max_tokens: 16384, context_length: 200_000 },
    ...overrides,
  };
}

/** Stub the global fetch with a JSON body (or a raw body when `raw` is set). */
function stubFetch(body: unknown, init: { ok?: boolean; status?: number; raw?: string } = {}) {
  const fetchMock = vi.fn(async () => ({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    text: async () => (init.raw ?? JSON.stringify(body)),
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('kiloRowToModel', () => {
  it('maps a complete row onto the pi model config', () => {
    expect(kiloRowToModel(row())).toEqual({
      id: 'kilo/model-a',
      name: 'Model A',
      baseUrl: KILO_BASE_URL,
      api: 'openai-completions',
      reasoning: false,
      input: ['text'],
      cost: { input: 4, output: 8, cacheRead: 1, cacheWrite: 5 },
      contextWindow: 128_000,
      maxTokens: 8192,
    });
  });

  it('rejects a row with no usable id', () => {
    expect(kiloRowToModel(null)).toBeNull();
    expect(kiloRowToModel(undefined)).toBeNull();
    expect(kiloRowToModel(row({ id: undefined }))).toBeNull();
    expect(kiloRowToModel(row({ id: 42 }))).toBeNull();
    expect(kiloRowToModel(row({ id: '   ' }))).toBeNull();
  });

  it('rejects the free pool, which belongs to the ofm-kilo lane', () => {
    expect(kiloRowToModel(row({ isFree: true }))).toBeNull();
  });

  it('flags vision from the architecture input modalities', () => {
    expect(kiloRowToModel(row({ architecture: { input_modalities: ['text', 'image'] } }))?.input)
      .toEqual(['text', 'image']);
    expect(kiloRowToModel(row({ architecture: undefined }))?.input).toEqual(['text']);
    expect(kiloRowToModel(row({ architecture: { input_modalities: 'text' } }))?.input).toEqual(['text']);
  });

  it('flags reasoning from either supported parameter', () => {
    expect(kiloRowToModel(row({ supported_parameters: ['reasoning'] }))?.reasoning).toBe(true);
    expect(kiloRowToModel(row({ supported_parameters: ['reasoning_effort'] }))?.reasoning).toBe(true);
    expect(kiloRowToModel(row({ supported_parameters: ['temperature'] }))?.reasoning).toBe(false);
    expect(kiloRowToModel(row({ supported_parameters: undefined }))?.reasoning).toBe(false);
  });

  it('converts per-token pricing to per-1M figures', () => {
    const cost = kiloRowToModel(row())!.cost;
    expect(cost).toEqual({ input: 4, output: 8, cacheRead: 1, cacheWrite: 5 });
  });

  it('maps absent, non-numeric and negative pricing to zero', () => {
    expect(kiloRowToModel(row({ pricing: {} }))!.cost).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
    expect(kiloRowToModel(row({ pricing: { prompt: 'free', completion: null } }))!.cost)
      .toMatchObject({ input: 0, output: 0 });
    expect(kiloRowToModel(row({ pricing: { prompt: '-1' } }))!.cost.input).toBe(0);
    expect(kiloRowToModel(row({ pricing: undefined }))!.cost.input).toBe(0);
  });

  it('accepts numeric pricing as well as strings', () => {
    expect(kiloRowToModel(row({ pricing: { prompt: 0.000004 } }))!.cost.input).toBe(4);
  });

  it('prefers the row context length and falls back to the provider one', () => {
    expect(kiloRowToModel(row())!.contextWindow).toBe(128_000);
    expect(kiloRowToModel(row({ context_length: undefined }))!.contextWindow).toBe(200_000);
  });

  it('treats a zero context length as absent', () => {
    expect(kiloRowToModel(row({ context_length: 0, top_provider: { context_length: 65_536 } }))!.contextWindow)
      .toBe(65_536);
  });

  it('defaults the context window to 4096 when nothing reports one', () => {
    expect(kiloRowToModel(row({ context_length: undefined, top_provider: {} }))!.contextWindow).toBe(4096);
    expect(kiloRowToModel(row({ context_length: 'big', top_provider: undefined }))!.contextWindow).toBe(4096);
  });

  it('prefers max_completion_tokens, then max_tokens, then the default', () => {
    expect(kiloRowToModel(row())!.maxTokens).toBe(8192);
    expect(kiloRowToModel(row({ top_provider: { max_completion_tokens: 0, max_tokens: 16384 } }))!.maxTokens).toBe(16384);
    expect(kiloRowToModel(row({ top_provider: {} }))!.maxTokens).toBe(4096);
  });

  it('falls back to the id when the row carries no usable name', () => {
    expect(kiloRowToModel(row({ name: undefined }))!.name).toBe('kilo/model-a');
    expect(kiloRowToModel(row({ name: '' }))!.name).toBe('kilo/model-a');
    expect(kiloRowToModel(row({ name: 7 }))!.name).toBe('kilo/model-a');
  });
});

describe('fetchKiloModels', () => {
  beforeEach(() => vi.unstubAllGlobals());
  afterEach(() => vi.unstubAllGlobals());

  it('returns the mapped rows of a successful listing', async () => {
    const fetchMock = stubFetch({ data: [row(), row({ id: 'kilo/model-b' })] });

    const models = await fetchKiloModels();

    expect(models).toHaveLength(2);
    expect(models[0].id).toBe('kilo/model-a');
    expect(fetchMock).toHaveBeenCalledWith(KILO_MODELS_URL, expect.objectContaining({
      headers: { accept: 'application/json' },
    }));
  });

  it('drops the rows that map to null', async () => {
    stubFetch({ data: [row(), row({ isFree: true }), null] });

    await expect(fetchKiloModels()).resolves.toHaveLength(1);
  });

  it('returns an empty list when the payload carries no data array', async () => {
    stubFetch({ models: [] });

    await expect(fetchKiloModels()).resolves.toEqual([]);
    stubFetch(null);
    await expect(fetchKiloModels()).resolves.toEqual([]);
  });

  it('reports a non-JSON body instead of throwing an opaque parse error', async () => {
    stubFetch(null, { raw: '<html>gateway down</html>' });

    await expect(fetchKiloModels()).rejects.toThrow(/listing was not JSON: <html>gateway down<\/html>/);
  });

  it('reports an HTTP failure with its status and body prefix', async () => {
    stubFetch(null, { ok: false, status: 503, raw: 'service unavailable' });

    // The status is the diagnostic an operator needs, so a failing status must
    // be reported even when the body is not JSON (a gateway error page).
    await expect(fetchKiloModels()).rejects.toThrow('listing answered HTTP 503: service unavailable');
  });

  it('forwards a caller signal and defaults to a bounded timeout', async () => {
    const fetchMock = stubFetch({ data: [] });

    await fetchKiloModels();
    const defaultSignal = fetchMock.mock.calls[0][1].signal as AbortSignal;
    expect(defaultSignal).toBeInstanceOf(AbortSignal);

    const controller = new AbortController();
    await fetchKiloModels(controller.signal);
    expect(fetchMock.mock.calls[1][1].signal).toBe(controller.signal);
  });

  it('propagates a network failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNREFUSED'); }));

    await expect(fetchKiloModels()).rejects.toThrow('ECONNREFUSED');
  });
});

describe('registerKiloProvider', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    rosterMock.KILO_MODELS_ALL = [
      { id: 'kilo/model-a', name: 'Build A', cost: { input: 1, output: 2 } },
      { id: 'kilo/model-b', name: 'Build B' },
    ];
  });
  afterEach(() => {
    rosterMock.KILO_MODELS_ALL = [];
    vi.unstubAllGlobals();
  });

  function registeredConfig() {
    const registerProvider = vi.fn();
    return { config: captureConfig(registerProvider), registerProvider };
  }

  function captureConfig(registerProvider: ReturnType<typeof vi.fn>) {
    registerKiloProvider({ registerProvider } as any);
    return registerProvider.mock.calls[0][1];
  }

  it('registers the kilo provider with the build-time roster and no network call', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const registerProvider = vi.fn();

    registerKiloProvider({ registerProvider } as any);

    expect(registerProvider).toHaveBeenCalledWith('kilo', expect.objectContaining({
      baseUrl: 'https://api.kilo.ai/api/gateway',
      apiKey: '$KILO_API_KEY',
      api: 'openai-completions',
    }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('backfills a missing baseUrl on the build-time roster', () => {
    const config = registeredConfig().config;

    expect(config.models.every((m: any) => m.baseUrl === 'https://api.kilo.ai/api/gateway')).toBe(true);
  });

  it('merges live rows on top of the roster: updates existing, appends new', async () => {
    stubFetch({
      data: [
        row({ id: 'kilo/model-a', name: 'Live A', context_length: 256_000 }),
        row({ id: 'kilo/model-c', name: 'Live C' }),
      ],
    });
    const { config } = registeredConfig();

    const merged = await config.refreshModels({});

    expect(merged).toHaveLength(3);
    expect(merged.find((m: any) => m.id === 'kilo/model-a')).toMatchObject({
      name: 'Live A',
      contextWindow: 256_000,
      baseUrl: 'https://api.kilo.ai/api/gateway',
    });
    expect(merged.find((m: any) => m.id === 'kilo/model-c')?.name).toBe('Live C');
  });

  it('keeps the build-time baseUrl when a live row carries none', async () => {
    stubFetch({ data: [{ id: 'kilo/model-a', name: 'Live A', baseUrl: '' }] });
    const { config } = registeredConfig();

    const merged = await config.refreshModels({});

    expect(merged.find((m: any) => m.id === 'kilo/model-a').baseUrl).toBe('https://api.kilo.ai/api/gateway');
  });

  it('falls back to the roster when the live fetch fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    const { config } = registeredConfig();

    await expect(config.refreshModels({})).resolves.toHaveLength(2);
  });

  it('falls back to the roster when the live listing is empty', async () => {
    stubFetch({ data: [] });
    const { config } = registeredConfig();

    await expect(config.refreshModels({})).resolves.toHaveLength(2);
  });

  it('does not mutate the build-time roster it was given', async () => {
    stubFetch({ data: [row({ id: 'kilo/model-a', name: 'Live A', context_length: 256_000 })] });
    const { config } = registeredConfig();
    const before = JSON.parse(JSON.stringify(config.models));

    await config.refreshModels({});

    expect(config.models).toEqual(before);
  });

  it('forwards the refresh signal to the fetch', async () => {
    const fetchMock = stubFetch({ data: [] });
    const { config } = registeredConfig();
    const controller = new AbortController();

    await config.refreshModels({ signal: controller.signal });

    expect(fetchMock.mock.calls[0][1].signal).toBe(controller.signal);
  });

  it('tolerates a refresh context with no signal', async () => {
    const fetchMock = stubFetch({ data: [row()] });
    const { config } = registeredConfig();

    // `context?.signal` is optional, so the fetch must fall back to its own
    // bounded timeout rather than passing `undefined` (which would hang forever).
    await expect(config.refreshModels({})).resolves.toHaveLength(2);
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it('registers even when the generated roster is empty', () => {
    rosterMock.KILO_MODELS_ALL = [];
    const registerProvider = vi.fn();

    registerKiloProvider({ registerProvider } as any);

    expect(registerProvider).toHaveBeenCalledWith('kilo', expect.objectContaining({ models: [] }));
  });
});
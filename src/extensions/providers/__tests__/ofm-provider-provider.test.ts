import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * `registerOfmProvider` is the isolation wrapper: it calls the ofm extension
 * factory exactly once per process and never lets a failing lane take the rest
 * of the extensions down. The factory and the logger are the only seams.
 *
 * The `registered` flag is module-level state, so each case re-imports the
 * module (mock paths below are relative to THIS file — src/extensions/providers/__tests__/).
 */
const factoryMock = vi.hoisted(() => ({ ofmProvider: vi.fn(async () => {}) }));
const loggerMock = vi.hoisted(() => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

vi.mock('../ofm-provider/index.js', () => ({ default: factoryMock.ofmProvider }));
vi.mock('../../utils/logger.js', () => ({ createLogger: () => loggerMock.log }));

/** Fresh module instance so the process-level `registered` flag starts false. */
async function freshModule() {
  vi.resetModules();
  return import('../ofm-provider-provider.js');
}

const api = { registerProvider: vi.fn(), registerCommand: vi.fn(), on: vi.fn() } as never;

describe('registerOfmProvider', () => {
  beforeEach(() => {
    factoryMock.ofmProvider.mockReset();
    factoryMock.ofmProvider.mockResolvedValue(undefined);
    loggerMock.log.error.mockReset();
  });
  afterEach(() => vi.resetModules());

  it('registers the lanes exactly once, even when called twice', async () => {
    const { registerOfmProvider } = await freshModule();

    await registerOfmProvider(api);
    await registerOfmProvider(api);

    expect(factoryMock.ofmProvider).toHaveBeenCalledTimes(1);
    expect(factoryMock.ofmProvider).toHaveBeenCalledWith(api);
  });

  it('awaits the factory so freshly fetched rosters are visible at startup', async () => {
    let done = false;
    factoryMock.ofmProvider.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      done = true;
    });
    const { registerOfmProvider } = await freshModule();

    await registerOfmProvider(api);

    expect(done).toBe(true);
  });

  it('logs and swallows a failing lane instead of taking the process down', async () => {
    factoryMock.ofmProvider.mockRejectedValue(new Error('lane exploded'));
    const { registerOfmProvider } = await freshModule();

    await expect(registerOfmProvider(api)).resolves.toBeUndefined();
    expect(loggerMock.log.error).toHaveBeenCalledWith(expect.stringContaining('lane exploded'));
  });

  it('names both lanes in the failure message', async () => {
    factoryMock.ofmProvider.mockRejectedValue(new Error('x'));
    const { registerOfmProvider } = await freshModule();

    await registerOfmProvider(api);

    expect(loggerMock.log.error).toHaveBeenCalledWith(expect.stringContaining('ofm-kilo'));
    expect(loggerMock.log.error).toHaveBeenCalledWith(expect.stringContaining('ofm-opencode'));
  });

  it('stringifies a non-Error throw', async () => {
    factoryMock.ofmProvider.mockRejectedValue('plain string');
    const { registerOfmProvider } = await freshModule();

    await registerOfmProvider(api);

    expect(loggerMock.log.error).toHaveBeenCalledWith(expect.stringContaining('plain string'));
  });

  it('stays retryable after a failure (the flag is only set on success)', async () => {
    factoryMock.ofmProvider.mockRejectedValueOnce(new Error('transient'));
    const { registerOfmProvider } = await freshModule();

    await registerOfmProvider(api);
    await registerOfmProvider(api);

    // A failed registration must not permanently block a later attempt.
    expect(factoryMock.ofmProvider).toHaveBeenCalledTimes(2);
  });

  it('succeeds after a failed attempt', async () => {
    factoryMock.ofmProvider.mockRejectedValueOnce(new Error('transient'));
    const { registerOfmProvider } = await freshModule();

    await registerOfmProvider(api);
    await expect(registerOfmProvider(api)).resolves.toBeUndefined();

    expect(loggerMock.log.error).toHaveBeenCalledTimes(1);
    expect(factoryMock.ofmProvider).toHaveBeenCalledTimes(2);
  });
});
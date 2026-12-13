import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { isBrokenPipeError, guardOutputStreams } from './output-guard.js';

describe('cli/output-guard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('isBrokenPipeError', () => {
    it('returns true for EPIPE error', () => {
      const err = new Error('write EPIPE') as NodeJS.ErrnoException;
      err.code = 'EPIPE';
      expect(isBrokenPipeError(err)).toBe(true);
    });

    it('returns false for other errors', () => {
      const err = new Error('something else');
      (err as NodeJS.ErrnoException).code = 'ENOENT';
      expect(isBrokenPipeError(err)).toBe(false);
    });

    it('returns false for non-object errors', () => {
      expect(isBrokenPipeError('string error')).toBe(false);
      expect(isBrokenPipeError(null)).toBe(false);
      expect(isBrokenPipeError(undefined)).toBe(false);
      expect(isBrokenPipeError(42)).toBe(false);
    });

    it('returns false for object without code property', () => {
      const err = new Error('no code');
      delete (err as any).code;
      expect(isBrokenPipeError(err)).toBe(false);
    });
  });

  describe('guardOutputStreams', () => {
    let mockStream: any;
    let exitMock: any;

    beforeEach(() => {
      mockStream = {
        on: vi.fn(),
      };
      exitMock = vi.fn();
      vi.spyOn(process, 'exit').mockImplementation(exitMock as any);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('registers error handler on each stream', () => {
      const stream1 = { on: vi.fn() };
      const stream2 = { on: vi.fn() };
      guardOutputStreams([stream1, stream2], exitMock);
      expect(stream1.on).toHaveBeenCalledWith('error', expect.any(Function));
      expect(stream2.on).toHaveBeenCalledWith('error', expect.any(Function));
    });

    it('exits with code 0 for EPIPE errors', () => {
      const stream = { on: vi.fn((event, handler) => {
        if (event === 'error') {
          stream._errorHandler = handler;
        }
      }) } as any;
      guardOutputStreams([stream], exitMock);
      stream._errorHandler({ code: 'EPIPE' } as any);
      expect(exitMock).toHaveBeenCalledWith(0);
    });

    it('exits with code 1 for non-EPIPE errors', () => {
      const stream = { on: vi.fn((event, handler) => {
        if (event === 'error') {
          stream._errorHandler = handler;
        }
      }) } as any;
      guardOutputStreams([stream], exitMock);
      stream._errorHandler(new Error('ENOENT: no such file') as any);
      expect(exitMock).toHaveBeenCalledWith(1);
    });

    it('uses default exit (process.exit) when no exit function provided', () => {
      const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
      const stream = { on: vi.fn((event, handler) => {
        if (event === 'error') {
          stream._errorHandler = handler;
        }
      }) } as any;
      guardOutputStreams([stream]);
      stream._errorHandler(new Error('ENOENT') as any);
      expect(exitSpy).toHaveBeenCalledWith(1);
      exitSpy.mockRestore();
    });
  });
});

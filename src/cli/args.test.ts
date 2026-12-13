import { describe, it, expect, vi, beforeEach } from 'vitest';
import { parseCliArgs } from './args.js';

vi.mock('../utils/boot-mark.js', () => ({
  bootMark: vi.fn(),
}));

describe('cli/args', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('parseCliArgs', () => {
    it('parses --help', async () => {
      const result = await parseCliArgs(['--help']);
      expect(result).toEqual({ kind: 'help' });
    });

    it('parses -h', async () => {
      const result = await parseCliArgs(['-h']);
      expect(result).toEqual({ kind: 'help' });
    });

    it('parses --version', async () => {
      const result = await parseCliArgs(['--version']);
      expect(result).toEqual({ kind: 'version' });
    });

    it('parses -v', async () => {
      const result = await parseCliArgs(['-v']);
      expect(result).toEqual({ kind: 'version' });
    });

    it('parses session list', async () => {
      const result = await parseCliArgs(['session', 'list']);
      expect(result).toEqual({ kind: 'session', action: 'list', args: [] });
    });

    it('parses session info', async () => {
      const result = await parseCliArgs(['session', 'info', 'abc123']);
      expect(result).toEqual({ kind: 'session', action: 'info', args: ['abc123'] });
    });

    it('parses session delete', async () => {
      const result = await parseCliArgs(['session', 'delete', 'abc123']);
      expect(result).toEqual({ kind: 'session', action: 'delete', args: ['abc123'] });
    });

    it('parses session create', async () => {
      const result = await parseCliArgs(['session', 'create']);
      expect(result).toEqual({ kind: 'session', action: 'create', args: [] });
    });

    it('parses session switch', async () => {
      const result = await parseCliArgs(['session', 'switch', 'abc123']);
      expect(result).toEqual({ kind: 'session', action: 'switch', args: ['abc123'] });
    });

    it('parses session rename', async () => {
      const result = await parseCliArgs(['session', 'rename', 'old', 'new']);
      expect(result).toEqual({ kind: 'session', action: 'rename', args: ['old', 'new'] });
    });

    it('parses session tag', async () => {
      const result = await parseCliArgs(['session', 'tag', 'abc123', 'mytag']);
      expect(result).toEqual({ kind: 'session', action: 'tag', args: ['abc123', 'mytag'] });
    });

    it('returns error for unknown session action', async () => {
      const result = await parseCliArgs(['session', 'unknown']);
      expect(result).toEqual({
        kind: 'error',
        message: "Unknown session command 'unknown'. Supported: list, info, delete, create, switch, rename, tag, help.",
      });
    });

    it('parses agent command with message', async () => {
      const result = await parseCliArgs(['hello', 'world']);
      expect(result).toEqual({
        kind: 'agent',
        message: 'hello world',
        options: expect.objectContaining({
          resume: false,
          json: false,
          print: false,
        }),
      });
    });

    it('returns help when session called with no action', async () => {
      const result = await parseCliArgs(['session']);
      expect(result).toEqual({
        kind: 'session',
        action: 'help',
        args: [],
      });
    });

    it('parses --metrics as a fast command', async () => {
      const result = await parseCliArgs(['--metrics']);
      expect(result).toEqual({ kind: 'metrics' });
    });
  });
});

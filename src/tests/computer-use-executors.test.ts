/**
 * Executor coverage for `computer-use` (ls/find/grep/read).
 *
 * The injection surface is already pinned by `computer-use-injection.test.ts`
 * (real bash). This file covers the remaining behaviour with a fake `ctx.exec`:
 * flag composition, stdout/stderr fallback, error paths, and the line-number
 * validation the shell command depends on.
 */

import { describe, it, expect, vi } from 'vitest';
import { executeLs, executeFind, executeGrep, executeRead } from '../extensions/tools/sub-tools/computer-use.js';

type ExecResult = { stdout?: string; stderr?: string; code?: number; killed?: boolean };

/** A ctx whose exec records calls and returns a canned result. */
function fakeCtx(result: ExecResult = {}) {
  const calls: Array<{ command: string; args: string[]; opts: { cwd?: string; signal?: unknown } }> = [];
  const ctx = {
    exec: vi.fn(async (command: string, args: string[], opts: { cwd?: string; signal?: unknown }) => {
      calls.push({ command, args, opts });
      return { stdout: '', stderr: '', code: 0, killed: false, ...result };
    }),
  };
  return { ctx, calls };
}

describe('executeLs', () => {
  it('lists with -l and reports the effective path in details', async () => {
    const { ctx, calls } = fakeCtx({ stdout: 'total 0' });
    const result = await executeLs({}, '/cwd', undefined, ctx);
    expect(calls[0]).toMatchObject({ command: 'ls', args: ['-l'], opts: { cwd: '/cwd' } });
    expect(result).toMatchObject({ isError: false, details: { exitCode: 0, path: '/cwd' } });
    expect(result.content[0].text).toBe('total 0');
  });

  it('passes -la for all and -lR for recursive, preferring all', async () => {
    for (const [args, flag] of [[{ all: true }, '-la'], [{ recursive: true }, '-lR'], [{ all: true, recursive: true }, '-la']] as const) {
      const { ctx, calls } = fakeCtx();
      await executeLs(args, '/cwd', undefined, ctx);
      expect(calls[0].args).toEqual([flag]);
    }
  });

  it('appends -l <path> when a path is given', async () => {
    const { ctx, calls } = fakeCtx();
    await executeLs({ path: '/p' }, '/cwd', undefined, ctx);
    expect(calls[0].args).toEqual(['-l', '/p']);
  });

  it('falls back to stderr and flags non-zero exits', async () => {
    const { ctx } = fakeCtx({ stdout: '', stderr: 'no such dir', code: 2 });
    const result = await executeLs({ path: '/nope' }, '/cwd', undefined, ctx);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe('no such dir');
    expect(result.details).toMatchObject({ exitCode: 2, killed: false });
  });

  it('reports a thrown exec error without crashing', async () => {
    const ctx = { exec: vi.fn().mockRejectedValue(new Error('spawn failed')) };
    const result = await executeLs({}, '/cwd', undefined, ctx);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe('ls error: spawn failed');
  });
});

describe('executeGrep', () => {
  it('searches recursively and forwards ignoreCase/include/exclude', async () => {
    const { ctx, calls } = fakeCtx();
    await executeGrep({ pattern: 'todo', ignoreCase: true, include: '*.ts', exclude: 'node_modules' }, '/cwd', undefined, ctx);
    expect(calls[0].args).toEqual(['-i', '--include', '*.ts', '--exclude', 'node_modules', '-r', 'todo']);
    expect(calls[0].opts.cwd).toBe('/cwd');
  });

  it('searches the given path, falling back to cwd', async () => {
    for (const [path, expected] of [['/p', '/p'], [undefined, '/cwd']] as const) {
      const { ctx, calls } = fakeCtx();
      await executeGrep({ pattern: 'x', path }, '/cwd', undefined, ctx);
      expect(calls[0].opts.cwd).toBe(expected);
    }
  });

  it('falls back to stderr and flags non-zero exits', async () => {
    const { ctx } = fakeCtx({ stderr: 'no matches', code: 1 });
    const result = await executeGrep({ pattern: 'x' }, '/cwd', undefined, ctx);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe('no matches');
  });

  it('reports a thrown exec error without crashing', async () => {
    const ctx = { exec: vi.fn().mockRejectedValue(new Error('grep missing')) };
    const result = await executeGrep({ pattern: 'x' }, '/cwd', undefined, ctx);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe('grep error: grep missing');
  });
});

describe('executeFind', () => {
  it('passes the search path and -maxdepth', async () => {
    const { ctx, calls } = fakeCtx();
    await executeFind({ pattern: '*.ts', path: '/src', maxDepth: 2 }, '/cwd', undefined, ctx);
    expect(calls[0].args).toEqual(['/src', '-maxdepth', '2', '-name', '*.ts']);
    expect(calls[0].opts.cwd).toBe('/cwd');
  });

  it('falls back to stderr and flags non-zero exits', async () => {
    const { ctx } = fakeCtx({ stderr: 'find: bad path', code: 1 });
    const result = await executeFind({ pattern: '*' }, '/cwd', undefined, ctx);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe('find: bad path');
  });

  it('reports a thrown exec error without crashing', async () => {
    const ctx = { exec: vi.fn().mockRejectedValue(new Error('find missing')) };
    const result = await executeFind({ pattern: '*' }, '/cwd', undefined, ctx);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe('find error: find missing');
  });
});

describe('executeRead — line-range validation', () => {
  const readCmd = async (args: Record<string, unknown>, ctx: { exec: ReturnType<typeof vi.fn> }) => {
    await executeRead({ path: 'a.txt', ...args }, '/cwd', undefined, ctx);
    return ctx.exec.mock.calls[0][1][1] as string;
  };

  it('applies limit only when no offset is given', async () => {
    const { ctx } = fakeCtx();
    const cmd = await readCmd({ limit: 3 }, ctx);
    expect(cmd).toBe("cat 'a.txt' | head -n 3");
  });

  it('accepts a numeric string offset, drops a bare string', async () => {
    const withNumber = fakeCtx();
    expect(await readCmd({ offset: '4' }, withNumber.ctx)).toContain('tail -n +4');
    const withText = fakeCtx();
    expect(await readCmd({ offset: 'x' }, withText.ctx)).toBe("cat 'a.txt'");
  });

  it('drops zero, fractional and negative line numbers', async () => {
    for (const value of [0, -1, 2.5]) {
      const { ctx } = fakeCtx();
      expect(await readCmd({ offset: value }, ctx)).toBe("cat 'a.txt'");
    }
  });

  it('drops an invalid limit but keeps the valid offset', async () => {
    const { ctx } = fakeCtx();
    expect(await readCmd({ offset: 2, limit: '0; rm -rf /' }, ctx)).toBe("cat 'a.txt' | tail -n +2");
  });

  it('falls back to stderr and reports thrown exec errors', async () => {
    const { ctx } = fakeCtx({ stderr: 'cat: missing' });
    const result = await executeRead({ path: 'a.txt' }, '/cwd', undefined, ctx);
    expect(result.content[0].text).toBe('cat: missing');
    const thrower = { exec: vi.fn().mockRejectedValue(new Error('bash gone')) };
    const failed = await executeRead({ path: 'a.txt' }, '/cwd', undefined, thrower);
    expect(failed.isError).toBe(true);
    expect(failed.content[0].text).toBe('read error: bash gone');
  });
});
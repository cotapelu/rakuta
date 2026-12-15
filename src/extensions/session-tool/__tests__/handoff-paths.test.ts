import { describe, it, expect } from 'vitest';
import {
  DEFAULT_HANDOFF_DIR,
  DEFAULT_CONTRACT_FILE,
  DEFAULT_BUS_FILE,
  extractSessionIdFromPath,
  buildHandoffBusPaths,
} from '../handoff.js';

describe('extractSessionIdFromPath', () => {
  it('derives a stable id from a session file name', () => {
    expect(extractSessionIdFromPath('/agent/sessions/abc123.jsonl')).toBe('session_abc123');
  });

  it('strips only the trailing .jsonl extension', () => {
    expect(extractSessionIdFromPath('/x/abc.jsonl.jsonl')).toBe('session_abc_jsonl');
  });

  it('sanitises separators and case so two hosts agree on one id', () => {
    expect(extractSessionIdFromPath('/x/My Session!.jsonl')).toBe('session_my_session_');
  });

  it('falls back to the raw file name when the sanitised base is empty', () => {
    // Reachable only when the stem itself is empty (a file literally named
    // ".jsonl"): every other character maps to `_`, so the base stays truthy.
    // Pinned because it is the only path that reaches the fallback arm.
    expect(extractSessionIdFromPath('/x/.jsonl')).toBe('session_.jsonl');
  });

  it('keeps underscores as underscores', () => {
    // `session_` prefix + the three underscores of the stem.
    expect(extractSessionIdFromPath('/x/___.jsonl')).toBe('session____');
  });

  it('takes the last path segment, ignoring directories', () => {
    expect(extractSessionIdFromPath('/a/b/c/target.jsonl')).toBe('session_target');
  });
});

describe('buildHandoffBusPaths', () => {
  it('maps one session to its three bus files', () => {
    expect(buildHandoffBusPaths('child-1')).toEqual({
      sessionId: 'child-1',
      busFile: 'docs/session_handoffs/child-1/bus.md',
      outputFile: 'docs/session_handoffs/child-1/output.md',
      statusFile: 'docs/session_handoffs/child-1/status.json',
    });
  });

  it('sanitises the id so it cannot escape the handoff directory', () => {
    const paths = buildHandoffBusPaths('../../etc/passwd');

    expect(paths.sessionId).toBe('______etc_passwd');
    expect(paths.busFile.startsWith(`${DEFAULT_HANDOFF_DIR}/`)).toBe(true);
    expect(paths.busFile).not.toContain('..');
  });

  it('keeps ids that are already safe', () => {
    expect(buildHandoffBusPaths('session_abc-123').sessionId).toBe('session_abc-123');
  });

  it('exposes the documented default locations', () => {
    expect(DEFAULT_HANDOFF_DIR).toBe('docs/session_handoffs');
    expect(DEFAULT_CONTRACT_FILE).toBe('docs/CONTRACT.md');
    expect(DEFAULT_BUS_FILE).toBe('docs/SESSION_BUS.md');
  });
});
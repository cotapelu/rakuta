/**
 * list tests — coverage for session list operation builder
 * (was ~71% statements / ~66% branches).
 */

import { describe, it, expect, vi } from 'vitest';
import { operationList, formatListOutput, type SessionMetadata } from '../list.js';

class FakeManager {
  sessions: SessionMetadata[] = [];
  activeId: string | null = null;

  list(params?: { includeDisposed?: boolean }) {
    return this.sessions;
  }

  getActive() {
    return this.activeId ? { id: this.activeId } : null;
  }
}

function session(id: string, overrides: Partial<SessionMetadata> = {}): SessionMetadata {
  return {
    id,
    name: undefined,
    tags: [],
    filePath: `/sessions/${id}.jsonl`,
    createdAt: new Date(),
    isActive: id === 'session-1',
    ...overrides,
  };
}

describe('operationList', () => {
  it('returns all sessions when no filter', () => {
    const mgr = new FakeManager();
    mgr.sessions = [session('session-1'), session('session-2')];
    const result = operationList(mgr as any, {});
    expect(result.sessions).toHaveLength(2);
  });

  it('filters active sessions', () => {
    const mgr = new FakeManager();
    mgr.sessions = [
      session('session-1', { isActive: true }),
      session('session-2', { isActive: false }),
    ];
    const result = operationList(mgr as any, { filterState: 'active' });
    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0].id).toBe('session-1');
  });

  it('filters inactive sessions', () => {
    const mgr = new FakeManager();
    mgr.sessions = [
      session('session-1', { isActive: true }),
      session('session-2', { isActive: false }),
    ];
    const result = operationList(mgr as any, { filterState: 'inactive' });
    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0].id).toBe('session-2');
  });

  it('sorts by name', () => {
    const mgr = new FakeManager();
    mgr.sessions = [session('b', { name: 'bbb' }), session('a', { name: 'aaa' })];
    const result = operationList(mgr as any, { sortBy: 'name' });
    expect(result.sessions[0].id).toBe('a');
    expect(result.sessions[1].id).toBe('b');
  });

  it('sorts by id', () => {
    const mgr = new FakeManager();
    mgr.sessions = [session('z'), session('a')];
    const result = operationList(mgr as any, { sortBy: 'id' });
    expect(result.sessions[0].id).toBe('a');
    expect(result.sessions[1].id).toBe('z');
  });

  it('sorts by created (newest first) by default', () => {
    const mgr = new FakeManager();
    const old = session('old', { createdAt: new Date('2026-01-01') });
    const neu = session('new', { createdAt: new Date('2026-01-02') });
    mgr.sessions = [old, neu];
    const result = operationList(mgr as any, {});
    expect(result.sessions[0].id).toBe('new');
    expect(result.sessions[1].id).toBe('old');
  });

  it('limits results', () => {
    const mgr = new FakeManager();
    mgr.sessions = [session('a'), session('b'), session('c')];
    const result = operationList(mgr as any, { limit: 2 });
    expect(result.sessions).toHaveLength(2);
  });

  it('handles empty sessions', () => {
    const mgr = new FakeManager();
    const result = operationList(mgr as any, {});
    expect(result.sessions).toEqual([]);
  });
});

describe('formatListOutput', () => {
  it('formats sessions with active marker', () => {
    const mgr = new FakeManager();
    mgr.sessions = [session('session-1', { name: 'main' })];
    mgr.activeId = 'session-1';
    const text = formatListOutput(mgr.sessions, mgr as any);
    expect(text).toContain('🟢 session-1 "main"');
    expect(text).toContain('Sessions (1 total, 1 active)');
  });

  it('formats sessions without active marker', () => {
    const mgr = new FakeManager();
    mgr.sessions = [session('session-1', { name: 'main' })];
    const text = formatListOutput(mgr.sessions, mgr as any);
    expect(text).toContain('⚪ session-1 "main"');
    expect(text).toContain('Sessions (1 total, 0 active)');
  });

  it('shows unnamed when no name', () => {
    const mgr = new FakeManager();
    mgr.sessions = [session('session-1')];
    const text = formatListOutput(mgr.sessions, mgr as any);
    expect(text).toContain('(unnamed)');
  });

  it('truncates tags to MAX_TAGS_DISPLAY', () => {
    const mgr = new FakeManager();
    mgr.sessions = [session('session-1', { tags: ['a', 'b', 'c', 'd', 'e'] })];
    const text = formatListOutput(mgr.sessions, mgr as any);
    const tagMatch = text.match(/\[([^\]]+)\]/);
    expect(tagMatch?.[1]).toBe('a, b, c');
  });

  it('shows file basename', () => {
    const mgr = new FakeManager();
    mgr.sessions = [session('session-1', { filePath: '/sessions/session-1.jsonl' })];
    const text = formatListOutput(mgr.sessions, mgr as any);
    expect(text).toContain('(session-1.jsonl)');
  });

  it('handles empty sessions list', () => {
    const mgr = new FakeManager();
    const text = formatListOutput([], mgr as any);
    expect(text).toContain('Sessions (0 total, 0 active)');
  });
});

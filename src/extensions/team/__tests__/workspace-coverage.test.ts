import { describe, it, expect } from 'vitest';
import { SharedWorkspace } from '../workspace.js';

describe('SharedWorkspace coverage gaps', () => {
  it('should listByPrefix return filtered keys', () => {
    const ws = new SharedWorkspace();
    ws.set('abc-1', 'v1', 'a');
    ws.set('abc-2', 'v2', 'a');
    ws.set('xyz-1', 'v3', 'b');
    const keys = ws.listByPrefix('abc');
    expect(keys).toEqual(['abc-1', 'abc-2']);
  });

  it('should listByPrefix return empty when no match', () => {
    const ws = new SharedWorkspace();
    ws.set('abc-1', 'v1', 'a');
    const keys = ws.listByPrefix('none');
    expect(keys).toEqual([]);
  });

  it('should getEntry return undefined for missing key', () => {
    const ws = new SharedWorkspace();
    expect(ws.getEntry('missing')).toBeUndefined();
  });

  it('should toObject return plain object with values', () => {
    const ws = new SharedWorkspace();
    ws.set('k1', 'v1', 'a');
    ws.set('k2', 123, 'b');
    const obj = ws.toObject();
    expect(obj).toEqual({ k1: 'v1', k2: 123 });
  });

  it('should get return value for existing key', () => {
    const ws = new SharedWorkspace();
    ws.set('key', 'value', 'owner');
    expect(ws.get('key')).toBe('value');
  });

  it('should get return undefined for missing key', () => {
    const ws = new SharedWorkspace();
    expect(ws.get('missing')).toBeUndefined();
  });

  it('should clear remove all entries', () => {
    const ws = new SharedWorkspace();
    ws.set('a', 1, 'x');
    ws.set('b', 2, 'y');
    ws.clear();
    expect(ws.list()).toEqual([]);
    expect(ws.toObject()).toEqual({});
  });

  it('should delete return true when key exists', () => {
    const ws = new SharedWorkspace();
    ws.set('key', 'val', 'owner');
    expect(ws.delete('key')).toBe(true);
    expect(ws.list()).not.toContain('key');
  });

  it('should delete return false when key missing', () => {
    const ws = new SharedWorkspace();
    expect(ws.delete('missing')).toBe(false);
  });
});

describe('SharedWorkspace — snapshot isolation', () => {
  it('does not hand out the live reference of a stored object', () => {
    const ws = new SharedWorkspace();
    const shared = { tasks: ['a'], nested: { done: false } };
    ws.set('plan', shared, 'agent-1');

    const snapshot = ws.toObject() as { plan: { tasks: string[]; nested: { done: boolean } } };
    expect(snapshot.plan).not.toBe(shared);

    // Mutating the snapshot must not corrupt what the store hands to the next
    // reader — this is a workspace shared by every team member.
    snapshot.plan.tasks.push('injected');
    snapshot.plan.nested.done = true;

    expect(ws.get('plan')).toEqual({ tasks: ['a'], nested: { done: false } });
    expect(shared).toEqual({ tasks: ['a'], nested: { done: false } });
  });

  it('keeps a value that cannot be cloned instead of dropping the snapshot', () => {
    const ws = new SharedWorkspace();
    ws.set('fn', () => 'noop', 'agent-1');
    ws.set('plain', 1, 'agent-1');

    const snapshot = ws.toObject();
    expect(snapshot.plain).toBe(1);
    expect(typeof snapshot.fn).toBe('function');
  });

  it('still returns an empty object for an empty workspace', () => {
    expect(new SharedWorkspace().toObject()).toEqual({});
  });
});

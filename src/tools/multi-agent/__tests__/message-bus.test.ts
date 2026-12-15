import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MessageBus, messageBus } from '../message-bus.js';
import type { ParentToChildMessage, ChildToParentMessage } from '../types.js';

/**
 * The MessageBus is the only channel between a parent agent and its children.
 * It sat at 6.45% statements / 0% branch coverage for its whole life: nothing
 * verified that a message reaches the right handler, that an unsubscribe
 * actually unsubscribes, or that the waiters resolve and TIME OUT. Those are the
 * behaviours the multi-agent tool depends on, so a regression here is silent
 * (a child that never hears from its parent looks like a slow child).
 */

const task = (mission = 'do the thing'): ParentToChildMessage => ({
  type: 'task',
  payload: { mission, context: {}, tools: [] },
});

const result = (output: unknown = 'done'): ChildToParentMessage => ({
  type: 'result',
  payload: { output },
});

describe('MessageBus — envelopes', () => {
  let bus: MessageBus;

  beforeEach(() => {
    bus = new MessageBus();
  });

  it('stamps a parent→child envelope with the correlation fields', () => {
    const seen: any[] = [];
    bus.on('message', (envelope) => seen.push(envelope));

    bus.sendToChild('child-1', task('analyse auth'));

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      from: 'parent',
      to: 'child-1',
      type: 'task',
      payload: { mission: 'analyse auth' },
    });
    expect(seen[0].correlationId).toMatch(/^\d+-[a-z0-9]+$/);
    expect(seen[0].timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('stamps a child→parent envelope with from=child, to=parent', () => {
    const seen: any[] = [];
    bus.on('message', (envelope) => seen.push(envelope));

    bus.sendToParent(result('42'), 'child-1');

    expect(seen[0]).toMatchObject({ from: 'child', to: 'parent', type: 'result', payload: { output: '42' } });
  });

  it('mints a distinct correlation id per message', () => {
    const ids = new Set<string>();
    bus.on('message', (envelope) => ids.add(envelope.correlationId));

    bus.sendToChild('child-1', task());
    bus.sendToChild('child-1', task());
    bus.sendToChild('child-2', task());

    expect(ids.size).toBe(3);
  });

  it('carries a payload of undefined for a message that has none', () => {
    const seen: any[] = [];
    bus.on('message', (envelope) => seen.push(envelope));

    bus.sendToChild('child-1', { type: 'cancel' } as ParentToChildMessage);

    expect(seen[0].payload).toBeUndefined();
  });
});

describe('MessageBus — parent to child delivery', () => {
  let bus: MessageBus;

  beforeEach(() => {
    bus = new MessageBus();
  });

  it('delivers to a handler registered for that child only', () => {
    const one = vi.fn();
    const two = vi.fn();
    bus.onChildMessage('child-1', one);
    bus.onChildMessage('child-2', two);

    bus.sendToChild('child-1', task());

    expect(one).toHaveBeenCalledTimes(1);
    expect(two).not.toHaveBeenCalled();
  });

  it('passes both the message and the envelope to the handler', () => {
    const handler = vi.fn();
    bus.onChildMessage('child-1', handler);

    bus.sendToChild('child-1', task('m'));

    const [message, envelope] = handler.mock.calls[0];
    expect(message.type).toBe('task');
    expect(envelope).toMatchObject({ from: 'parent', to: 'child-1' });
  });

  it('delivers to several handlers of the same child, in registration order', () => {
    const order: string[] = [];
    bus.onChildMessage('child-1', () => order.push('first'));
    bus.onChildMessage('child-1', () => order.push('second'));

    bus.sendToChild('child-1', task());

    expect(order).toEqual(['first', 'second']);
  });

  it('emits on the per-child channel and on the shared channel', () => {
    const perChild = vi.fn();
    const shared = vi.fn();
    bus.on('child:child-1', perChild);
    bus.on('message', shared);

    bus.sendToChild('child-1', task());

    expect(perChild).toHaveBeenCalledTimes(1);
    expect(shared).toHaveBeenCalledTimes(1);
  });

  it('survives a send with no registered handler', () => {
    expect(() => bus.sendToChild('ghost', task())).not.toThrow();
  });

  it('broadcasts to every registered child', () => {
    const a = vi.fn();
    const b = vi.fn();
    bus.onChildMessage('a', a);
    bus.onChildMessage('b', b);

    bus.broadcastToAll(task('all'));

    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('broadcasts to nobody when no child is registered', () => {
    expect(() => bus.broadcastToAll(task())).not.toThrow();
  });

  it('unsubscribes a child handler with the returned disposer', () => {
    const handler = vi.fn();
    const unsubscribe = bus.onChildMessage('child-1', handler);

    bus.sendToChild('child-1', task());
    unsubscribe();
    bus.sendToChild('child-1', task());

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('ignores a second unsubscribe of the same handler', () => {
    const handler = vi.fn();
    const unsubscribe = bus.onChildMessage('child-1', handler);

    unsubscribe();
    expect(() => unsubscribe()).not.toThrow();
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('MessageBus — incoming messages (child side)', () => {
  let bus: MessageBus;

  beforeEach(() => {
    bus = new MessageBus();
  });

  it('delivers to an incoming handler registered by the child', () => {
    const handler = vi.fn();
    bus.onIncomingMessage('child-1', handler);

    bus.sendToChild('child-1', task());

    expect(handler).toHaveBeenCalledWith(expect.objectContaining({ type: 'task' }));
  });

  it('unsubscribes an incoming handler with the returned disposer', () => {
    const handler = vi.fn();
    const unsubscribe = bus.onIncomingMessage('child-1', handler);

    unsubscribe();
    bus.sendToChild('child-1', task());

    expect(handler).not.toHaveBeenCalled();
  });
});

describe('MessageBus — child to parent delivery', () => {
  let bus: MessageBus;

  beforeEach(() => {
    bus = new MessageBus();
  });

  it('delivers to a parent handler', () => {
    const handler = vi.fn();
    bus.onParentMessage(handler);

    bus.sendToParent(result('answer'), 'child-1');

    expect(handler).toHaveBeenCalledTimes(1);
    const [message, envelope] = handler.mock.calls[0];
    expect(message.type).toBe('result');
    expect(envelope).toMatchObject({ from: 'child', to: 'parent' });
  });

  it('emits on the parent channel', () => {
    const onParent = vi.fn();
    bus.on('parent', onParent);

    bus.sendToParent(result(), 'child-1');

    expect(onParent).toHaveBeenCalledTimes(1);
  });

  it('survives a send with no parent handler', () => {
    expect(() => bus.sendToParent(result(), 'child-1')).not.toThrow();
  });
});

describe('MessageBus — waiters', () => {
  let bus: MessageBus;

  beforeEach(() => {
    vi.useFakeTimers();
    bus = new MessageBus();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('resolves when the expected type arrives', async () => {
    const waiting = bus.waitForParentMessage('child-1', 'result', 1000);

    bus.sendToParent(result('the answer'), 'child-1');

    await expect(waiting).resolves.toMatchObject({ type: 'result', payload: { output: 'the answer' } });
  });

  it('ignores a message of a different type', async () => {
    const waiting = bus.waitForParentMessage('child-1', 'result', 1000);

    bus.sendToParent({ type: 'progress', payload: { checkpoint: 'half' } }, 'child-1');
    await vi.advanceTimersByTimeAsync(1000);

    await expect(waiting).resolves.toBeNull();
  });

  it('ignores a message from the wrong direction', async () => {
    const waiting = bus.waitForParentMessage('child-1', 'result', 1000);

    // A parent→child envelope must not satisfy a parent waiter.
    bus.sendToChild('child-1', task());

    await vi.advanceTimersByTimeAsync(1000);
    await expect(waiting).resolves.toBeNull();
  });

  it('resolves null on timeout and detaches its listener', async () => {
    const waiting = bus.waitForParentMessage('child-1', 'result', 1000);
    const listenerCount = bus.listenerCount('child:child-1');

    await vi.advanceTimersByTimeAsync(1000);

    await expect(waiting).resolves.toBeNull();
    expect(bus.listenerCount('child:child-1')).toBe(listenerCount - 1);
  });

  it('resolves null on timeout and clears its timer', async () => {
    const waiting = bus.waitForParentMessage('child-1', 'result', 1000);

    await vi.advanceTimersByTimeAsync(1000);
    await waiting;

    // A pending timer would keep the process alive; none may remain.
    expect(vi.getTimerCount()).toBe(0);
  });

  it('resolves an incoming message of the expected type', async () => {
    const waiting = bus.waitForIncomingMessage('child-1', 'input', 1000);

    bus.sendToChild('child-1', { type: 'input', payload: 'go' });

    await expect(waiting).resolves.toMatchObject({ type: 'input', payload: 'go' });
  });

  it('ignores an incoming message of another type', async () => {
    const waiting = bus.waitForIncomingMessage('child-1', 'input', 1000);

    bus.sendToChild('child-1', task());

    await vi.advanceTimersByTimeAsync(1000);
    await expect(waiting).resolves.toBeNull();
  });

  it('removes its incoming handler after resolving', async () => {
    const before = (bus as any).childIncomingHandlers.get('child-1')?.length ?? 0;
    const waiting = bus.waitForIncomingMessage('child-1', 'input', 1000);

    expect((bus as any).childIncomingHandlers.get('child-1')).toHaveLength(before + 1);

    bus.sendToChild('child-1', { type: 'input', payload: 'go' });
    await waiting;

    expect((bus as any).childIncomingHandlers.get('child-1') ?? []).toHaveLength(before);
  });

  it('resolves null on timeout and clears its timer (incoming)', async () => {
    const waiting = bus.waitForIncomingMessage('child-1', 'input', 1000);

    await vi.advanceTimersByTimeAsync(1000);
    await waiting;

    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not leak a listener when two waiters race for the same type', async () => {
    const first = bus.waitForParentMessage('child-1', 'result', 1000);
    const second = bus.waitForParentMessage('child-1', 'result', 1000);
    const during = bus.listenerCount('child:child-1');

    bus.sendToParent(result(), 'child-1');
    await Promise.all([first, second]);

    expect(bus.listenerCount('child:child-1')).toBe(during - 2);
  });
});

describe('MessageBus — lifecycle', () => {
  let bus: MessageBus;

  beforeEach(() => {
    bus = new MessageBus();
  });

  it('clears every handler of a child', () => {
    const handler = vi.fn();
    const incoming = vi.fn();
    bus.onChildMessage('child-1', handler);
    bus.onIncomingMessage('child-1', incoming);

    bus.clearChild('child-1');
    bus.sendToChild('child-1', task());

    expect(handler).not.toHaveBeenCalled();
    expect(incoming).not.toHaveBeenCalled();
  });

  it('clearing an unknown child is a no-op', () => {
    expect(() => bus.clearChild('ghost')).not.toThrow();
  });

  it('keeps other children after clearing one', () => {
    const kept = vi.fn();
    bus.onChildMessage('child-1', vi.fn());
    bus.onChildMessage('child-2', kept);

    bus.clearChild('child-1');
    bus.sendToChild('child-2', task());

    expect(kept).toHaveBeenCalledTimes(1);
  });
});

describe('the shared messageBus singleton', () => {
  it('is a MessageBus instance', () => {
    expect(messageBus).toBeInstanceOf(MessageBus);
  });

  it('is the same instance for every importer (one bus per process)', async () => {
    const again = await import('../message-bus.js');
    expect(again.messageBus).toBe(messageBus);
  });
});
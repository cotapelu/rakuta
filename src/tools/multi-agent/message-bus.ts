import { EventEmitter } from 'node:events';
import type { ParentToChildMessage, ChildToParentMessage, MessageEnvelope } from './types.js'; // removed unused message types

type ParentToChildHandler = (msg: ParentToChildMessage, envelope: MessageEnvelope<ParentToChildMessage>) => void;
type ChildToParentHandler = (msg: ChildToParentMessage, envelope: MessageEnvelope<ChildToParentMessage>) => void;

export class MessageBus extends EventEmitter {
  private parentToChildHandlers = new Map<string, ParentToChildHandler[]>();
  private childToParentHandlers: ChildToParentHandler[] = [];
  private childIncomingHandlers = new Map<string, ((msg: ParentToChildMessage) => void)[]>();

  private readonly CORRELATION_ID_RANDOM_SLICE_START = 2;
  // eslint-disable-next-line no-magic-numbers
  private readonly CORRELATION_ID_RANDOM_SLICE_END = 9;
  // eslint-disable-next-line no-magic-numbers
  private readonly DEFAULT_TIMEOUT_MS = 30000;
  // eslint-disable-next-line no-magic-numbers
  private readonly RADIX_BASE_36 = 36;

  private generateCorrelationId(): string {
    return `${Date.now()}-${Math.random().toString(this.RADIX_BASE_36).slice(this.CORRELATION_ID_RANDOM_SLICE_START, this.CORRELATION_ID_RANDOM_SLICE_END)}`;
  }

  private createEnvelope<M extends ParentToChildMessage | ChildToParentMessage>(
    from: 'parent' | 'child',
    to: string,
    message: M
  ): MessageEnvelope<M> {
    return {
      from,
      to,
      type: message.type,
      payload: ('payload' in message ? message.payload : undefined) as MessageEnvelope<M>['payload'],
      timestamp: new Date().toISOString(),
      correlationId: this.generateCorrelationId(),
    };
  }

  sendToChild(childId: string, message: ParentToChildMessage): void {
    const envelope = this.createEnvelope('parent', childId, message);

    const handlers = this.parentToChildHandlers.get(childId) ?? [];
    for (const handler of handlers) {
      handler(message, envelope);
    }

    const incomingHandlers = this.childIncomingHandlers.get(childId) ?? [];
    for (const handler of incomingHandlers) {
      handler(message);
    }

    this.emit(`child:${childId}`, envelope);
    this.emit('message', envelope);
  }

  broadcastToAll(message: ParentToChildMessage): void {
    for (const childId of this.parentToChildHandlers.keys()) {
      this.sendToChild(childId, message);
    }
  }

  onChildMessage(childId: string, handler: (msg: ParentToChildMessage, envelope: MessageEnvelope<ParentToChildMessage>) => void): () => void {
    const handlers = this.parentToChildHandlers.get(childId) ?? [];
    handlers.push(handler);
    this.parentToChildHandlers.set(childId, handlers);

    return () => {
      const idx = handlers.indexOf(handler);
      if (idx >= 0) handlers.splice(idx, 1);
    };
  }

  onIncomingMessage(childId: string, handler: (msg: ParentToChildMessage) => void): () => void {
    const handlers = this.childIncomingHandlers.get(childId) ?? [];
    handlers.push(handler);
    this.childIncomingHandlers.set(childId, handlers);

    return () => {
      const idx = handlers.indexOf(handler);
      if (idx >= 0) handlers.splice(idx, 1);
    };
  }

  /**
   * Subscribe to child→parent messages. Returns an unsubscribe function, like
   * `onChildMessage`/`onIncomingMessage`.
   *
   * Cycle 50: this was missing while `sendToParent` iterated the handler array
   * it populates — so the array was ALWAYS empty and every child→parent message
   * reached only the `parent` EventEmitter channel. The bus now has both paths,
   * and they are covered by tests.
   */
  onParentMessage(handler: ChildToParentHandler): () => void {
    this.childToParentHandlers.push(handler);
    return () => {
      const idx = this.childToParentHandlers.indexOf(handler);
      if (idx >= 0) this.childToParentHandlers.splice(idx, 1);
    };
  }

  sendToParent(message: ChildToParentMessage, childId: string): void {
    const envelope = this.createEnvelope('child', 'parent', message);

    for (const handler of this.childToParentHandlers) {
      handler(message, envelope);
    }
    // Cycle 50: this emitted only `parent`, while `waitForParentMessage` listens
    // on `child:<id>`. The two channels never met, so EVERY awaitResult timed out
    // even when the child had already answered. The child id is the link.
    this.emit(`child:${childId}`, envelope);
    this.emit(`parent`, envelope);
    this.emit('message', envelope);
  }

  waitForParentMessage<T extends ChildToParentMessage['type']>(
    childId: string,
    type: T,
    timeoutMs = this.DEFAULT_TIMEOUT_MS
  ): Promise<Extract<ChildToParentMessage, { type: T }> | null> {
    return waitForMessage<T>(this, `child:${childId}`, type, timeoutMs) as Promise<Extract<ChildToParentMessage, { type: T }> | null>;
  }

  waitForIncomingMessage(
    childId: string,
    type: ParentToChildMessage['type'],
    timeoutMs = this.DEFAULT_TIMEOUT_MS
  ): Promise<ParentToChildMessage | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), timeoutMs);

      const handler = (msg: ParentToChildMessage) => {
        if (msg.type === type) {
          clearTimeout(timer);
          const handlers = this.childIncomingHandlers.get(childId) ?? [];
          const idx = handlers.indexOf(handler);
          if (idx >= 0) handlers.splice(idx, 1);
          resolve(msg);
        }
      };

      const handlers = this.childIncomingHandlers.get(childId) ?? [];
      handlers.push(handler);
      this.childIncomingHandlers.set(childId, handlers);
    });
  }

  clearChild(childId: string): void {
    this.parentToChildHandlers.delete(childId);
    this.childIncomingHandlers.delete(childId);
  }
}

function waitForMessage<T extends string>(
  bus: MessageBus,
  eventName: string,
  type: T,
  timeoutMs: number
): Promise<{ type: string } & Record<string, unknown> | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      bus.off(eventName, listener);
      resolve(null);
    }, timeoutMs);

    const listener = (envelope: unknown) => {
      const msg = envelope as MessageEnvelope<ParentToChildMessage | ChildToParentMessage>;
      if (msg.from === 'child' && msg.to === 'parent' && msg.type === type) {
        clearTimeout(timer);
        bus.off(eventName, listener);
        resolve(msg as unknown as { type: string } & Record<string, unknown>);
      }
    };

    bus.on(eventName, listener);
  });
}

export const messageBus = new MessageBus();

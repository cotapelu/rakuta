import { Worker } from 'node:worker_threads';
import { shutdownWorker } from '../../utils/worker-cleanup.js';
import { firstExistingFile } from '../../utils/asset-path.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { messageBus } from './message-bus.js';
import type { ChildConfig, ChildInfo, ChildStatus, ChildType, ChildToParentMessage, ParentToChildMessage, ParentConfig } from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface ChildInstance {
  config: ChildConfig;
  worker: Worker | null;
  status: ChildStatus;
  startedAt?: string;
  completedAt?: string;
  error?: string;
  result?: unknown;
  messageQueue: ParentToChildMessage[];
}

/** Parameters accepted when a child agent is spawned. */
type SpawnChildParams = {
  type: ChildType;
  mission: string;
  context: Record<string, unknown>;
  tools: string[];
};

/** Apply a worker message to the state of a child instance. */
function applyWorkerMessage(instance: ChildInstance, msg: unknown): void {
  const message = msg as ChildToParentMessage | undefined;
  if (!message) return;
  switch (message.type) {
    case 'progress':
      // Progress checkpoints are informational; child state is unchanged.
      break;
    case 'question':
      instance.status = 'waiting-input';
      break;
    case 'result':
      instance.status = 'completed';
      instance.completedAt = new Date().toISOString();
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- payload nullish fallback intentional
      instance.result = message.payload?.output;
      break;
    case 'error':
      instance.status = 'error';
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- payload nullish fallback intentional
      instance.error = message.payload?.message;
      break;
    default:
      break;
  }
}

export class MultiAgentRuntime {
  children = new Map<string, ChildInstance>();
  private childCounter = 0;
  parentConfig: ParentConfig | null = null;

  setParentAgent(_agent: unknown): void {
    // parent agent reference not currently used
  }

  setParentConfig(config: ParentConfig): void {
    this.parentConfig = config;
  }

  /** Build the immutable configuration of a new child. */
  private createChildConfig(
    childId: string,
    params: { type: ChildType; mission: string; context: Record<string, unknown>; tools: string[] },
  ): ChildConfig {
    return {
      id: childId,
      type: params.type,
      mission: params.mission,
      context: params.context,
      tools: params.tools,
      createdAt: new Date().toISOString(),
    };
  }

  /**
   * Every path the child worker script can live in, across build layouts.
   *
   * `vp pack` flattens this module into a chunk at the root of `dist/`, so the
   * worker bundled at `dist/tools/multi-agent/worker/child-worker.js` is one
   * segment deeper than `join(__dirname, 'worker', 'child-worker.js')` computes.
   */
  private workerCandidates(): string[] {
    return [
      path.join(__dirname, 'worker', 'child-worker.js'),
      path.join(__dirname, 'tools', 'multi-agent', 'worker', 'child-worker.js'),
    ];
  }

  /** Create the worker thread that runs the child agent. */
  private createWorker(childId: string, config: ChildConfig, params: SpawnChildParams): Worker {
    const workerPath = firstExistingFile(this.workerCandidates())
      ?? path.join(__dirname, 'worker', 'child-worker.js');
    return new Worker(workerPath, {
      workerData: {
        childId,
        config,
        services: this.parentConfig?.services,
        sessionManager: this.parentConfig?.sessionManager,
        model: this.parentConfig?.model,
        thinkingLevel: this.parentConfig?.thinkingLevel,
        mission: params.mission,
        context: params.context,
        tools: params.tools,
      },
    });
  }

  async spawnChild(params: SpawnChildParams): Promise<string> {
    await Promise.resolve();
    if (!this.parentConfig) {
      throw new Error('Parent config not set. Call setParentConfig() first.');
    }
    this.childCounter++;
    const childId = createChildId(this.childCounter);
    const config = this.createChildConfig(childId, params);
    const instance = createChildInstance(config);
    this.children.set(childId, instance);
    const worker = this.createWorker(childId, config, params);
    initializeChildInstance(instance, worker, childId, this);
    this.sendToChild(childId, {
      type: 'task',
      payload: { mission: params.mission, context: params.context, tools: params.tools },
    });
    return childId;
  }

  /** Register the worker event handlers for a child. */
  attachWorkerHandlers(childId: string, worker: Worker): void {
    worker.on('message', (msg) => this.handleWorkerMessage(childId, msg));
    worker.on('error', (err: Error) => this.handleWorkerError(childId, err));
    worker.on('exit', (code: number) => this.handleWorkerExit(childId, code));
  }

  private handleWorkerMessage(childId: string, msg: unknown): void {
    const instance = this.children.get(childId);
    if (!instance) return;
    applyWorkerMessage(instance, msg);
    // Forward worker message lên messageBus để awaitResult có thể nhận được.
    const message = msg as ChildToParentMessage | undefined;
    if (message) {
      messageBus.sendToParent(message, childId);
    }
  }

  private handleWorkerError(childId: string, err: Error): void {
    const instance = this.children.get(childId);
    if (instance) {
      instance.status = 'error';
      instance.error = err.message;
    }
  }

  private handleWorkerExit(childId: string, code: number): void {
    const instance = this.children.get(childId);
    if (instance && instance.status === 'running') {
      instance.status = code === 0 ? 'completed' : 'error';
      instance.completedAt = new Date().toISOString();
      if (code !== 0 && !instance.error) {
        instance.error = `Worker exited with code ${code}`;
      }
    }
  }

  sendToChild(childId: string, message: ParentToChildMessage): void {
    const instance = this.children.get(childId);
    if (!instance) {
      throw new Error(`Child not found: ${childId}`);
    }

    if (instance.worker) {
      instance.worker.postMessage(message);
    } else {
      instance.messageQueue.push(message);
    }
  }

  getChild(childId: string): ChildInfo | null {
    const instance = this.children.get(childId);
    if (!instance) return null;

    const childInfo: ChildInfo = {
      id: instance.config.id,
      type: instance.config.type,
      status: instance.status,
      mission: instance.config.mission,
      createdAt: instance.config.createdAt,
      result: instance.result,
    };
    if (instance.startedAt !== undefined) childInfo.startedAt = instance.startedAt;
    if (instance.completedAt !== undefined) childInfo.completedAt = instance.completedAt;
    if (instance.error !== undefined) childInfo.error = instance.error;
    return childInfo;
  }

  listChildren(status?: ChildStatus): ChildInfo[] {
    const result: ChildInfo[] = [];
    for (const instance of this.children.values()) {
      if (!status || instance.status === status) {
        const child = this.getChild(instance.config.id);
      if (child) result.push(child);
      }
    }
    return result.sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));
  }

  async terminateChild(childId: string, force = false): Promise<void> {
    await terminateChildHelper(this, childId, force);
  }

  onChildMessage(_childId: string, _handler: (msg: unknown) => void): () => void {
    return () => {};
  }
}

async function terminateWorkerGracefully(worker: Worker): Promise<void> {
  worker.postMessage({ type: 'cancel' });
  await new Promise((resolve) => setTimeout(resolve, 1000));
  if (worker.threadId !== 0) {
    void shutdownWorker(worker);
  }
}

async function terminateChildHelper(runtime: MultiAgentRuntime, childId: string, force = false): Promise<void> {
  const instance = runtime.children.get(childId);
  if (!instance) {
    throw new Error(`Child not found: ${childId}`);
  }

  if (instance.worker) {
    if (force) {
      void shutdownWorker(instance.worker);
    } else {
      await terminateWorkerGracefully(instance.worker);
    }
  }

  instance.status = 'terminated';
  instance.completedAt = new Date().toISOString();
}

export const multiAgentRuntime = new MultiAgentRuntime();

function createChildId(counter: number): string {
  return `child-${counter}-${Date.now()}`;
}

function createChildInstance(config: ChildConfig): ChildInstance {
  return { config, worker: null, status: 'starting', messageQueue: [] };
}

function initializeChildInstance(instance: ChildInstance, worker: Worker, childId: string, runtime: MultiAgentRuntime): void {
  instance.worker = worker;
  instance.status = 'running';
  instance.startedAt = new Date().toISOString();
  runtime.attachWorkerHandlers(childId, worker);
  // Flush tin nhắn đã được xếp hàng trước khi worker sẵn sàng.
  while (instance.messageQueue.length > 0) {
    const queued = instance.messageQueue.shift();
    if (queued !== undefined) {
      worker.postMessage(queued);
    }
  }
}

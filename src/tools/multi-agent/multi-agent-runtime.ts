import {
  createAgentSessionRuntime,
  createAgentSessionFromServices,
  SessionManager,
  type AgentSession,
  type AgentSessionRuntime,
  type CreateAgentSessionRuntimeResult,
  type SessionStartEvent,
} from '@earendil-works/pi-coding-agent';
import { messageBus } from './message-bus.js';
import { setCurrentChildId } from './child-tools.js';
import type {
  ChildConfig,
  ChildInfo,
  ChildStatus,
  ChildType,
  ParentConfig,
  ParentToChildMessage,
} from './types.js';

interface ChildInstance {
  config: ChildConfig;
  runtime: AgentSessionRuntime;
  status: ChildStatus;
  startedAt?: string;
  completedAt?: string;
  error?: string;
  result?: unknown;
  messageQueue: ParentToChildMessage[];
  findings: unknown[];
  pendingResults: unknown[];
}

type SpawnChildParams = {
  type: ChildType;
  mission: string;
  context: Record<string, unknown>;
  tools: string[];
};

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

  async spawnChild(params: SpawnChildParams): Promise<string> {
    const services = this.getRequiredServices();
    this.childCounter++;
    const childId = `child-${this.childCounter}-${Date.now()}`;
    const config = this.createChildConfig(childId, params);

    const instance = await this.createChildInstance(services, config);
    this.children.set(childId, instance);

    this.sendToChild(childId, {
      type: 'task',
      payload: { mission: params.mission, context: params.context, tools: params.tools },
    });

    return childId;
  }

  private async createChildInstance(
    services: NonNullable<ParentConfig['services']>,
    config: ChildConfig,
  ): Promise<ChildInstance> {
    const childSessionManager = SessionManager.inMemory(services.cwd);
    const childFactory = this.buildChildFactory(services, childSessionManager);

    const runtime = await createAgentSessionRuntime(childFactory, {
      cwd: services.cwd,
      agentDir: services.agentDir,
      sessionManager: childSessionManager,
    });

    return {
      config,
      runtime,
      status: 'running',
      startedAt: new Date().toISOString(),
      messageQueue: [],
      findings: [],
      pendingResults: [],
    };
  }

  private getRequiredServices(): NonNullable<ParentConfig['services']> {
    if (!this.parentConfig?.services) {
      throw new Error('Parent config not set. Call setParentConfig() first.');
    }
    return this.parentConfig.services;
  }

  private buildChildFactory(
    services: NonNullable<ParentConfig['services']>,
    childSessionManager: SessionManager,
  ): () => Promise<CreateAgentSessionRuntimeResult> {
    const sessionStartEvent: SessionStartEvent = {
      type: 'session_start',
      reason: 'fork',
    };

    return async (): Promise<CreateAgentSessionRuntimeResult> => {
      const result = await createAgentSessionFromServices({
        services,
        sessionManager: childSessionManager,
        sessionStartEvent,
      });
      return {
        session: result.session,
        services,
        diagnostics: services.diagnostics,
        extensionsResult: result.extensionsResult,
        ...(result.modelFallbackMessage !== undefined
          ? { modelFallbackMessage: result.modelFallbackMessage }
          : {}),
      };
    };
  }

  sendToChild(childId: string, message: ParentToChildMessage): void {
    const instance = this.children.get(childId);
    if (!instance) {
      throw new Error(`Child not found: ${childId}`);
    }

    if (message.type === 'task') {
      void this.runTask(instance, message.payload);
    } else if (message.type === 'cancel') {
      instance.status = 'terminated';
      instance.completedAt = new Date().toISOString();
    } else {
      instance.messageQueue.push(message);
    }
  }

  private async runTask(
    instance: ChildInstance,
    payload: { mission: string; context: Record<string, unknown>; tools: string[] },
  ): Promise<void> {
    setCurrentChildId(instance.config.id);

    const findingUnsub = this.registerFindingListener(instance);

    try {
      await this.handleTaskSuccess(instance, payload, findingUnsub);
    } catch (err: unknown) {
      findingUnsub();
      this.handleTaskError(instance, err);
    }
  }

  private async handleTaskSuccess(
    instance: ChildInstance,
    payload: { mission: string; context: Record<string, unknown>; tools: string[] },
    findingUnsub: () => void,
  ): Promise<void> {
    const session = instance.runtime.session;
    const text = this.buildPromptText(payload);

    const output = await this.waitForAssistantOutput(session, text);

    findingUnsub();

    instance.result = output;
    instance.status = 'completed';
    instance.completedAt = new Date().toISOString();

    instance.pendingResults.push({
      type: 'result',
      payload: { output: output ?? '(no output)', childId: instance.config.id, findings: instance.findings },
    });

    messageBus.sendToParent(
      {
        type: 'result',
        payload: { output: output ?? '(no output)', childId: instance.config.id, findings: instance.findings },
      },
      instance.config.id,
    );
  }

  private buildPromptText(
    payload: { mission: string; context: Record<string, unknown>; tools: string[] },
  ): string {
    return `Mission: ${payload.mission}\nContext: ${JSON.stringify(payload.context)}\nTools: ${JSON.stringify(payload.tools)}\n\nKhi tìm được vấn đề, hãy gọi emitFinding để báo ngay cho mẹ. Không cần đợi đến cuối.`;
  }

  private waitForAssistantOutput(
    session: AgentSession,
    text: string,
  ): Promise<string | null> {
    return new Promise((resolve, reject) => {
      const unsub = session.subscribe((event: unknown) => {
        const ev = event as { type: string; messages?: unknown[] };
        if (ev.type === 'agent_end') {
          const messages = ev.messages ?? [];
          let lastAssistant: unknown = undefined;
          for (let i = messages.length - 1; i >= 0; i--) {
            if ((messages[i] as { role?: string }).role === 'assistant') {
              lastAssistant = messages[i];
              break;
            }
          }
          resolve(lastAssistant ? extractText((lastAssistant as { content?: unknown }).content) : null);
          unsub();
        }
      });

      session.prompt(text).catch(reject);
    });
  }

  private handleTaskError(instance: ChildInstance, err: unknown): void {
    instance.status = 'error';
    instance.completedAt = new Date().toISOString();
    instance.error = err instanceof Error ? err.message : String(err);

    messageBus.sendToParent(
      {
        type: 'error',
        payload: { message: instance.error, recoverable: false, childId: instance.config.id },
      },
      instance.config.id,
    );
  }

  private registerFindingListener(instance: ChildInstance): () => void {
    return messageBus.onParentMessage((msg: unknown) => {
      const finding = msg as { type: string; payload: unknown };
      if (
        finding.type === 'finding' &&
        typeof finding.payload === 'object' &&
        finding.payload !== null &&
        (finding.payload as { childId?: string }).childId === instance.config.id
      ) {
        instance.findings.push(finding.payload);
      }
    });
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

  onChildFinding(
    childId: string,
    handler: (finding: {
      childId: string;
      file: string;
      line?: number;
      snippet?: string;
      severity: 'info' | 'warning' | 'error';
      message: string;
    }) => void
  ): () => void {
    return messageBus.onParentMessage((msg: unknown) => {
      const finding = msg as { type: string; payload: unknown };
      if (
        finding.type === 'finding' &&
        typeof finding.payload === 'object' &&
        finding.payload !== null &&
        (finding.payload as { childId?: string }).childId === childId
      ) {
        handler(finding.payload as {
          childId: string;
          file: string;
          line?: number;
          snippet?: string;
          severity: 'info' | 'warning' | 'error';
          message: string;
        });
      }
    });
  }

  getChildFindings(childId: string): unknown[] | null {
    const instance = this.children.get(childId);
    return instance?.findings ?? null;
  }

  /**
   * Lấy kết quả mà child đã tự emit (push qua messageBus) nhưng mẹ chưa đọc.
   * Trả về result mới nhất và xóa khỏi buffer. Nếu chưa có result nào → trả về null.
   */
  async takeChildResult(childId: string): Promise<{ status: ChildStatus; result: unknown; output: unknown } | null> {
    await Promise.resolve();
    const instance = this.children.get(childId);
    if (!instance) return null;

    const pending = instance.pendingResults.shift() as { type: string; payload: unknown } | undefined;
    if (!pending) {
      return {
        status: instance.status,
        result: instance.result,
        output: instance.result,
      };
    }

    const payload = pending.payload as { output?: unknown; childId?: string; findings?: unknown[] } | undefined;
    return {
      status: instance.status,
      result: payload?.output ?? instance.result,
      output: payload?.output ?? instance.result,
    };
  }

  getChildRuntime(childId: string): AgentSessionRuntime | null {
    const instance = this.children.get(childId);
    return instance?.runtime ?? null;
  }
}

async function terminateChildHelper(runtime: MultiAgentRuntime, childId: string, _force = false): Promise<void> {
  const instance = runtime.children.get(childId);
  if (!instance) {
    throw new Error(`Child not found: ${childId}`);
  }

  try {
    await instance.runtime.dispose();
  } catch {
    // ignore dispose errors
  }

  instance.status = 'terminated';
  instance.completedAt = new Date().toISOString();
}

function extractText(content: unknown): string {
  if (Array.isArray(content)) {
    return content
      .filter((c: unknown) => c && (c as { type?: string }).type === 'text')
      .map((c: unknown) => (c as { text?: string }).text ?? '')
      .join('');
  }
  if (typeof content === 'string') {
    return content;
  }
  return '';
}

export const multiAgentRuntime = new MultiAgentRuntime();

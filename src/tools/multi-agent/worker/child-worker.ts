import { parentPort, workerData } from 'node:worker_threads';
import {
  createAgentSessionFromServices,
  type AgentSessionServices,
  type CreateAgentSessionResult,
  type SessionManager,
} from '@earendil-works/pi-coding-agent';
import { messageBus } from '../message-bus.js';
import { setCurrentChildId } from '../child-tools.js';
import type { ChildConfig, InputMessage } from '../types.js';

type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh";

export interface WorkerData {
  config: ChildConfig;
  services: AgentSessionServices;
  sessionManager: SessionManager;
  model?: string;
  thinkingLevel?: ThinkingLevel;
  mission: string;
  context: Record<string, unknown>;
  tools: string[];
}

const data = (workerData as WorkerData) ?? ({} as WorkerData);
const { config } = data;

setCurrentChildId(config?.id ?? '');

// parentPort is guaranteed non-null in worker_threads context
const port: MessagePort = parentPort!;

export function parseModel(modelStr: string): { provider: string; id: string } {
  const i = modelStr.indexOf('/');
  if (i > 0) return { provider: modelStr.slice(0, i), id: modelStr.slice(i + 1) };
  return { provider: 'anthropic', id: modelStr };
}

type SessionOptions = Parameters<typeof createAgentSessionFromServices>[0];

export function buildSessionOptions(data: WorkerData): SessionOptions {
  const servicesAny = data.services as unknown as {
    modelRuntime?: { getModel: (p: string, id: string) => unknown; getDefaultModel?: () => unknown };
    model?: unknown;
  };

  let resolvedModel: SessionOptions['model'] | undefined;
  if (data.model) {
    // Model được cấu hình rõ ràng (tùy chọn): parse provider/id từ chuỗi model.
    const { provider, id } = parseModel(data.model);
    resolvedModel = servicesAny.modelRuntime?.getModel(provider, id) as SessionOptions['model'];
    if (resolvedModel === undefined) throw new Error(`Model not found: ${data.model}`);
  } else {
    // KHÔNG hardcode model/provider/thinkingLevel.
    // Lấy model mặc định từ hệ thống cha qua services (đã có sẵn trong session).
    resolvedModel = (servicesAny.model ?? servicesAny.modelRuntime?.getDefaultModel?.()) as SessionOptions['model'];
    if (resolvedModel === undefined) {
      throw new Error('No model configured for child agent; parent session must provide a model.');
    }
  }

  const opts: SessionOptions = {
    services: data.services,
    sessionManager: data.sessionManager,
    model: resolvedModel,
    tools: data.tools,
  };
  if (data.thinkingLevel !== undefined) {
    opts.thinkingLevel = data.thinkingLevel;
  }
  return opts;
}

async function handleChildMessage(raw: unknown, session: CreateAgentSessionResult['session']): Promise<void> {
  const msg = raw as { type: string; payload?: unknown };

  if (msg.type === 'task') {
    const task = msg.payload as { mission: string; context: Record<string, unknown>; tools: string[] };
    try {
      const output = await session.prompt(
        `Mission: ${task.mission}\n\nContext:\n${JSON.stringify(task.context, null, 2)}\n\nTools: ${JSON.stringify(task.tools)}`
      );
      port.postMessage({ type: 'result', payload: { output, childId: config.id } });
      // KHÔNG DỪNG. Vẫn giữ port.on('message') để nhận task tiếp theo.
    } catch (err) {
      port.postMessage({
        type: 'error',
        payload: {
          message: err instanceof Error ? err.message : String(err),
          recoverable: false,
          childId: config.id,
        },
      });
      // Vẫn giữ loop, chờ task tiếp theo
    }
  } else if (msg.type === 'cancel') {
    port.postMessage({ type: 'error', payload: { message: 'Cancelled', recoverable: false } });
    process.exit(1);
  } else if (msg.type === 'input') {
    messageBus.sendToChild(config.id, msg as InputMessage);
  }
}

export async function main(): Promise<void> {
  try {
    const sessionOptions = buildSessionOptions(data);
    const { session } = await createAgentSessionFromServices(sessionOptions);

    port.postMessage({ type: 'ready', childId: config.id });

    port.on('message', (raw: unknown) => {
      void handleChildMessage(raw, session);
    });

    port.on('close', () => process.exit(0));
  } catch (err) {
    port.postMessage({
      type: 'error',
      payload: { message: err instanceof Error ? err.message : String(err), recoverable: false },
    });
    process.exit(1);
  }
}

if (process.env['VITEST'] !== 'true') {
  void main().catch((err) => {
    process.stderr.write(`child-worker crashed: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}

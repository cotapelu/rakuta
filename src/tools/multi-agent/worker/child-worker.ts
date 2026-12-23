import { parentPort, workerData } from 'node:worker_threads';
import {
  createAgentSessionFromServices,
  type AgentSessionServices,
  type SessionManager,
} from '@earendil-works/pi-coding-agent';
import { messageBus } from '../message-bus.js';
import { setCurrentChildId } from '../child-tools.js';
import type { ChildConfig, InputMessage } from '../types.js';

type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh";

interface WorkerData {
  config: ChildConfig;
  services: AgentSessionServices;
  sessionManager: SessionManager;
  model?: string;
  thinkingLevel?: ThinkingLevel;
  mission: string;
  context: Record<string, unknown>;
  tools: string[];
}

const data = workerData as WorkerData;
const { config, services, sessionManager, tools } = data;

setCurrentChildId(config.id);

const port = parentPort!;
if (!port) {
  throw new Error('Child worker requires parentPort');
}

function parseModel(modelStr: string): { provider: string; id: string } {
  const i = modelStr.indexOf('/');
  if (i > 0) return { provider: modelStr.slice(0, i), id: modelStr.slice(i + 1) };
  return { provider: 'anthropic', id: modelStr };
}

export async function main() {
  try {
    const servicesAny = services as unknown as {
      modelRuntime?: { getModel: (p: string, id: string) => unknown; getDefaultModel?: () => unknown };
      model?: unknown;
    };

    let resolvedModel: any;
    if (data.model) {
      // Model được cấu hình rõ ràng (tùy chọn): parse provider/id từ chuỗi model.
      const { provider, id } = parseModel(data.model);
      resolvedModel = servicesAny.modelRuntime?.getModel(provider, id);
      if (!resolvedModel) throw new Error(`Model not found: ${data.model}`);
    } else {
      // KHÔNG hardcode model/provider/thinkingLevel.
      // Lấy model mặc định từ hệ thống cha qua services (đã có sẵn trong session).
      resolvedModel = servicesAny.model ?? servicesAny.modelRuntime?.getDefaultModel?.();
      if (!resolvedModel) {
        throw new Error('No model configured for child agent; parent session must provide a model.');
      }
    }

    // ════════════════════════════════════════════════════════════════════
    // TẠO SESSION 1 LẦN — DÙNG LẠI CHO MỌI LOOP (giống InteractiveMode)
    // ═════════════════════════════════════════════════════════════════════
    const sessionOptions: Parameters<typeof createAgentSessionFromServices>[0] = {
      services,
      sessionManager,
      model: resolvedModel,
      tools,
    };
    if (data.thinkingLevel !== undefined) {
      sessionOptions.thinkingLevel = data.thinkingLevel;
    }
    const { session } = await createAgentSessionFromServices(sessionOptions);

    port.postMessage({ type: 'ready', childId: config.id });

    // ════════════════════════════════════════════════════════════════════
    // VÒNG LOOP CHÍNH — nhận task nhiều lần, không dừng sau 1 task
    // ════════════════════════════════════════════════════════════════════
    port.on('message', async (raw: unknown) => {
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

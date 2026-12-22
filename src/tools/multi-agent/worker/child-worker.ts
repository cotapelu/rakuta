import { parentPort, workerData } from 'node:worker_threads';
import {
  createAgentSessionFromServices,
  type AgentSession,
  type AgentSessionServices,
  type SessionManager,
} from '@earendil-works/pi-coding-agent';
import { messageBus, type MessageBus } from '../message-bus.js';
import { setCurrentChildId } from '../child-tools.js';
import type { ChildConfig, InputMessage } from '../types.js';

// ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh"
type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh";

interface WorkerData {
  config: ChildConfig;
  services: AgentSessionServices;
  sessionManager: SessionManager;
  model: string;
  thinkingLevel: string;
  mission: string;
  context: Record<string, unknown>;
  tools: string[];
}

const data = workerData as WorkerData;
const { config, services, sessionManager, model, thinkingLevel, mission, context, tools } = data;

setCurrentChildId(config.id);

const parentPortValue = parentPort;
if (!parentPortValue) {
  throw new Error('Child worker requires parentPort');
}
const port = parentPortValue;

function parseModel(modelStr: string): { provider: string; id: string } {
  const i = modelStr.indexOf('/');
  if (i > 0) return { provider: modelStr.slice(0, i), id: modelStr.slice(i + 1) };
  return { provider: 'anthropic', id: modelStr };
}

async function handleMessage(port: MessagePort, raw: unknown, session: AgentSession, mission: string, context: Record<string, unknown>, config: ChildConfig, messageBus: MessageBus): Promise<void> {
  const msg = raw as { type: string; payload?: unknown };
  if (msg.type === 'task') {
    try {
      const output = await session.prompt(`Mission: ${mission}\n\nContext:\n${JSON.stringify(context, null, 2)}`);
      port.postMessage({ type: 'result', payload: { output } });
    } catch (err) {
      port.postMessage({
        type: 'error',
        payload: { message: err instanceof Error ? err.message : String(err), recoverable: false },
      });
    }
  } else if (msg.type === 'cancel') {
    port.postMessage({ type: 'error', payload: { message: 'Cancelled', recoverable: false } });
    process.exit(1);
  } else if (msg.type === 'input') {
        messageBus.sendToChild(config.id, msg as InputMessage);
  }
}

async function main() {
  try {
    const { provider, id } = parseModel(model);
    const resolvedModel = (services).modelRuntime.getModel(provider, id);
    if (!resolvedModel) throw new Error(`Model not found: ${model}`);
    const { session } = await createAgentSessionFromServices({
      services,
      sessionManager,
      model: resolvedModel,
      thinkingLevel: thinkingLevel as ThinkingLevel,
      tools,
    });
    port.postMessage({ type: 'ready', childId: config.id });
    port.on('message', (raw) => { handleMessage(port, raw, session, mission, context, config, messageBus).catch(() => {}); });
    port.on('close', () => process.exit(0));
  } catch (err) {
    handleError(port, err);
  }
}

function handleError(port: MessagePort, err: unknown): void {
  port.postMessage({
    type: 'error',
    payload: { message: err instanceof Error ? err.message : String(err), recoverable: false },
  });
  process.exit(1);
}

// Worker entrypoint. main() already reports through the port and exits non-zero
// on its own failure path; catch here only so a rejection cannot escape as an
// unhandled rejection and terminate the worker before the message is flushed.
void main().catch((err) => {
  process.stderr.write(`child-worker crashed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
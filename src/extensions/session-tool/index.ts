import type { ExtensionAPI, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { MultiSessionManager } from './manager.js';
import { createSessionToolRouter } from './router.js';
import { getCurrentRuntime } from '../../runtime/context.js';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import { logger } from '../../logger.js';

let manager: MultiSessionManager | null = null;

export function initializeSessionTool(): void {
  if (manager) return;
  const runtime = getCurrentRuntime();
  const agentDir = getAgentDir();
  manager = new MultiSessionManager(runtime, {
    allowMultipleChildren: true,
    maxSessions: 0,
    persistPath: agentDir ? agentDir + '/sessions.json' : '',
  });
  logger.info('Session tool initialized');
}

function resolveManager(): MultiSessionManager {
  if (!manager) {
    initializeSessionTool();
    if (!manager) throw new Error('Session tool not initialized');
  }
  return manager;
}

export function resetSessionTool(): void {
  manager = null;
}

export function getSessionManager(): MultiSessionManager | null {
  return manager;
}

export function createSessionTool(): ToolDefinition {
  return createSessionToolRouter({ initialize: resolveManager });
}

// Extension wrapper
export default function sessionToolExtension(api: ExtensionAPI) {
  api.on("session_start", async (_event: unknown, _ctx: unknown) => {
    // The handler is async, so a throw here would surface as an UNHANDLED
    // REJECTION and the session tool would silently never be registered — the
    // failure would have no caller to report it to. Catch it and log at error
    // level (visible at the default `warn` gate) instead.
    try {
      api.registerTool(createSessionTool());
    } catch (error) {
      logger.error("Failed to register the session tool", { error: String(error) });
    }
  });
}
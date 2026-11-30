import type { ToolDefinition, ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { MultiSessionManager } from './manager.js';
import { createSessionToolRouter } from './router.js';
import { getCurrentRuntime } from '../../runtime/context.js';
import { logger } from '../../logger.js';

let manager: MultiSessionManager | null = null;

export function initializeSessionTool(): void {
  if (manager) return;
  const runtime = getCurrentRuntime();
  manager = new MultiSessionManager(runtime, {
    allowMultipleChildren: true,
    maxSessions: 0,
    persistPath: (runtime.services?.agentDir ? runtime.services.agentDir + '/sessions.json' : ''),
  });
  logger.info('Session tool initialized');
}

export function resolveManager(): MultiSessionManager {
  if (!manager) {
    initializeSessionTool();
    if (!manager) throw new Error('Session tool not initialized');
  }
  return manager;
}

export function resetSessionTool(): void {
  manager = null;
}

export function createSessionTool(): ToolDefinition {
  return createSessionToolRouter({ initialize: resolveManager });
}

export function getSessionManager(): MultiSessionManager | null {
  return manager;
}

// Extension wrapper
export default function sessionToolExtension(api: ExtensionAPI) {
  api.on('session_start', async (_event: unknown, _ctx: any) => {
    api.registerTool(createSessionTool());
  });
}
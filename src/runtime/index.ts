/**
 * Runtime barrel.
 *
 * Single entry point for everything related to the AgentSessionRuntime.
 * Prefer importing from here instead of reaching into individual files.
 */

export { createRuntimeFactory, type AgentSessionRuntime } from './factory.js';
export { createRuntime, initRuntime, shutdownRuntime, type RuntimeOptions } from './lifecycle.js';

export {
  setCurrentRuntime,
  getCurrentRuntime,
  getCurrentSession,
  getCurrentServices,
  getCurrentCwd,
  getCurrentDiagnostics,
  getCurrentAgentDir,
  getCurrentModel,
  getCurrentModelApi,
  getCurrentExtensionRunner,
  getCurrentSessionManager,
  getCurrentSessionFile,
  getCurrentSessionId,
  getCurrentSessionName,
  getCurrentActiveToolNames,
  getCurrentToolInfoList,
  getCurrentToolDefinition,
  getCurrentMessages,
  getCurrentModelFallbackMessage,
  getCurrentAuthStorage,
  getCurrentSettingsManager,
  getCurrentModelRegistry,
  getCurrentResourceLoader,
  clearCurrentRuntime,
} from './context.js';

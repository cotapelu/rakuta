/**
 * Runtime lifecycle for rakuta.
 *
 * Entry point used by `main.ts` to bootstrap the `AgentSessionRuntime`
 * from `@earendil-works/pi-coding-agent` and register it in the global context.
 */

import {
  createAgentSessionRuntime,
  getAgentDir,
  SessionManager,
  type AgentSessionRuntime,
} from '@earendil-works/pi-coding-agent';

import { createRuntimeFactory } from './factory.js';
import { setCurrentRuntime, getCurrentRuntime } from './context.js';
import { bootMark } from '../utils/boot-mark.js';

/** Options for creating a runtime. */
export interface RuntimeOptions {
  /** Working directory of the agent session. */
  cwd?: string;
  /** Explicit session file to resume. */
  sessionFile?: string;
  /** Resume the most recent session of the working directory. */
  resume?: boolean;
}

/**
 * Tạo runtime cho CLI, tôn trọng session được yêu cầu resume.
 */
export async function createRuntime(options: RuntimeOptions = {}): Promise<AgentSessionRuntime> {
  bootMark('createRuntime-start');
  const cwd = options.cwd ?? process.cwd();
  const sessionManager = createSessionManager(cwd, options);
  bootMark('createRuntime-after-sessionManager');
  const runtime = await createAgentSessionRuntime(createRuntimeFactory(), {
    cwd,
    agentDir: getAgentDir(),
    sessionManager,
  });
  bootMark('createRuntime-after-createAgentSessionRuntime');
  setCurrentRuntime(runtime);
  bootMark('createRuntime-end');
  return runtime;
}

function createSessionManager(cwd: string, options: RuntimeOptions): SessionManager {
  if (options.sessionFile) {
    return SessionManager.open(options.sessionFile);
  }
  if (options.resume) {
    return SessionManager.continueRecent(cwd);
  }
  return SessionManager.create(cwd);
}

/**
 * Initialize the agent runtime and return it.
 *
 * Alias of `createRuntime` kept for clarity at the call site.
 */
export const initRuntime = createRuntime;

/**
 * Shutdown / dispose the current runtime (call on process exit).
 */
export async function shutdownRuntime(): Promise<void> {
  const runtime = getCurrentRuntime() as AgentSessionRuntime | null;
  if (runtime) await runtime.dispose();
}

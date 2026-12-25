/**
 * Runtime factory for rakuta.
 *
 * Builds a `CreateAgentSessionRuntimeFactory` used by `createAgentSessionRuntime`
 * from `@earendil-works/pi-coding-agent`.
 *
 * Extracted from `src/main.ts` into `src/runtime/` so all runtime-related
 * code lives in one place.
 */

import {
  createAgentSessionServices,
  createAgentSessionFromServices,
  type SessionManager,
  type AgentSessionRuntime,
  type CreateAgentSessionRuntimeFactory,
  type CreateAgentSessionServicesOptions,
  type CreateAgentSessionFromServicesOptions,
  type CreateAgentSessionResult,
  type AgentSessionRuntimeDiagnostic,
} from '@earendil-works/pi-coding-agent';

import { defaultAssistantPrompt } from '../prompts/index.js';
import { detectProjectProfile, writeProjectProfile } from '../project-profile.js';
// The shared logger, not `extensions/utils/logger.js`: this runs before any
// extension exists, and the extension logger's console channel reaches stdout,
// which breaks the `--mode json` contract. The shared logger writes to stderr
// and is gated at `warn`, so the startup notice is silent by default.
import { logger } from '../logger.js';
import { bootMark } from '../utils/boot-mark.js';

/**
 * Detect the project profile and record it (never fatal).
 *
 * The profile drives the quality thresholds the codebase capabilities apply, so
 * a project that cannot be classified falls back to the medium defaults rather
 * than aborting startup.
 */
async function detectAndWriteProfile(cwd: string): Promise<void> {
  try {
    const profile = await detectProjectProfile(cwd);
    await writeProjectProfile(profile);
    bootMark('after-writeProjectProfile');
    logger.info('Project profile detected', {
      size: profile.size,
      risk: profile.risk,
      deployment: profile.deployment,
      team: profile.team,
    });
  } catch (err) {
    logger.warn('Project profile detection failed', { error: String(err) });
  }
}

/** The extension factories of the resource loader. */
type ExtensionFactories = NonNullable<
  NonNullable<CreateAgentSessionServicesOptions['resourceLoaderOptions']>['extensionFactories']
>;

/** The options of the SDK service creation. */
export function buildServicesOptions(
  cwd: string,
  agentDir: string | undefined,
  addonExtensions: ExtensionFactories
): CreateAgentSessionServicesOptions {
  const options: CreateAgentSessionServicesOptions = {
    cwd,
    resourceLoaderOptions: {
      promptsOverride: () => ({ prompts: [defaultAssistantPrompt], diagnostics: [] }),
      extensionFactories: [...addonExtensions],
    },
  };
  if (agentDir !== undefined) options.agentDir = agentDir;
  return options;
}

/** The services returned by the SDK. */
type AgentServices = Awaited<ReturnType<typeof createAgentSessionServices>>;

/** The options of the SDK session creation. */
export function buildSessionOptions(
  services: AgentServices,
  sessionManager: SessionManager,
  sessionStartEvent: CreateAgentSessionFromServicesOptions['sessionStartEvent'],
  tools: CreateAgentSessionFromServicesOptions['customTools']
): CreateAgentSessionFromServicesOptions {
  const options: CreateAgentSessionFromServicesOptions = {
    services,
    sessionManager,
  };
  if (sessionStartEvent !== undefined) options.sessionStartEvent = sessionStartEvent;
  if (tools !== undefined) options.customTools = tools;
  return options;
}

/** Assemble the runtime result of the factory. */
export function assembleRuntime(
  result: CreateAgentSessionResult,
  services: AgentServices,
): {
  session: CreateAgentSessionResult['session'];
  services: AgentServices;
  extensionsResult: CreateAgentSessionResult['extensionsResult'];
  diagnostics: AgentSessionRuntimeDiagnostic[];
  modelFallbackMessage?: string;
} {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- result nullish guard intentional
  if (result?.session === undefined) {
    throw new Error('createAgentSessionFromServices returned invalid result (missing session)');
  }

  const diagnostics: AgentSessionRuntimeDiagnostic[] = services.diagnostics;

  return {
    session: result.session,
    services,
    extensionsResult: result.extensionsResult,
    diagnostics,
    ...(result.modelFallbackMessage !== undefined
      ? { modelFallbackMessage: result.modelFallbackMessage }
      : {}),
  };
}

/**
 * Tạo runtime factory sử dụng addon đã đăng ký.
 */
interface RuntimeBuildResult {
  result: CreateAgentSessionResult;
  services: AgentServices;
}

async function loadAddons(cwd: string): Promise<{ tools: unknown; extensions: ExtensionFactories }> {
  // Deferred import to avoid circular dependency with extensions registry.
  const { registerAllAddon } = await import('../index.js');
  return registerAllAddon(cwd);
}

async function detectProfileAndBoot(cwd: string): Promise<void> {
  await detectAndWriteProfile(cwd);
  bootMark('after-detectAndWriteProfile');
}

async function createServicesFromAddons(cwd: string, agentDir: string, addonExtensions: ExtensionFactories): Promise<AgentServices> {
  const servicesOptions = buildServicesOptions(cwd, agentDir, addonExtensions);
  return await createAgentSessionServices(servicesOptions);
}

async function buildRuntimeFromOptions(options: Parameters<CreateAgentSessionRuntimeFactory>[0]): Promise<RuntimeBuildResult> {
  const { cwd, agentDir, sessionManager, sessionStartEvent } = options;

  bootMark('factory-start');

  await detectProfileAndBoot(cwd);

  const { tools, extensions: addonExtensions } = await loadAddons(cwd);
  bootMark('after-import-index');
  bootMark('after-registerAllAddon');
  const services = await createServicesFromAddons(cwd, agentDir, addonExtensions);
  bootMark('after-createAgentSessionServices');

  const sessionOptions = buildSessionOptions(services, sessionManager, sessionStartEvent, tools as CreateAgentSessionFromServicesOptions['customTools']);
  const result: CreateAgentSessionResult = await createAgentSessionFromServices(sessionOptions);
  bootMark('after-createAgentSessionFromServices');

  return { result, services };
}

export function createRuntimeFactory(): CreateAgentSessionRuntimeFactory {
  return async (options) => {
    const { result, services } = await buildRuntimeFromOptions(options);
    return assembleRuntime(result, services);
  };
}

export type { AgentSessionRuntime };
export { createAgentSessionServices, createAgentSessionFromServices };

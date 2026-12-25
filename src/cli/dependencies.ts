import { readFileSync, promises as fsp } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findPackageRoot } from "../utils/package-root.js";
import { readProgramName } from "../utils/program-name.js";
import { type CliOptions } from "./args.js";
import type { AgentSessionRuntime } from "@earendil-works/pi-coding-agent";
import { agentDir } from "./agent-dir.js";
import { type CliDependencies, type SessionOperations } from "./run.js";
import { findSession, projectSessionRoot } from "./session-store.js";
import { bootMark } from "../utils/boot-mark.js";

export function defaultSessionRoot(): string {
  return join(agentDir(), "sessions");
}

/** Session directory of the current working directory (SDK-compatible encoding). */
export function currentProjectSessionRoot(): string {
  return projectSessionRoot(agentDir(), process.cwd());
}

export function readPackageVersion(): string {
  try {
    // Walk up to the package root instead of a fixed `../../` hop: bundlers
    // inline this module into dist/cli.mjs, where the fixed hop would point
    // above the repository (Cycle 154: --version printed "unknown").
    const packagePath = join(findPackageRoot(dirname(fileURLToPath(import.meta.url))), "package.json");
    // eslint-disable-next-line node/no-sync -- sync fs used for package.json read at startup
    const content = readFileSync(packagePath, "utf8");
    return (JSON.parse(content) as { version?: string }).version ?? "unknown";
  } catch {
    return "unknown";
  }
}

async function resolveSessionFile(session: string, sessionRoot: string): Promise<string | undefined> {
  if (session.includes("/") || session.endsWith(".jsonl")) {
    try {
      await fsp.access(session);
      return session;
    } catch {
      return undefined;
    }
  }
  return findSession([currentProjectSessionRoot(), sessionRoot], session)?.filePath;
}

function markRunAgent(stage: string): number {
  bootMark(`runAgent-${stage}`);
  return 0;
}

async function selectMode(runtime: AgentSessionRuntime, options: CliOptions, message?: string): Promise<number> {
  if (message && (options.print || !process.stdout.isTTY)) {
    const { runPrintMode } = await import("@earendil-works/pi-coding-agent");
    return await runPrintMode(runtime, { mode: options.json ? "json" : "text", initialMessage: message });
  }
  const { InteractiveMode } = await import("@earendil-works/pi-coding-agent");
  await new InteractiveMode(runtime, { initialMessage: message ?? "" }).run();
  return 0;
}

export async function runAgent(options: CliOptions, message?: string): Promise<number> {
  markRunAgent('start');
  const { createRuntime } = await import("../main.js");
  markRunAgent('after-import-main');
  markRunAgent('after-import-sdk');
  const sessionRoot = defaultSessionRoot();
  const sessionFile = options.session ? await resolveSessionFile(options.session, sessionRoot) : undefined;
  markRunAgent('after-resolveSession');
  const runtime = await createRuntime({ sessionFile: sessionFile ?? "", resume: options.resume });
  markRunAgent('after-createRuntime');
  markRunAgent('before-interactiveMode');
  const result = await selectMode(runtime, options, message);
  markRunAgent('after-interactiveMode');
  return result;
}

/**
 * Session mutations are loaded on demand: the SDK session manager is only
 * needed for create/switch/rename/tag, never for list/info/delete.
 */
async function loadSessionOperations(): Promise<SessionOperations> {
  const operations = await import("./session-operations.js");
  return {
    create: operations.createSession,
    rename: operations.renameSession,
    tag: operations.tagSession,
    switch: operations.switchSession,
  };
}

export function createDefaultDependencies(): CliDependencies {
  return {
    write: (text: string) => process.stdout.write(`${text}\n`),
    writeError: (text: string) => process.stderr.write(`${text}\n`),
    version: readPackageVersion(),
    programName: readProgramName(),
    projectSessionRoot: currentProjectSessionRoot(),
    globalSessionRoot: defaultSessionRoot(),
    runAgent,
    sessionOperations: loadSessionOperations,
  };
}

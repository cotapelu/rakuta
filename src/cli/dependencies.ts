import { existsSync } from "node:fs";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findPackageRoot } from "../utils/package-root.js";
import { readProgramName } from "../utils/program-name.js";
import { type CliOptions } from "./args.js";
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
    const content = readFileSync(packagePath, "utf8");
    return (JSON.parse(content) as { version?: string }).version ?? "unknown";
  } catch {
    return "unknown";
  }
}

function resolveSessionFile(session: string, sessionRoot: string): string | undefined {
  if (session.includes("/") || session.endsWith(".jsonl")) {
    return existsSync(session) ? session : undefined;
  }
  return findSession([currentProjectSessionRoot(), sessionRoot], session)?.filePath;
}

export async function runAgent(options: CliOptions, message?: string): Promise<number> {
  bootMark('runAgent-start');
  // Loaded lazily so `--help`, `--version` and session commands never initialise
  // the SDK or the extensions: the SDK costs about two seconds to import.
  const { createRuntime } = await import("../main.js");
  bootMark('runAgent-after-import-main');
  const { InteractiveMode, runPrintMode } = await import("@earendil-works/pi-coding-agent");
  bootMark('runAgent-after-import-sdk');
  const sessionRoot = defaultSessionRoot();
  const sessionFile = options.session ? resolveSessionFile(options.session, sessionRoot) : undefined;
  bootMark('runAgent-after-resolveSession');
  const runtime = await createRuntime({ sessionFile, resume: options.resume });
  bootMark('runAgent-after-createRuntime');
  bootMark('runAgent-before-interactiveMode');
  if (message && (options.print || !process.stdout.isTTY)) {
    return runPrintMode(runtime, { mode: options.json ? "json" : "text", initialMessage: message });
  }
  await new InteractiveMode(runtime, { initialMessage: message }).run();
  bootMark('runAgent-after-interactiveMode');
  return 0;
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

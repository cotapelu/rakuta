import { type CliOptions, type SessionAction, parseCliArgs } from "./args.js";
import { renderHelp, renderSessionHelp } from "./help.js";
import { readProgramName } from "../utils/program-name.js";
import { deleteSession, findSession, listSessions, type SessionSummary } from "./session-store.js";
import { type SessionMutationResult } from "./session-mutations.js";
import { bootMark } from "../utils/boot-mark.js";

export interface SessionOperations {
  create(options: { cwd: string; sessionDir: string; name?: string; tags?: string[] }): Promise<SessionMutationResult>;
  rename(filePath: string, name: string): Promise<SessionMutationResult>;
  tag(options: { filePath: string; tags: string[]; remove?: boolean }): Promise<SessionMutationResult>;
  switch(filePath: string): Promise<SessionMutationResult>;
}

export interface CliDependencies {
  write(text: string): void;
  writeError(text: string): void;
  /** Command name shown in help and error hints; read from the package manifest. */
  programName?: string;
  version: string;
  /** Session directory of the current working directory. */
  projectSessionRoot: string;
  /** Root directory holding every project's sessions. */
  globalSessionRoot: string;
  runAgent(options: CliOptions, message?: string): Promise<number>;
  /** Session mutations; loaded lazily so list/info/delete never load the SDK runtime. */
  sessionOperations?: () => Promise<SessionOperations>;
}

export async function runCli(argv: string[], deps: CliDependencies): Promise<number> {
  bootMark('runCli-start');
  const command = await parseCliArgs(argv);
  bootMark('runCli-after-parseCliArgs');
  switch (command.kind) {
    case "help":
      deps.write(renderHelp(programName(deps)));
      return 0;
    case "version":
      deps.write(deps.version);
      return 0;
    case "metrics":
      // The --metrics fast path is handled in cli.ts before runCli is called;
      // this case keeps the switch exhaustive for callers that construct the
      // command through parseCliArgs directly.
      return 0;
    case "error":
      return reportError(command.message, deps);
    case "session":
      return await runSessionCommand(command.action, command.args, deps);
    case "agent":
      return deps.runAgent(command.options, command.message);
  }
}

/** The command name to show in messages, resolved once per process. */
function programName(deps: CliDependencies): string {
  return deps.programName ?? readProgramName();
}

function reportError(message: string, deps: CliDependencies): number {
  deps.writeError(`❌ ${message}`);
  deps.writeError(`Run '${programName(deps)} --help' to see the supported commands.`);
  return 1;
}

async function runSessionCommand(action: SessionAction, args: string[], deps: CliDependencies): Promise<number> {
  switch (action) {
    case "help":
      deps.write(renderSessionHelp(programName(deps)));
      return 0;
    case "list":
      return listSessionsCommand(args, deps);
    case "info":
      return sessionInfoCommand(args, deps);
    case "delete":
      return sessionDeleteCommand(args, deps);
    case "create":
      return sessionCreateCommand(args, deps);
    case "switch":
      return sessionSwitchCommand(args, deps);
    case "rename":
      return sessionRenameCommand(args, deps);
    case "tag":
      return sessionTagCommand(args, deps);
  }
}

function listSessionsCommand(args: string[], deps: CliDependencies): number {
  const all = args.includes("--all");
  const roots = all ? [deps.globalSessionRoot] : [deps.projectSessionRoot];
  const sessions = listSessions(roots);
  const scope = all ? deps.globalSessionRoot : deps.projectSessionRoot;
  if (sessions.length === 0) {
    deps.write(`No sessions found in ${scope}`);
    return 0;
  }
  deps.write(`Sessions in ${scope}:`);
  for (const session of sessions) {
    const name = session.name ? ` ${session.name}` : "";
    const tags = session.tags.length > 0 ? ` [${session.tags.join(", ")}]` : "";
    deps.write(`  ${session.id}${name}${tags}  ${session.timestamp}  ${session.cwd}`);
  }
  return 0;
}

function sessionInfoCommand(args: string[], deps: CliDependencies): number {
  const id = args[0];
  if (!id) {
    return reportError(`'${programName(deps)} session info' requires a session id.`, deps);
  }
  const session = findSession([deps.projectSessionRoot, deps.globalSessionRoot], id);
  if (!session) {
    return reportError(`No session matching '${id}'.`, deps);
  }
  deps.write(`id:       ${session.id}`);
  if (session.name) {
    deps.write(`name:     ${session.name}`);
  }
  if (session.tags.length > 0) {
    deps.write(`tags:     ${session.tags.join(", ")}`);
  }
  deps.write(`created:  ${session.timestamp}`);
  deps.write(`cwd:      ${session.cwd}`);
  deps.write(`file:     ${session.filePath}`);
  return 0;
}

function sessionDeleteCommand(args: string[], deps: CliDependencies): number {
  const id = args.find((argument) => argument !== "--yes");
  if (!id) {
    return reportError(`'${programName(deps)} session delete' requires a session id.`, deps);
  }
  if (!args.includes("--yes")) {
    return reportError("Deleting a session is irreversible; re-run with --yes to confirm.", deps);
  }
  if (!deleteSession([deps.projectSessionRoot, deps.globalSessionRoot], id)) {
    return reportError(`No session matching '${id}'.`, deps);
  }
  deps.write(`Deleted session ${id}`);
  return 0;
}

async function sessionCreateCommand(args: string[], deps: CliDependencies): Promise<number> {
  const operations = await loadSessionOperations(deps);
  if (!operations) {
    return reportError("Session creation is unavailable in this build.", deps);
  }
  const name = readFlagValue(args, "--name");
  const tags = readFlagValues(args, "--tag");
  try {
    const created = await operations.create({
      cwd: process.cwd(),
      sessionDir: deps.projectSessionRoot,
      name,
      tags,
    });
    deps.write(`Created session ${created.id}`);
    deps.write(`file:      ${created.filePath}`);
    if (created.tags.length > 0) {
      deps.write(`tags:      ${created.tags.join(", ")}`);
    }
    return 0;
  } catch (error: unknown) {
    return reportError(`Could not create the session: ${errorMessage(error)}`, deps);
  }
}

/** The session a mutating command targets, plus the operations it needs. */
type ResolvedSession = { session: SessionSummary; operations: SessionOperations };
/**
 * Either the resolved pair, or the exit code to return instead.
 *
 * A union rather than a throw: the caller's next line is `if (isExitCode(...))
 * return ...`, which keeps every command's failure path explicit and testable
 * instead of hiding it in an exception nobody reads.
 */
type SessionResolution = ResolvedSession | number;

/** True when the resolution is an exit code rather than the resolved pair. */
function isExitCode(resolution: SessionResolution): resolution is number {
  return typeof resolution === "number";
}

/**
 * Resolve the session a mutating command targets, and the operations it needs.
 *
 * Returns the exit code to report instead when either is missing. The three
 * commands that share this shape switch, rename and tag; create and delete
 * deliberately do not go through it, because one has no session to find and the
 * other needs no operations loader.
 */
async function resolveSessionAndOperations(
  deps: CliDependencies,
  id: string,
  action: string,
): Promise<SessionResolution> {
  const session = findSession([deps.projectSessionRoot, deps.globalSessionRoot], id);
  if (!session) return reportError(`No session matching '${id}'.`, deps);
  const operations = await loadSessionOperations(deps);
  if (!operations) return reportError(`Session ${action} is unavailable in this build.`, deps);
  return { session, operations };
}

async function sessionSwitchCommand(args: string[], deps: CliDependencies): Promise<number> {
  const id = args.find((argument) => !argument.startsWith("--"));
  if (!id) {
    return reportError(`'${programName(deps)} session switch' requires a session id.`, deps);
  }
  const resolved = await resolveSessionAndOperations(deps, id, "switching");
  if (isExitCode(resolved)) return resolved;
  try {
    const switched = await resolved.operations.switch(resolved.session.filePath);
    deps.write(`Switched to session ${switched.id}`);
    deps.write(`file:      ${switched.filePath}`);
    return 0;
  } catch (error: unknown) {
    return reportError(`Could not switch session: ${errorMessage(error)}`, deps);
  }
}

async function sessionRenameCommand(args: string[], deps: CliDependencies): Promise<number> {
  const positional = args.filter((argument) => !argument.startsWith("--"));
  const [id, name] = positional;
  if (!id || !name) {
    return reportError(`'${programName(deps)} session rename' requires a session id and a new name.`, deps);
  }
  const resolved = await resolveSessionAndOperations(deps, id, "renaming");
  if (isExitCode(resolved)) return resolved;
  try {
    const renamed = await resolved.operations.rename(resolved.session.filePath, name);
    deps.write(`Renamed session ${renamed.id} to '${name}'`);
    return 0;
  } catch (error: unknown) {
    return reportError(`Could not rename the session: ${errorMessage(error)}`, deps);
  }
}

async function sessionTagCommand(args: string[], deps: CliDependencies): Promise<number> {
  const positional = args.filter((argument) => !argument.startsWith("--"));
  const [id, ...tags] = positional;
  if (!id || tags.length === 0) {
    return reportError(`'${programName(deps)} session tag' requires a session id and at least one tag.`, deps);
  }
  const resolved = await resolveSessionAndOperations(deps, id, "tagging");
  if (isExitCode(resolved)) return resolved;
  try {
    const tagged = await resolved.operations.tag({
      filePath: resolved.session.filePath,
      tags,
      remove: args.includes("--remove"),
    });
    deps.write(`Tags for session ${tagged.id}: ${tagged.tags.join(", ") || "(none)"}`);
    return 0;
  } catch (error: unknown) {
    return reportError(`Could not tag the session: ${errorMessage(error)}`, deps);
  }
}

async function loadSessionOperations(deps: CliDependencies): Promise<SessionOperations | undefined> {
  if (!deps.sessionOperations) {
    return undefined;
  }
  try {
    return await deps.sessionOperations();
  } catch {
    return undefined;
  }
}

function readFlagValue(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  if (index === -1) {
    return undefined;
  }
  return args[index + 1];
}

function readFlagValues(args: string[], flag: string): string[] {
  const values: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === flag && args[index + 1]) {
      values.push(args[index + 1]);
      index += 1;
    }
  }
  return values;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

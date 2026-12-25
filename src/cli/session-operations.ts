import { promises as fsp } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import {
  TAG_ENTRY_TYPE,
  markSessionAsRecent,
  mergeTags,
  normalizeTags,
  readSessionTags,
  type SessionMutationResult,
} from "./session-mutations.js";

export interface CreateSessionOptions {
  cwd: string;
  sessionDir: string;
  name?: string;
  tags?: string[];
}

export interface TagSessionOptions {
  filePath: string;
  tags: string[];
  remove?: boolean;
}

/**
 * Create a new session file for the given project. The SDK only persists a
 * session once an entry is appended, so a session-info entry is written to
 * materialise the file.
 */
export async function createSession(options: CreateSessionOptions): Promise<SessionMutationResult> {
  await ensureSessionDir(options.sessionDir);
  const draftPath = createDraftPath(options.sessionDir);
  await writeDraftFile(draftPath);
  const opened = openSession(draftPath, options.cwd);
  const id = opened.getSessionId();
  const header = await readSessionHeader(draftPath);
  const filePath = finalFilePath(options.sessionDir, header, id);
  await renameDraft(draftPath, filePath);
  opened.setSessionFile(filePath);
  applyMetadata(opened, options.name, options.tags ?? []);
  return { id, filePath, tags: normalizeTags(options.tags ?? []) };
}

/** Ensure the session directory exists (fresh installs). */
async function ensureSessionDir(sessionDir: string): Promise<void> {
  await fsp.mkdir(sessionDir, { recursive: true });
}

/** Build the temporary draft path for a new session file. */
function createDraftPath(sessionDir: string): string {
  return join(sessionDir, `.pending-${randomUUID()}.jsonl`);
}

/** Write an empty draft file so the SDK can fill in the session header. */
async function writeDraftFile(draftPath: string): Promise<void> {
  await fsp.writeFile(draftPath, "", { flag: "wx" });
}

/** Open a session draft and return the SessionManager instance. */
function openSession(draftPath: string, cwd: string): ReturnType<typeof SessionManager.open> {
  return SessionManager.open(draftPath, undefined, cwd);
}

/** Read the session header written by the SDK. */
async function readSessionHeader(filePath: string): Promise<{ id: string; timestamp: string }> {
  const firstLine = (await fsp.readFile(filePath, "utf8")).split("\n", 1)[0] ?? "";
  const header = JSON.parse(firstLine) as { id?: string; timestamp?: string };
  return {
    id: header.id ?? "unknown",
    timestamp: header.timestamp ?? new Date().toISOString(),
  };
}

/** Compute the final SDK-conventional path: <timestamp>_<id>.jsonl. */
function finalFilePath(sessionDir: string, header: { id: string; timestamp: string }, id: string): string {
  const safeTs = header.timestamp.replace(/[:.]/g, "-");
  return join(sessionDir, `${safeTs}_${id}.jsonl`);
}

/** Rename the draft to its final path. */
async function renameDraft(draftPath: string, filePath: string): Promise<void> {
  await fsp.rename(draftPath, filePath);
  await fsp.rm(draftPath, { force: true });
}

/** Apply name and tags metadata to the opened session. */
function applyMetadata(opened: ReturnType<typeof SessionManager.open>, name: string | undefined, tags: string[]): void {
  const trimmed = name?.trim();
  if (trimmed) {
    opened.appendSessionInfo(trimmed);
  }
  const normalized = normalizeTags(tags);
  if (normalized.length > 0) {
    opened.appendCustomEntry(TAG_ENTRY_TYPE, { tags: normalized });
  }
}

/** Rename a session by appending a session-info entry (the SDK keeps the latest). */
export async function renameSession(filePath: string, name: string): Promise<SessionMutationResult> {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error("Session name must not be empty");
  }
  const manager = SessionManager.open(filePath);
  manager.appendSessionInfo(trimmed);
  return { id: manager.getSessionId(), filePath, tags: await readSessionTags(filePath) };
}

/** Add or remove persistent tags on a session. */
export async function tagSession(options: TagSessionOptions): Promise<SessionMutationResult> {
  try {
    await fsp.access(options.filePath);
  } catch {
    throw new Error(`Session file not found: ${options.filePath}`);
  }
  const current = await readSessionTags(options.filePath);
  const next = mergeTags(current, options.tags, options.remove === true);
  const manager = SessionManager.open(options.filePath);
  manager.appendCustomEntry(TAG_ENTRY_TYPE, { tags: next });
  return { id: manager.getSessionId(), filePath: options.filePath, tags: next };
}

/** Make a session the most recent one of its project. */
export async function switchSession(filePath: string): Promise<SessionMutationResult> {
  try {
    await fsp.access(filePath);
  } catch {
    throw new Error(`Session file not found: ${filePath}`);
  }
  const manager = SessionManager.open(filePath);
  await markSessionAsRecent(filePath);
  return { id: manager.getSessionId(), filePath, tags: await readSessionTags(filePath) };
}

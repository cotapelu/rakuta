import type { MultiSessionManager } from '../manager.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { logger } from '../../../logger.js';

const HOURS_PER_DAY = 24;
const MINUTES_PER_HOUR = 60;
const SECONDS_PER_MINUTE = 60;
const MS_PER_SECOND = 1000;
const DEFAULT_OLDER_THAN_DAYS = 30;
const DEFAULT_KEEP_COUNT = 100;

/**
 * Cleanup old session files on disk
 *
 * Parameters:
 * - olderThanDays: delete files older than N days (default: 30)
 * - keepCount: keep at least N most recent files (default: 100)
 * - dryRun: if true, only report what would be deleted (default: false)
 */
type FileStat = { file: string; mtime: Date; size: number };

interface CleanupSessionManager {
  dir?: string;
  sessionDir?: string;
  [key: string]: unknown;
}

function getSessionDir(sessionManager: CleanupSessionManager): string {
  const sessionDir = sessionManager.dir || sessionManager.sessionDir;
  if (!sessionDir) {
    throw new Error('Cannot determine session directory');
  }
  return sessionDir;
}

async function readSessionFiles(sessionDir: string): Promise<string[]> {
  const entries = await fs.readdir(sessionDir, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && e.name.endsWith('.jsonl'))
    .map((e) => path.join(sessionDir, e.name));
}

async function getFileStats(files: string[]): Promise<FileStat[]> {
  const stats = await Promise.all(
    files.map(async (file) => {
      const stat = await fs.stat(file);
      return { file, mtime: stat.mtime, size: stat.size };
    })
  );
  return stats.sort((a, b) => a.mtime.getTime() - b.mtime.getTime());
}

function selectFilesToDelete(
  fileStats: FileStat[],
  olderThanDays: number,
  keepCount: number,
): string[] {
  const now = Date.now();
  const cutoff = now - olderThanDays * HOURS_PER_DAY * MINUTES_PER_HOUR * SECONDS_PER_MINUTE * MS_PER_SECOND;
  const toDelete: string[] = [];

  for (let i = 0; i < fileStats.length; i++) {
    const { file, mtime } = fileStats[i];
    if (fileStats.length - i > keepCount) {
      toDelete.push(file);
    } else if (mtime.getTime() < cutoff) {
      toDelete.push(file);
    }
  }
  return [...new Set(toDelete)];
}

async function deleteFiles(files: string[]): Promise<void> {
  await Promise.all(
    files.map((file) =>
      fs.unlink(file).catch((err) => logger.error(`Failed to delete ${file}: ${err}`))
    )
  );
}

function recordCleanupStats(mgr: MultiSessionManager, count: number): void {
  (mgr as { recordCleanup?: (count: number) => void }).recordCleanup?.(count);
}

function buildCleanupResult(
  operation: 'dry-run' | 'complete',
  filesConsidered: number,
  filesAffected: number,
  deletedFiles: string[],
  olderThanDays: number,
  keepCount: number,
): { content: { type: string; text: string }[]; details: { operation: string; dryRun: boolean; filesConsidered: number; filesAffected: number; filesToDelete?: number; filesDeleted?: number } } {
  const isDryRun = operation === 'dry-run';
  const { verb, emoji, action } = getCleanupLabels(isDryRun);
  return {
    content: [{ type: 'text', text: `${emoji} ${action}: ${verb} ${filesAffected} session files (older than ${olderThanDays} days, keep most recent ${keepCount}).` }],
    details: buildCleanupDetails(isDryRun, filesConsidered, filesAffected, deletedFiles),
  };
}

function getCleanupLabels(isDryRun: boolean): { verb: string; emoji: string; action: string } {
  if (isDryRun) {
    return { verb: 'would delete', emoji: '🧹', action: 'Cleanup dry-run' };
  }
  return { verb: 'deleted', emoji: '✅', action: 'Cleanup complete' };
}

function buildCleanupDetails(
  isDryRun: boolean,
  filesConsidered: number,
  filesAffected: number,
  deletedFiles: string[],
): { operation: string; dryRun: boolean; filesConsidered: number; filesAffected: number; filesDeleted?: number; filesToDelete?: number } {
  return {
    operation: 'cleanup',
    dryRun: isDryRun,
    filesConsidered,
    filesAffected,
    deletedFiles,
    ...(isDryRun ? { filesToDelete: filesAffected } : { filesDeleted: filesAffected }),
  };
}

export async function operationCleanup(
  mgr: MultiSessionManager,
  params: {
    olderThanDays?: number;
    keepCount?: number;
    dryRun?: boolean;
  }
): Promise<{ content: { type: string; text: string }[]; details: { operation: string; dryRun: boolean; filesConsidered: number; filesAffected: number; filesToDelete?: number; filesDeleted?: number } }> {
  const { sessionDir, olderThanDays, keepCount } = await prepareCleanup(mgr, params);
  const files = await readSessionFiles(sessionDir);
  const fileStats = await getFileStats(files);
  const uniqueDelete = selectFilesToDelete(fileStats, olderThanDays, keepCount);

  if (params.dryRun) {
    return buildDryRunResult(fileStats, uniqueDelete, olderThanDays, keepCount);
  }

  return await performCleanup(mgr, fileStats, uniqueDelete, olderThanDays, keepCount);
}

function buildDryRunResult(
  fileStats: { file: string; mtime: Date; size: number }[],
  uniqueDelete: string[],
  olderThanDays: number,
  keepCount: number,
): { content: { type: string; text: string }[]; details: { operation: string; dryRun: boolean; filesConsidered: number; filesAffected: number; filesToDelete: number } } {
  return buildCleanupResult(
    'dry-run',
    fileStats.length,
    uniqueDelete.length,
    uniqueDelete.map((f) => path.basename(f)),
    olderThanDays,
    keepCount,
  );
}

async function performCleanup(
  mgr: MultiSessionManager,
  fileStats: { file: string; mtime: Date; size: number }[],
  uniqueDelete: string[],
  olderThanDays: number,
  keepCount: number,
): Promise<{ content: { type: string; text: string }[]; details: { operation: string; dryRun: boolean; filesConsidered: number; filesAffected: number; filesDeleted: number } }> {
  await deleteFiles(uniqueDelete);
  recordCleanupStats(mgr, uniqueDelete.length);

  return buildCleanupResult(
    'complete',
    fileStats.length,
    uniqueDelete.length,
    uniqueDelete.map((f) => path.basename(f)),
    olderThanDays,
    keepCount,
  );
}

async function prepareCleanup(
  mgr: MultiSessionManager,
  params: { olderThanDays?: number; keepCount?: number; dryRun?: boolean }
): Promise<{ sessionDir: string; olderThanDays: number; keepCount: number }> {
  const sessionManager = await resolveSessionManager(mgr);
  const sessionDir = getSessionDir(sessionManager);
  const olderThanDays = params.olderThanDays ?? DEFAULT_OLDER_THAN_DAYS;
  const keepCount = params.keepCount ?? DEFAULT_KEEP_COUNT;
  return { sessionDir, olderThanDays, keepCount };
}

async function resolveSessionManager(mgr: MultiSessionManager): Promise<{ sessionManager: unknown }> {
  const runtime = mgr.getRuntime();
  const services = (runtime as { services?: unknown }).services;
  const sessionManager = (services as { sessionManager?: unknown })?.sessionManager;
  if (!sessionManager) {
    throw new Error('Session manager not available');
  }
  return { sessionManager };
}

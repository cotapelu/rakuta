/**
 * Team detection: git history, CODEOWNERS, pull request volume.
 */

import { promises as fs } from 'node:fs';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { logger } from '../logger.js';
import type { Evidence } from './types.js';

const execAsync = promisify(exec);

/** Stdout budget for the shell counters below (see risk.ts). */
const KB = 1024;
const MB = KB * KB;
const GREP_MAX_BUFFER_MULTIPLIER = 32;
const GREP_MAX_BUFFER = GREP_MAX_BUFFER_MULTIPLIER * MB;

/** Team-size classification thresholds (author count, PR count, commits). */
const LARGE_ORG_AUTHOR_COUNT = 10;
const LARGE_ORG_PR_COUNT = 20;
const SOLO_AUTHOR_COUNT = 1;
const SOLO_COMMIT_COUNT = 100;

/** Raw team counters used for the classification. */
interface TeamEvidence {
  authorCount: number;
  commitCount: number;
  prCount: number;
  codeowners: boolean;
}

async function countWith(cwd: string, command: string): Promise<number> {
  // A generous maxBuffer: these commands pipe through `wc -l`, but a
  // non-zero exit on a repository without git history must not be mistaken
  // for a detection failure.
  const { stdout } = await execAsync(command, { cwd, maxBuffer: GREP_MAX_BUFFER });
  const parsed = parseInt(stdout.trim(), 10);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** Number of distinct authors in the last 30 days (at least one). */
function countAuthors(cwd: string): Promise<number> {
  return countWith(cwd, 'git shortlog -sne --all --since="30 days ago" 2>/dev/null | wc -l');
}

/** Number of commits in the last 30 days. */
function countCommits(cwd: string): Promise<number> {
  return countWith(cwd, 'git log --oneline --since="30 days ago" 2>/dev/null | wc -l');
}

/** Number of pull request branches, used as a proxy. */
function countPullRequests(cwd: string): Promise<number> {
  return countWith(
    cwd,
    'git branch -r 2>/dev/null | grep -E "(origin/PR-|origin/pull/)" | wc -l',
  );
}

/** Whether the repository has a CODEOWNERS file. */
async function hasCodeowners(cwd: string): Promise<boolean> {
  try {
    await fs.access(path.join(cwd, 'CODEOWNERS'), fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

/** Collect the team evidence. */
async function collectTeamEvidence(cwd: string, evidence: Evidence): Promise<TeamEvidence> {
  const authorCount = Math.max(1, await countAuthors(cwd));
  const commitCount = await countCommits(cwd);
  const prCount = await countPullRequests(cwd);
  const codeowners = await hasCodeowners(cwd);

  evidence["authorCount30d"] = authorCount;
  evidence["commits30d"] = commitCount;
  evidence["prCountEstimate"] = prCount;
  evidence["hasCODEOWNERS"] = codeowners;

  return { authorCount, commitCount, prCount, codeowners };
}

/** Detect the team category of the project. */
export async function detectTeam(
  cwd: string,
  evidence: Evidence,
): Promise<'solo' | 'small' | 'large-org'> {
  try {
    const team = await collectTeamEvidence(cwd, evidence);
    // A review process (CODEOWNERS, many pull requests, many authors) is a
    // stronger signal than the author count, which is unreliable outside a
    // git repository.
    if (team.authorCount > LARGE_ORG_AUTHOR_COUNT || team.prCount > LARGE_ORG_PR_COUNT || team.codeowners) return 'large-org';
    if (team.authorCount === SOLO_AUTHOR_COUNT && team.commitCount < SOLO_COMMIT_COUNT) return 'solo';
    return 'small';
  } catch (error) {
    logger.warn('[ProjectProfile] Team detection failed', { error: String(error) });
    return 'small';
  }
}

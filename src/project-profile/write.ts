/**
 * Persisting the detected profile to `docs/PROJECT_PROFILE.md`.
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { logger } from '../logger.js';
import { generateMarkdown } from './markdown.js';
import type { ProjectProfile } from './types.js';

/**
 * True when the detectors produced no evidence at all — which is what happens
 * when the shell they subprocess is unavailable (`spawn /bin/sh ENOENT` in a
 * sandbox). Every category still falls back, so the profile looks complete while
 * carrying no measurements.
 */
function hasNoEvidence(profile: ProjectProfile): boolean {
  const evidence = profile.evidence ?? {};
  return (
    evidence["loc"] === undefined &&
    evidence["fileCount"] === undefined &&
    evidence["testCount"] === undefined &&
    evidence["riskKeywordCounts"] === undefined
  );
}

/** Write the profile to `docs/PROJECT_PROFILE.md`. */
export async function writeProjectProfile(profile: ProjectProfile): Promise<void> {
  // Cycle 50: a failed detection used to be written over the previous good
  // measurement as `N/A` — which reads as "not applicable" rather than "could
  // not measure". The last measured profile is worth more than a blank one, so
  // the file is left alone and the failure is logged instead.
  if (hasNoEvidence(profile)) {
    logger.warn(
      'Profile detection produced no evidence (shell unavailable?); keeping the previous docs/PROJECT_PROFILE.md',
    );
    return;
  }

  const docsDir = path.resolve(process.cwd(), 'docs');
  await fs.mkdir(docsDir, { recursive: true });

  const content = generateMarkdown(profile);
  await fs.writeFile(path.join(docsDir, 'PROJECT_PROFILE.md'), content, 'utf-8');
  logger.info('Profile written to docs/PROJECT_PROFILE.md');
}

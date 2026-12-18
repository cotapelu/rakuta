/**
 * Detection of the project profile that runs at startup.
 */

import { detectSize } from './size.js';
import { detectRisk } from './risk.js';
import { detectDeployment } from './deployment.js';
import { detectTeam } from './team.js';
import type { Evidence, ProjectProfile } from './types.js';
import { bootMark } from '../utils/boot-mark.js';

function markStage(stage: string): void {
  bootMark(`detect${stage}`);
}

async function runDetector<T>(name: string, fn: () => Promise<T>): Promise<T> {
  markStage(name);
  return await fn();
}

/** Run every detector and collect the evidence. */
export async function detectProjectProfile(cwd: string): Promise<ProjectProfile> {
  const evidence: Evidence = {};

  markStage('Profile-start');

  const size = await runDetector('Size', () => detectSize(cwd, evidence));
  const risk = await runDetector('Risk', () => detectRisk(cwd, evidence));
  const deployment = await runDetector('Deployment', () => detectDeployment(cwd, evidence));
  const team = await runDetector('Team', () => detectTeam(cwd, evidence));

  markStage('Profile-end');

  return { size, risk, deployment, team, evidence };
}

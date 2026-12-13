/**
 * Detection of the project profile that runs at startup.
 */

import { detectSize } from './size.js';
import { detectRisk } from './risk.js';
import { detectDeployment } from './deployment.js';
import { detectTeam } from './team.js';
import type { Evidence, ProjectProfile } from './types.js';
import { bootMark } from '../utils/boot-mark.js';

/** Run every detector and collect the evidence. */
export async function detectProjectProfile(cwd: string): Promise<ProjectProfile> {
  const evidence: Evidence = {};

  bootMark('detectProfile-start');

  const size = await detectSize(cwd, evidence);
  bootMark('detectSize');

  const risk = await detectRisk(cwd, evidence);
  bootMark('detectRisk');

  const deployment = await detectDeployment(cwd, evidence);
  bootMark('detectDeployment');

  const team = await detectTeam(cwd, evidence);
  bootMark('detectTeam');

  bootMark('detectProfile-end');

  return { size, risk, deployment, team, evidence };
}

#!/usr/bin/env node
/**
 * Compatibility re-export (Cycle 35).
 *
 * This module used to hold a SECOND copy of TeamRegistry — a different
 * singleton from the one team-manager.ts disposes through. orchestration.ts
 * registered a team here while team-manager.ts unregistered from the other
 * instance, so `unregister` was a silent no-op: the team leaked in this map
 * until its timer fired and disposed it a second time. This copy also called
 * `void this.autoDisposeTeam(teamId)` without a `.catch()`, letting a rejection
 * escape the timer callback.
 *
 * The import path stays valid for existing callers; the class now lives once,
 * in team-registry.ts, and both paths share one singleton.
 */

import { TeamRegistry } from "./team-registry.js";

export { TeamRegistry };
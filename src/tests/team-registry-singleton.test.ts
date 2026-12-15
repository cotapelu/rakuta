/**
 * Team registry singleton identity (Cycle 35 regression).
 *
 * `team/registry.ts` used to hold a SECOND copy of TeamRegistry — a different
 * singleton from the one `team-manager.ts` disposes through. orchestration.ts
 * registered a team on one instance while the team's own dispose path
 * unregistered from the other, so the unregister was a silent no-op: the team
 * stayed in the map until its timer fired and disposed it a second time.
 *
 * These tests pin the two guarantees that make the leak impossible:
 *   1. every import path resolves to ONE instance;
 *   2. a team registered through the facade path is visible — and removable —
 *      through the path the team itself uses.
 */

import { describe, expect, it, beforeEach } from "vitest";

import { TeamRegistry as RegistryFromTeamManager } from "../extensions/team/team-manager.js";
import { TeamRegistry as RegistryFromTeamRegistry } from "../extensions/team/team-registry.js";
import { TeamRegistry as RegistryFromFacade } from "../extensions/team/registry.js";
import type { RegisteredTeam } from "../extensions/team/team-types.js";

/** The smallest team the registry's read-only facade accepts. */
function fakeTeam(id: string): RegisteredTeam {
  return {
    dispose: async () => {},
    getTeamStatus: async () => ({
      agents: [],
      tasks: [],
      completedTasks: 0,
      failedTasks: 0,
      pendingTasks: 0,
      totalTasks: 0,
      isComplete: true,
    }),
  };
}

describe("team registry singleton identity", () => {
  beforeEach(() => {
    // Start each case from an empty, shared instance.
    const registry = RegistryFromTeamManager.getInstance();
    for (const id of Array.from(registry.getAll().keys())) registry.unregister(id);
  });

  it("resolves every import path to the same instance", () => {
    expect(RegistryFromFacade.getInstance()).toBe(RegistryFromTeamManager.getInstance());
    expect(RegistryFromTeamRegistry.getInstance()).toBe(RegistryFromTeamManager.getInstance());
  });

  it("sees a team registered through the facade path", () => {
    // Arrange: orchestration.ts registers through team/registry.js.
    const facadeRegistry = RegistryFromFacade.getInstance();
    const team = fakeTeam("team-singleton-a");
    facadeRegistry.register("team-singleton-a", team);

    // Act/Assert: the team itself looks itself up through team-manager's path.
    expect(RegistryFromTeamManager.getInstance().get("team-singleton-a")).toBe(team);
    expect(RegistryFromTeamManager.getInstance().has("team-singleton-a")).toBe(true);
  });

  it("unregisters a facade-registered team through the dispose path", () => {
    // The leak this pins: register on one instance, unregister on the other.
    const facadeRegistry = RegistryFromFacade.getInstance();
    facadeRegistry.register("team-singleton-b", fakeTeam("team-singleton-b"));

    const teamRegistry = RegistryFromTeamManager.getInstance();
    // unregister() reports nothing (void); the observable contract is that the
    // team is gone from the shared map.
    teamRegistry.unregister("team-singleton-b");
    expect(teamRegistry.get("team-singleton-b")).toBeUndefined();
    // And the facade cannot still be holding a stale copy either.
    expect(facadeRegistry.get("team-singleton-b")).toBeUndefined();
  });
});
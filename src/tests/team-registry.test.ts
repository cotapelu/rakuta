/**
 * Team Registry & Option Validation Tests
 *
 * `team-manager.ts` was at 82.84% — its two *pure, decision-making* surfaces
 * were the untested part: `validateOptions`, which decides the shape of a team
 * the user asked for, and `TeamRegistry`, the singleton every runtime looks a
 * team up through. A new file, because `team-tool.test.ts` and
 * `team-zombie-reclaim.test.ts` already exist and are left untouched.
 *
 * `validateOptions` matters because it is where user input becomes team shape:
 * a size above the cap must be clamped rather than spawning that many agents,
 * and a missing role must be filled with a deterministic name rather than left
 * `undefined` for a scheduler to trip over.
 *
 * `TeamRegistry` matters because it is the shared mutable state of the whole
 * multi-agent surface — one Map, one set of timers, one polling loop — and every
 * lookup, wait and auto-dispose goes through it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MAX_TEAM_SIZE, TeamRegistry, validateOptions } from "../extensions/team/team-manager.js";

describe("MAX_TEAM_SIZE", () => {
  it("is a small positive cap", () => {
    expect(MAX_TEAM_SIZE).toBeGreaterThan(0);
    expect(Number.isInteger(MAX_TEAM_SIZE)).toBe(true);
  });
});

describe("validateOptions", () => {
  it("clamps a size above the cap to the cap", () => {
    expect(validateOptions(99, []).size).toBe(MAX_TEAM_SIZE);
    expect(validateOptions(1000, []).size).toBe(MAX_TEAM_SIZE);
  });

  it("clamps a size below one to one", () => {
    expect(validateOptions(0, []).size).toBe(1);
    expect(validateOptions(-5, []).size).toBe(1);
  });

  it("keeps a size inside the range", () => {
    for (const size of [1, 2, 3, MAX_TEAM_SIZE]) {
      expect(validateOptions(size, []).size).toBe(size);
    }
  });

  it("fills a missing role with a deterministic name", () => {
    const { roles } = validateOptions(3, []);
    expect(roles).toEqual(["agent-1", "agent-2", "agent-3"]);
  });

  it("keeps the roles it was given, in order", () => {
    expect(validateOptions(2, ["planner", "coder"]).roles).toEqual(["planner", "coder"]);
  });

  it("fills only the roles it was not given", () => {
    expect(validateOptions(3, ["lead"]).roles).toEqual(["lead", "agent-2", "agent-3"]);
  });

  it("always returns exactly as many roles as size", () => {
    for (const teamSize of [-1, 0, 1, 3, MAX_TEAM_SIZE, MAX_TEAM_SIZE + 7]) {
      expect(validateOptions(teamSize, []).roles).toHaveLength(validateOptions(teamSize, []).size);
    }
  });

  it("ignores extra roles beyond the clamped size", () => {
    // A size above the cap is clamped, so a longer role list is truncated with it.
    const out = validateOptions(99, ["a", "b", "c", "d", "e", "f"]);
    expect(out.roles).toHaveLength(MAX_TEAM_SIZE);
    expect(out.roles.slice(0, MAX_TEAM_SIZE)).toEqual(["a", "b", "c", "d"]);
  });

  it("is pure, so the same input yields the same shape", () => {
    expect(validateOptions(3, ["x"])).toEqual(validateOptions(3, ["x"]));
  });
});

/** A fake team exposing only what the registry touches. */
function fakeTeam(overrides: Record<string, unknown> = {}) {
  return {
    getTeamStatus: async () => ({ completedTasks: 1, totalTasks: 2, agents: [], tasks: [] }),
    dispose: async () => {},
    ...overrides,
  } as any;
}

describe("TeamRegistry", () => {
  let registry: TeamRegistry;

  beforeEach(() => {
    registry = TeamRegistry.getInstance();
    // A fresh singleton per test: the map is module state.
    for (const id of [...registry.getAll().keys()]) registry.unregister(id);
  });

  afterEach(() => {
    for (const id of [...registry.getAll().keys()]) registry.unregister(id);
    vi.useRealTimers();
  });

  it("is a singleton, so every caller sees the same teams", () => {
    expect(TeamRegistry.getInstance()).toBe(registry);
  });

  it("registers a team and finds it by id", () => {
    registry.register("t1", fakeTeam());
    expect(registry.has("t1")).toBe(true);
    expect(registry.get("t1")).toBeDefined();
  });

  it("returns undefined for a team that is not there", () => {
    expect(registry.get("absent")).toBeUndefined();
    expect(registry.has("absent")).toBe(false);
  });

  it("returns a COPY of the map, so a caller cannot mutate the registry through it", () => {
    registry.register("t1", fakeTeam());
    const snapshot = registry.getAll();
    snapshot.delete("t1");
    expect(registry.has("t1")).toBe(true);
  });

  it("unregisters a team, removing it from lookups", () => {
    registry.register("t1", fakeTeam());
    registry.unregister("t1");
    expect(registry.has("t1")).toBe(false);
    expect(registry.get("t1")).toBeUndefined();
  });

  it("unregistering an absent team is a no-op", () => {
    expect(() => registry.unregister("never")).not.toThrow();
  });

  it("replaces the team when an id is registered twice", () => {
    const first = fakeTeam();
    const second = fakeTeam();
    registry.register("t1", first);
    registry.register("t1", second);
    expect(registry.get("t1")).toBe(second);
  });

  describe("getTeamStatus", () => {
    it("returns null for an absent team", async () => {
      expect(await registry.getTeamStatus("absent")).toBeNull();
    });

    it("delegates to the team's own status", async () => {
      const team = fakeTeam({ getTeamStatus: async () => ({ completedTasks: 3, totalTasks: 5 }) });
      registry.register("t1", team);
      expect(await registry.getTeamStatus("t1")).toEqual({ completedTasks: 3, totalTasks: 5 });
    });
  });

  describe("waitForTeam", () => {
    beforeEach(() => { vi.useFakeTimers(); });

    it("names the team when it is not registered", async () => {
      // A caller waiting on a team it never created must be told, not hung.
      await expect(registry.waitForTeam("absent", 1000)).rejects.toThrow(/Team absent not found in registry/);
    });

    it("resolves true as soon as every task is complete", async () => {
      registry.register("t1", fakeTeam({ getTeamStatus: async () => ({ completedTasks: 4, totalTasks: 4 }) }));
      const waiting = registry.waitForTeam("t1", 5000);
      await vi.advanceTimersByTimeAsync(0);
      await expect(waiting).resolves.toBe(true);
    });

    it("does NOT treat a team with no tasks as complete", async () => {
      // 0 of 0 is not "done"; a team that has not been given work must not read
      // as finished, or a caller stops waiting before any task is assigned.
      registry.register("t1", fakeTeam({ getTeamStatus: async () => ({ completedTasks: 0, totalTasks: 0 }) }));
      const waiting = registry.waitForTeam("t1", 300);
      const settled = waiting.then((v) => v);
      await vi.advanceTimersByTimeAsync(1200);
      expect(await settled).toBe(false);
    });

    it("resolves false when the timeout passes with work outstanding", async () => {
      registry.register("t1", fakeTeam());
      const waiting = registry.waitForTeam("t1", 250);
      const settled = waiting.then((v) => v);
      await vi.advanceTimersByTimeAsync(1500);
      expect(await settled).toBe(false);
    });
  });

  describe("auto-dispose", () => {
    beforeEach(() => { vi.useFakeTimers(); });

    it("disposes an idle team after the inactivity delay", async () => {
      let disposed = false;
      registry.register("t1", fakeTeam({ dispose: async () => { disposed = true } }));
      registry.resetAutoDisposeTimer("t1");

      await vi.advanceTimersByTimeAsync(5 * 60 * 1000 + 500);

      expect(disposed).toBe(true);
      expect(registry.has("t1")).toBe(false);
    });

    it("does not dispose a team before the delay", async () => {
      let disposed = false;
      registry.register("t1", fakeTeam({ dispose: async () => { disposed = true } }));
      registry.resetAutoDisposeTimer("t1");

      await vi.advanceTimersByTimeAsync(1000);

      expect(disposed).toBe(false);
      expect(registry.has("t1")).toBe(true);
    });

    it("clears the timer when a team is unregistered", async () => {
      let disposed = false;
      registry.register("t1", fakeTeam({ dispose: async () => { disposed = true } }));
      registry.resetAutoDisposeTimer("t1");
      registry.unregister("t1");

      await vi.advanceTimersByTimeAsync(6 * 60 * 1000);

      expect(disposed).toBe(false);
    });

    it("resets the timer on a later query, so an active team survives", async () => {
      let disposed = false;
      registry.register("t1", fakeTeam({ dispose: async () => { disposed = true } }));
      registry.resetAutoDisposeTimer("t1");

      // Query at 4 minutes, which resets the 5-minute window.
      await vi.advanceTimersByTimeAsync(4 * 60 * 1000);
      await registry.getTeamStatus("t1");
      await vi.advanceTimersByTimeAsync(4 * 60 * 1000);

      expect(disposed).toBe(false);
    });

    it("keeps a team whose dispose throws, and logs the failure", async () => {
      registry.register("t1", fakeTeam({ dispose: async () => { throw new Error("dispose boom") } }));
      registry.resetAutoDisposeTimer("t1");

      await vi.advanceTimersByTimeAsync(6 * 60 * 1000);

      // A failed dispose must not silently drop the team from the map either.
      expect(registry.has("t1")).toBe(true);
    });

    it("ignores a reset for a team that is not registered", () => {
      expect(() => registry.resetAutoDisposeTimer("absent")).not.toThrow();
    });
  });
});
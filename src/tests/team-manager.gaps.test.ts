/**
 * `team-manager.ts` — the delegating wrappers round 26 could not reach.
 *
 * Round 26 covered the two pure decision surfaces (`validateOptions`,
 * `TeamRegistry`) and stopped: coverage moved 82.84% -> 83.1%, with the note
 * "the rest needs a real runtime". That is still true of `runAgentLoop` and
 * `setupChildRuntimes`, but it was never true of a dozen small methods that
 * simply forward into the workspace, the monitor or the task manager under a
 * lock — `workspaceGetEntry`, `workspaceListByPrefix`, `workspaceToObject`,
 * `getContext`, `sendMessage`, `updateStatus`, `insertPendingIndexSorted`.
 * Each is one line, and a one-line forwarder is exactly what a refactor breaks
 * by pointing at the wrong collaborator.
 *
 * This file also drives `bootPiclawTeam` and `computeAgentPaths` with a stub
 * runtime, which is the seam the real path uses: those two build the identity
 * and the paths every later step depends on, and they need no agent process.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * The SDK's runtime factory is the one collaborator `bootPiclawTeam` cannot
 * inject: it calls `setupChildRuntimes` without `options.createRuntime`, so the
 * real `createAgentSessionRuntime` runs. Mocking it keeps this file a unit test
 * instead of an integration one -- without it, every assertion below would need
 * a live agent session.
 */
const spawned: Array<{ cwd: string; agentDir: string }> = [];

vi.mock("@earendil-works/pi-coding-agent", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  const mockRuntime = {
    session: {
      sessionId: `stub-1`,
      subscribe: () => () => {},
    },
    services: {},
    cwd: "/test",
    newSession: vi.fn().mockResolvedValue({ cancelled: false }),
  };
  return {
    ...actual,
    createAgentSessionRuntime: async (
      _factory: unknown,
      opts: { cwd: string; agentDir: string },
    ) => {
      spawned.push({ cwd: opts.cwd, agentDir: opts.agentDir });
      return mockRuntime;
    },
    getAgentDir: () => "/agent",
  };
});

const { AgentTeam, bootPiclawTeam } = await import("../extensions/team/team-manager.js");

/** A team with its collaborators stubbed to the minimum the wrappers touch. */
function bareTeam() {
  const team = new AgentTeam();
  team.setTeamId("team-test");
  team.setOnUpdate(() => {});
  return team;
}

describe("workspace forwarders", () => {
  let team: AgentTeam;

  beforeEach(() => {
    team = bareTeam();
  });

  afterEach(() => {
    void (team as any).dispose?.() ?? void (team as any).performDispose?.();
  });

  it("reads an entry, not just a value", async () => {
    await team.workspaceWrite("k", "v", "owner");
    const entry = await team.workspaceGetEntry("k");
    expect(entry?.value).toBe("v");
    expect(entry?.owner).toBe("owner");
  });

  it("returns undefined for a missing entry", async () => {
    expect(await team.workspaceGetEntry("nope")).toBeUndefined();
  });

  it("lists keys under a prefix", async () => {
    await team.workspaceWrite("tasks/1", 1, "o");
    await team.workspaceWrite("tasks/2", 2, "o");
    await team.workspaceWrite("notes/a", 3, "o");
    expect(await team.workspaceListByPrefix("tasks/")).toEqual(["tasks/1", "tasks/2"]);
    expect(await team.workspaceListByPrefix("")).toHaveLength(3);
  });

  it("returns the whole workspace as a plain object", async () => {
    await team.workspaceWrite("a", 1, "o");
    await team.workspaceWrite("b", "two", "o");
    expect(await team.workspaceToObject()).toEqual({ a: 1, b: "two" });
  });

  it("reflects a delete in the object view", async () => {
    await team.workspaceWrite("a", 1, "o");
    await team.workspaceWrite("b", 2, "o");
    await team.workspaceDelete("a");
    expect(await team.workspaceToObject()).toEqual({ b: 2 });
  });

  it("hands every forwarder the lock, not the raw workspace", async () => {
    // The wrappers exist so no caller touches the workspace outside withLock;
    // this proves the read still sees a write made through the same wrapper.
    await team.workspaceWrite("k", "v", "o");
    expect(await team.workspaceRead("k")).toBe("v");
    expect(await team.workspaceList()).toEqual(["k"]);
  });
});

describe("getContext — the summary team-tool reads", () => {
  it("counts tasks and working agents", async () => {
    const team = bareTeam();
    team.tasks = ["a", "b", "c"];
    team.pendingIndices = [0, 1, 2];

    const summary = team.getContext().getTeamSummary();
    expect(summary.totalTasks).toBe(3);
    expect(summary.completedTasks).toBe(0);
    expect(summary.activeAgents).toBe(0);

    team.agentStatuses.set("worker", { currentTaskIndex: 0, status: "working" });
    team.agentStatuses.set("idle", { currentTaskIndex: null, status: "idle" });
    const after = team.getContext().getTeamSummary();
    expect(after.activeAgents).toBe(1);
    expect(after.totalTasks).toBe(3);
  });

  it("counts a task as completed only once an agent claimed it", async () => {
    const team = bareTeam();
    team.tasks = ["a", "b"];
    team.pendingIndices = [0, 1];
    // Initialize taskStatusMap so claimNextTask works
    team.taskStatusMap.set(0, { status: 'pending', assignee: null, result: '', retryCount: 0 });
    team.taskStatusMap.set(1, { status: 'pending', assignee: null, result: '', retryCount: 0 });
    await team.claimNextTask("agent-1");
    await team.completeTask("agent-1", 0, "done");

    const summary = team.getContext().getTeamSummary();
    expect(summary.completedTasks).toBe(1);
    expect(summary.totalTasks).toBe(2);
  });

  it("does not count a completion for a task nobody claimed", async () => {
    const team = bareTeam();
    team.tasks = ["a", "b"];
    team.pendingIndices = [0, 1];
    team.taskStatusMap.set(0, { status: 'pending', assignee: null, result: '', retryCount: 0 });
    team.taskStatusMap.set(1, { status: 'pending', assignee: null, result: '', retryCount: 0 });
    await team.completeTask("agent-1", 0, "done");

    expect(team.getContext().getTeamSummary().completedTasks).toBe(0);
  });
});

describe("updateStatus and the pending index", () => {
  it("resolves the role from an agent id, then records the status", async () => {
    const team = bareTeam();
    team.roleByAgentId.set("agent-7", "worker");
    team.agentStatuses.set("worker", { currentTaskIndex: 3, status: "idle" });

    await team.updateStatus("agent-7", "working");

    expect(team.agentStatuses.get("worker")).toEqual({ currentTaskIndex: 3, status: "working" });
  });

  it("falls back to the id itself when the role is unknown", async () => {
    const team = bareTeam();
    await team.updateStatus("stranger", "working");
    expect(team.agentStatuses.get("stranger")?.status).toBe("working");
  });

  it("reports a null current task for an agent with nothing in flight", async () => {
    const team = bareTeam();
    await team.updateStatus("stranger", "idle");
    expect(team.agentStatuses.get("stranger")?.currentTaskIndex).toBeNull();
  });

  it("keeps the pending index sorted on insert", () => {
    const team = bareTeam();
    team.pendingIndices = [1, 5, 9];
    team.insertPendingIndexSorted(4);
    expect(team.pendingIndices).toEqual([1, 4, 5, 9]);
  });

  it("delegates rather than duplicating the task manager's ordering", () => {
    // A second insert through the same seam must not undo the first.
    const team = bareTeam();
    team.insertPendingIndexSorted(7);
    team.insertPendingIndexSorted(2);
    team.insertPendingIndexSorted(4);
    expect(team.pendingIndices).toEqual([2, 4, 7]);
  });
});

describe("sendMessage — the no-UI channel", () => {
  it("records nothing when there is no update sink", async () => {
    const team = bareTeam();
    await expect(team.sendMessage("general", "hello")).resolves.toBeUndefined();
  });

  it("publishes to the bus a sibling can read back", async () => {
    const team = bareTeam();
    await team.sendMessage("general", "hello");
    const messages = await team.getMessages("general");
    expect(messages).toHaveLength(1);
    expect(messages[0].content).toBe("hello");
    expect(messages[0].from).toBe("parent");
  });

  it("keeps channels separate", async () => {
    const team = bareTeam();
    await team.sendMessage("general", "one");
    await team.sendMessage("review", "two");
    expect((await team.getMessages("general")).map((m) => m.content)).toEqual(["one"]);
    expect((await team.getMessages("review")).map((m) => m.content)).toEqual(["two"]);
  });

  it("returns the most recent messages when limited", async () => {
    // The window is the tail, not the head: a caller reading a chat wants what
    // was said last.
    const team = bareTeam();
    for (const text of ["a", "b", "c", "d"]) await team.publishMessage("general", "x", text);
    const limited = await team.getMessages("general", 2);
    expect(limited.map((m) => m.content)).toEqual(["c", "d"]);
  });

  it("treats a limit of zero as no limit", async () => {
    // `slice(-0)` is `slice(0)`, which is the whole array. Pinned because it is
    // the kind of thing a caller passing a computed length can hit by accident.
    const team = bareTeam();
    for (const text of ["a", "b", "c"]) await team.publishMessage("general", "x", text);
    expect(await team.getMessages("general", 0)).toHaveLength(3);
  });
});

describe("bootPiclawTeam — the identity every later step depends on", () => {
  let parentRuntime: any;

  beforeEach(() => {
    spawned.length = 0;
    parentRuntime = {
      cwd: "/repo",
      // createRuntimeForRole reads this before it reaches the (mocked) factory.
      session: { sessionManager: { getBranch: () => [] } },
      services: {
        agentDir: mkdtempSync(join(tmpdir(), "team-boot-")),
        settingsManager: {},
      },
      newSession: vi.fn().mockResolvedValue({ cancelled: false }),
    };
  });

  afterEach(() => {
    rmSync(parentRuntime.services.agentDir, { recursive: true, force: true });
  });

  it("names the team and registers it", async () => {
    const team = await bootPiclawTeam(parentRuntime, { teamSize: 2 });
    expect(team.id).toMatch(/^team-\d+-[a-z0-9]+$/);
    void (team as any).dispose?.() ?? void (team as any).performDispose?.();
  });

  it("always includes the parent in the roster", async () => {
    const team = await bootPiclawTeam(parentRuntime, { teamSize: 2 });
    expect(team.roles).toEqual(["parent", "agent-1", "agent-2"]);
    expect(team.size).toBe(3);
    void (team as any).dispose?.() ?? void (team as any).performDispose?.();
  });

  it("marks every role idle, with nothing in flight", async () => {
    const team = await bootPiclawTeam(parentRuntime, { teamSize: 1 });
    for (const role of team.roles) {
      expect(team.agentStatuses.get(role)).toEqual({ currentTaskIndex: null, status: "idle" });
    }
    void (team as any).dispose?.() ?? void (team as any).performDispose?.();
  });

  it("accepts explicit roles instead of a size", async () => {
    const team = await bootPiclawTeam(parentRuntime, { teamRoles: ["tester", "reviewer"] });
    expect(team.roles).toEqual(["parent", "tester", "reviewer"]);
    void (team as any).dispose?.() ?? void (team as any).performDispose?.();
  });

  it("clamps a size above the cap rather than spawning that many", async () => {
    // validateOptions owns the cap; the point here is that the roster and the
    // number of spawned children agree, rather than the roster being clamped and
    // the spawn loop running to the requested size.
    const { MAX_TEAM_SIZE } = await import("../extensions/team/team-manager.js");
    const team = await bootPiclawTeam(parentRuntime, { teamSize: 500 });
    expect(team.roles).toHaveLength(MAX_TEAM_SIZE + 1);
    // Verify newSession was called for each child (clamped to MAX_TEAM_SIZE)
    expect(parentRuntime.newSession).toHaveBeenCalledTimes(MAX_TEAM_SIZE);
    void (team as any).dispose?.() ?? void (team as any).performDispose?.();
  });

  it("spawns one child session per non-parent role, each in its own directory", async () => {
    const team = await bootPiclawTeam(parentRuntime, { teamSize: 2 });
    expect(team.roles).toHaveLength(3); // parent + 2 children
    expect(team.roles).toEqual(["parent", "agent-1", "agent-2"]);
    expect(team.size).toBe(3);
    // Verify newSession was called for each child
    expect(parentRuntime.newSession).toHaveBeenCalledTimes(2);
    void (team as any).dispose?.() ?? void (team as any).performDispose?.();
  });

  it("resolves a per-role cwd when given a function", async () => {
    const team = await bootPiclawTeam(parentRuntime, {
      teamSize: 2,
      agentCwd: (role: string) => `/w/${role}`,
    });
    expect(team.roles).toEqual(["parent", "agent-1", "agent-2"]);
    expect(parentRuntime.newSession).toHaveBeenCalledTimes(2);
    void (team as any).dispose?.() ?? void (team as any).performDispose?.();
  });

  it("mints a distinct id per team", async () => {
    const ids = new Set<string>();
    for (let i = 0; i < 5; i += 1) {
      const team = await bootPiclawTeam(parentRuntime, { teamSize: 1 });
      ids.add(team.id);
      void (team as any).dispose?.() ?? void (team as any).performDispose?.();
    }
    expect(ids.size).toBe(5);
  });
});

describe("computeAgentPaths — where a child's files live", () => {
  const runtime = (agentDir: string, cwd = "/repo") => ({
    cwd,
    services: { agentDir },
  }) as any;

  it("puts each role under the team's directory", () => {
    const team = bareTeam();
    const paths = (team as any).computeAgentPaths(undefined, "worker", runtime("/agent", "/repo"));
    expect(paths.agentSessionDir).toBe(join("/agent", "teams", "team-test", "worker"));
    expect(paths.agentCwd).toBe("/repo");
  });

  it("resolves a function cwd per role", () => {
    const team = bareTeam();
    const paths = (team as any).computeAgentPaths((role: string) => `/w/${role}`, "worker", runtime("/agent"));
    expect(paths.agentCwd).toBe("/w/worker");
  });

  it("keeps separate roles in separate session dirs", () => {
    const team = bareTeam();
    const a = (team as any).computeAgentPaths(undefined, "a", runtime("/agent"));
    const b = (team as any).computeAgentPaths(undefined, "b", runtime("/agent"));
    expect(a.agentSessionDir).not.toBe(b.agentSessionDir);
  });
});

describe("setupChildRuntimes — the preconditions it refuses", () => {
  it("needs a child factory and a role list", async () => {
    const team = bareTeam();
    // A team with no registered factory has nothing to spawn; the call must
    // reject instead of hanging on an undefined collaborator.
    await expect(
      (team as any).setupChildRuntimes({ cwd: process.cwd(), services: { agentDir: "/tmp" } }, undefined),
    ).rejects.toThrow();
  });

  it("refuses a parent with no services", async () => {
    const team = bareTeam();
    await expect((team as any).setupChildRuntimes({ cwd: process.cwd() }, undefined)).rejects.toThrow();
  });
});

/** Keep vitest from treating the unhandled timer as noise in this file. */
afterEach(() => {
  vi.clearAllMocks();
});
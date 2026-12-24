/**
 * `team-manager.ts` — the state-dependent arms the wrapper suites never drove.
 *
 * Round 44 covered the one-line forwarders and `bootPiclawTeam`. What remained
 * uncovered were the branches that depend on *state the happy path never
 * produces*: a task result naming an agent with no status entry, a runtime
 * without a `subscribe` method, a disposed team, a cwd resolver returning
 * nothing, a loop iteration that terminates on turn zero, an event carrying a
 * message the renderer must reject, and a completion monitor whose interval
 * clears before the wait's finally block runs.
 *
 * Each arm below is a silent-failure class: the code takes the wrong branch
 * and the team keeps running with stale status, a missing subscription, or an
 * uncleared timer. They are pinned here on observable output (updates, throws,
 * cleared timers), not on internals.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { logger } from "../extensions/utils/logger.js";
import { AgentTeam, TeamRegistry } from "../extensions/team/team-manager.js";

/** A team with its collaborators stubbed to the minimum these arms touch. */
function bareTeam() {
  const team = new AgentTeam();
  team.setTeamId("team-arms");
  team.setOnUpdate(() => {});
  return team;
}

/** A runtime stub whose session can be shaped per-test. */
function runtimeStub(session: Record<string, unknown> = {}) {
  return { session: { sessionId: "stub-1", ...session }, services: {} } as any;
}

describe("reportResult — a result naming an agent with no status entry", () => {
  it("clears nothing when the assignee has no agent status", async () => {
    // A task can carry an assignee that never went through the team's claim
    // API — a stale entry restored from a previous session, say. Such a task
    // reports its result, the status lookup misses, and the team must neither
    // fabricate a status nor throw on the miss. (Claiming through
    // team.claimTask *would* create the status — that is the other path.)
    const team = bareTeam();
    await team.initialize(["only-task"]);
    const claimed = (team as any).taskManager.claimTask("ghost-agent");
    expect(claimed).toBe(0);
    expect(team.agentStatuses.has("ghost-agent")).toBe(false);

    await team.reportResult(0, "done anyway");

    expect(team.agentStatuses.has("ghost-agent")).toBe(false);
    const status = await team.getTeamStatus();
    expect(status.completedTasks).toBe(1);
  });
});

describe("registerRuntime / setupRuntimeRegistration — a session without subscribe", () => {
  it("registers the role without wiring an event subscription", () => {
    const team = bareTeam();
    team.registerRuntime(runtimeStub(), "no-sub");
    expect(team.roles).toContain("no-sub");
    expect(team.roleByAgentId.get("stub-1")).toBe("no-sub");
  });

  it("wires the subscription when the session exposes one", () => {
    const team = bareTeam();
    const subscribe = vi.fn(() => () => {});
    team.registerRuntime(runtimeStub({ subscribe }), "with-sub");
    expect(subscribe).toHaveBeenCalledTimes(1);
  });
});

describe("validateSetupPreconditions — a disposed team refuses setup", () => {
  it("rejects child setup after dispose", async () => {
    const team = bareTeam();
    await team.initialize(["t"]);
    (team as any).disposed = true;
    await expect(
      (team as any).setupChildRuntimes(runtimeStub(), undefined),
    ).rejects.toThrow("Team disposed");
  });
});

describe("computeAgentCwd — a resolver returning nothing", () => {
  it("throws instead of spawning an agent into an undefined cwd", () => {
    const team = bareTeam();
    expect(() =>
      (team as any).computeAgentCwd(() => "", "worker", "/parent"),
    ).toThrow("agentCwd is undefined for role worker");
  });

  it("falls back to the parent cwd when no resolver is given", () => {
    const team = bareTeam();
    expect((team as any).computeAgentCwd(undefined, "worker", "/parent")).toBe("/parent");
  });
});

describe("startAgentLoops — a role with no runtime is skipped", () => {
  it("starts nothing when no runtime matches any role", () => {
    const team = bareTeam();
    (team as any).roles = ["parent", "ghost"];
    expect(() => (team as any).startAgentLoops()).not.toThrow();
    expect(team.childControllers.size).toBe(0);
  });
});

describe("executeLoopIterationHelper — the per-turn branches", () => {
  it("stays silent on turn zero and prompts the agent", async () => {
    const team = bareTeam();
    await team.initialize(["a", "b"]);
    const prompt = vi.fn(async () => {});
    const updates: string[] = [];
    team.setOnUpdate((u: any) => updates.push(u.content[0].text));

    const again = await (team as any).executeLoopIterationHelper(
      "worker",
      runtimeStub({ prompt }),
      0,
      50,
    );

    expect(again).toBe(true);
    expect(prompt).toHaveBeenCalledTimes(1);
    // Turn zero sends no progress update — the first update is the prompt's
    // own error/result surface, not a turn counter.
    expect(updates.some((t) => t.includes("turn 0"))).toBe(false);
  });

  it("reports progress from turn one onward", async () => {
    const team = bareTeam();
    await team.initialize(["a", "b"]);
    const updates: string[] = [];
    team.setOnUpdate((u: any) => updates.push(u.content[0].text));

    await (team as any).executeLoopIterationHelper(
      "worker",
      runtimeStub({ prompt: async () => {} }),
      1,
      50,
    );

    expect(updates.some((t) => t.includes("turn 1"))).toBe(true);
  });

  it("stops the loop when every task is complete", async () => {
    const team = bareTeam();
    await team.initialize(["solo"]);
    await team.claimTask("worker");
    await team.completeTask("worker", 0, "finished");
    const updates: string[] = [];
    team.setOnUpdate((u: any) => updates.push(u.content[0].text));

    const again = await (team as any).executeLoopIterationHelper(
      "worker",
      runtimeStub({ prompt: async () => {} }),
      0,
      50,
    );

    expect(again).toBe(false);
    expect(updates.some((t) => t.includes("all tasks completed"))).toBe(true);
  });

  it("stops the loop when the turn budget is spent", async () => {
    const team = bareTeam();
    await team.initialize(["a", "b"]);
    const updates: string[] = [];
    team.setOnUpdate((u: any) => updates.push(u.content[0].text));

    const again = await (team as any).executeLoopIterationHelper(
      "worker",
      runtimeStub({ prompt: async () => {} }),
      50,
      50,
    );

    expect(again).toBe(false);
    expect(updates.some((t) => t.includes("max turns"))).toBe(true);
  });
});

describe("runAgentLoop — break versus continue", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("breaks immediately when the first iteration terminates", async () => {
    const team = bareTeam();
    await team.initialize(["solo"]);
    await team.claimTask("worker");
    await team.completeTask("worker", 0, "finished");
    const controller = new AbortController();

    await (team as any).runAgentLoop("worker", runtimeStub({ prompt: async () => {} }), controller);

    // Completed on the first iteration: the loop exits without ever sleeping.
    expect(controller.signal.aborted).toBe(false);
  });

  it("keeps looping until the controller aborts", async () => {
    const team = bareTeam();
    await team.initialize(["a", "b"]);
    const controller = new AbortController();
    const prompt = vi.fn(async () => {});

    const loop = (team as any).runAgentLoop("worker", runtimeStub({ prompt }), controller);
    await vi.advanceTimersByTimeAsync(1000); // first iteration + its 1s pause
    controller.abort();
    await vi.advanceTimersByTimeAsync(1000); // loop observes the abort and exits
    await loop;

    expect(prompt).toHaveBeenCalled();
  });
});

describe("executeAgentPrompt — a non-Error rejection", () => {
  it("stringifies the thrown value instead of printing [object Object]", async () => {
    const team = bareTeam();
    const updates: string[] = [];
    team.setOnUpdate((u: any) => updates.push(u.content[0].text));
    await team.initialize(["t"]);

    try {
      await (team as any).executeAgentPrompt(
        "worker",
        runtimeStub({
          prompt: async () => {
            throw "plain-string-failure";
          },
        }),
        0,
      );
    } catch {
      // executeAgentPrompt rethrows the prompt error; we only assert it was
      // stringified into an onUpdate notification.
    }

    expect(updates.some((t) => t.includes("plain-string-failure"))).toBe(true);
  });
});

describe("handleAgentEvent — messages the renderer must reject", () => {
  it("ignores a message_start carrying no message", () => {
    const team = bareTeam();
    const updates: unknown[] = [];
    team.setOnUpdate((u: unknown) => updates.push(u));
    (team as any).handleAgentEvent("worker", { type: "message_start", message: null });
    expect(updates).toHaveLength(0);
  });

  it("ignores a message whose content extracts to nothing", () => {
    const team = bareTeam();
    const updates: unknown[] = [];
    team.setOnUpdate((u: unknown) => updates.push(u));
    (team as any).handleAgentEvent("worker", { type: "message_start", message: { role: "user", content: "" } });
    (team as any).handleAgentEvent("worker", { type: "message_start", message: { role: "user" } });
    expect(updates).toHaveLength(0);
  });

  it("renders string and array content when present", async () => {
    const team = bareTeam();
    const updates: any[] = [];
    team.setOnUpdate((u: any) => updates.push(u));
    await (team as any).handleAgentEvent("worker", { type: "message_start", message: { role: "user", content: "hello" } });
    await (team as any).handleAgentEvent("worker", {
      type: "message_start",
      message: { role: "assistant", content: [{ type: "text", text: "arrived" }] },
    });
    expect(updates).toHaveLength(2);
    expect(updates[0].content[0].text).toContain("hello");
    expect(updates[1].content[0].text).toContain("arrived");
  });
});

describe("executeTeamWait — a monitor interval already cleared", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("cleans up when the completion monitor fired first", async () => {
    // The monitor's first tick (1s) sees the team complete, clears the
    // interval and nulls monitorInterval; the wait's finally must tolerate an
    // already-null interval instead of leaking the cleared handle. The child
    // promise is held open so the wait is still parked when the tick lands.
    const team = bareTeam();
    let releaseChild: () => void = () => {};
    (team as any).childPromises = [
      new Promise<void>((resolve) => {
        releaseChild = resolve;
      }),
    ];

    const { executeTeamTasks } = await import("../extensions/team/team-manager.js");
    const waiting = executeTeamTasks(team, ["solo"], undefined, { wait: true });

    await vi.advanceTimersByTimeAsync(1); // let initialize + the monitor start land
    // Complete the task after initialize (initialize resets the task manager,
    // so completing before it would be wiped).
    await team.claimTask("worker");
    await team.completeTask("worker", 0, "done");

    await vi.advanceTimersByTimeAsync(1000); // monitor tick: sees complete, clears
    expect(team.monitorInterval).toBeNull();

    releaseChild(); // the wait's finally runs against the already-null interval
    await waiting;
  });
});

describe("TeamRegistry auto-dispose — a failing dispose", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("logs the failure and keeps the registry usable", async () => {
    // The reachable failure path: autoDisposeTeam's inner catch handles a
    // rejecting dispose, so the timer callback completes normally and the
    // rejection never escapes as an unhandled one. (The outer catch at the
    // timer site is unreachable through this implementation — its ternary is
    // documented in the cycle notes, not tested here.)
    const registry = TeamRegistry.getInstance();
    const error = vi.spyOn(logger, "error").mockImplementation(() => {});
    (registry as any).teams.set("team-poison", {
      id: "team-poison",
      dispose: () => Promise.reject(new Error("dispose exploded")),
    } as any);

    registry.resetAutoDisposeTimer("team-poison");
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);

    expect(error).toHaveBeenCalled();
    expect(String(error.mock.calls[0]?.[1] ?? "")).toContain("dispose exploded");
    (registry as any).teams.delete("team-poison");
    error.mockRestore();
  });
});
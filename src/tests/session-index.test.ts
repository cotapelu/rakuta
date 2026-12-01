/**
 * `tools/session/index.ts` — the session-tool lifecycle surface.
 *
 * From the same-basename audit queue (Cycle 171): this index sat at 75%
 * behind same-named siblings. Uncovered: the initialization idempotence
 * guard, the persistPath ternary (agentDir present vs absent), the
 * resolveManager throw arm, getSessionManager's null vs non-null, and the
 * extension wrapper's session_start registration.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../runtime/context.js", () => ({ getCurrentRuntime: () => RUNTIME }));

// A runtime shaped like the manager tests use it: a live session with a
// sessionFile (the registry derives ids from it) and the services the
// persistPath branch reads.
let RUNTIME: any;
function installRuntime(agentDir?: string) {
  RUNTIME = {
    session: { sessionFile: "/path/to/parent.jsonl", dispose: () => {} },
    services: agentDir === undefined ? {} : { agentDir },
  };
}
installRuntime("/agent");

const sessionModule = await import("../tools/session/index.js");

afterEach(() => {
  sessionModule.resetSessionTool();
});

describe("session tool lifecycle", () => {
  it("lazily initializes on first resolve and is idempotent after", () => {
    const first = sessionModule.resolveManager();
    const second = sessionModule.resolveManager();
    expect(second).toBe(first);
    expect(sessionModule.getSessionManager()).toBe(first);
  });

  it("resets to the uninitialized state", () => {
    sessionModule.resolveManager();
    sessionModule.resetSessionTool();
    expect(sessionModule.getSessionManager()).toBeNull();
  });

  it("re-initializes after a reset (the guard does not latch)", () => {
    const first = sessionModule.resolveManager();
    sessionModule.resetSessionTool();
    const second = sessionModule.resolveManager();
    expect(second).not.toBe(first);
  });

  it("uses the agent dir for persistence when present, empty otherwise", () => {
    sessionModule.resolveManager();
    const withDir = sessionModule.getSessionManager()!;
    expect((withDir as any).options.persistPath).toBe("/agent/sessions.json");

    sessionModule.resetSessionTool();
    installRuntime(undefined);
    const withoutDir = sessionModule.resolveManager();
    installRuntime("/agent");
    expect((withoutDir as any).options.persistPath).toBe("");
  });

  it("creates a router tool bound to the lazy initializer", () => {
    const tool = sessionModule.createSessionTool();
    expect(tool.name).toBe("session");
    expect(typeof tool.execute).toBe("function");
  });

  it("registers the tool on session_start through the extension wrapper", async () => {
    const tools: unknown[] = [];
    const handlers: Array<() => Promise<void>> = [];
    const api = {
      registerTool: (tool: unknown) => tools.push(tool),
      on: (event: string, handler: any) => { if (event === "session_start") handlers.push(handler); },
    };
    sessionModule.default(api as never);
    expect(tools).toHaveLength(0);
    await handlers[0]();
    expect(tools).toHaveLength(1);
    expect((tools[0] as { name: string }).name).toBe("session");
  });
});
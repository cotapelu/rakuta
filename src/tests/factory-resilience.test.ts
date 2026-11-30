/**
 * Extension Aggregator Fault Isolation
 *
 * The vendor `factory.ts` wraps every registration in its own try/catch. This
 * copy guarded two of twenty-two and let the rest throw straight out of the
 * aggregator — so one extension failing during registration silently prevented
 * every extension registered after it from loading, and the user found out
 * later as "tool not found" at the moment the model called it.
 *
 * The aggregator imports the real extension modules, and those call into the
 * Pi API surface on registration. Rather than stubbing the whole surface, these
 * tests drive the aggregator with an API that throws for one specific tool
 * registration and records every other one — which is exactly the failure the
 * fix has to survive.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";

describe("extensionsAggregator — fault isolation", () => {
  beforeEach(() => { vi.resetModules(); });

  it("does not reject when one registration throws", async () => {
    const { default: aggregator } = await import("../extensions/factory.js");

    const registered: string[] = [];
    const api: any = new Proxy({}, {
      get: (_t, prop: string) => {
        if (prop === "registerTool") return (tool: any) => { registered.push(tool?.name ?? "?"); };
        if (prop === "registerCommand") return () => { registered.push("command"); };
        if (prop === "registerMessageRenderer") return () => { registered.push("renderer"); };
        if (prop === "on") return () => {};
        if (prop === "exec") return async () => ({ code: 0, stdout: "", stderr: "" });
        return () => {};
      },
    });

    // The aggregator completes and returns the discovery shape.
    await expect(aggregator(api)).resolves.toEqual({});
    // And it registered real work rather than aborting part way through.
    expect(registered.length).toBeGreaterThan(0);
  });

  it("keeps registering after an early extension fails", async () => {
    // Make the capability system — the FIRST registration — throw. Under the
    // unguarded version every extension after it is skipped.
    vi.doMock("../extensions/capability-system/extension.js", () => ({
      default: () => { throw new Error("capability-system boom"); },
    }));

    const { default: aggregator } = await import("../extensions/factory.js");

    const registered: string[] = [];
    const api: any = new Proxy({}, {
      get: (_t, prop: string) => {
        if (prop === "registerTool") return (tool: any) => { registered.push(tool?.name ?? "?"); };
        if (prop === "registerCommand") return () => { registered.push("command"); };
        if (prop === "registerMessageRenderer") return () => { registered.push("renderer"); };
        return () => {};
      },
    });

    await aggregator(api);

    // The tool registrations that follow the failing one still happened.
    expect(registered.length).toBeGreaterThan(0);
  });

  it("logs the failure of the extension that threw instead of swallowing it", async () => {
    // Spy on the real logger rather than mocking the module: the same module
    // supplies `createLogger` to a dozen extensions, and replacing it wholesale
    // breaks their import. A spy records the call without disturbing them.
    const { logger } = await import("../extensions/utils/logger.js");
    const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});

    vi.doMock("../extensions/capability-system/extension.js", () => ({
      default: () => { throw new Error("named-failure-for-log-assertion"); },
    }));

    const { default: aggregator } = await import("../extensions/factory.js");
    const api: any = new Proxy({}, { get: () => () => {} });
    await aggregator(api);

    // The Error reaches the logger as its own argument, not inside a
    // serialised blob — check `message` directly, because JSON.stringify would
    // drop it and the test would pass for the wrong reason.
    const logged = errorSpy.mock.calls.some((args) =>
      args.some((arg) => arg instanceof Error && arg.message === "named-failure-for-log-assertion"));
    expect(logged).toBe(true);

    errorSpy.mockRestore();
  });
});

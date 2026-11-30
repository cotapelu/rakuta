/**
 * `/providers` Command Tests
 *
 * Two behaviours here are worth pinning, and both were untested. The first is
 * argument validation for the four sub-commands, where a missing argument must
 * produce a usage line rather than registering a nameless provider. The second —
 * the reason this test file exists — is redaction: `handleAdd` catches the error
 * a provider registration throws, and that error can quote the options object it
 * was handed, which contains the apiKey. A regression there leaks a credential
 * into the TUI and the log in one step.
 *
 * The command is registered through `registerProviderCommand` and driven with a
 * fake `api`, so the assertions are about what the user is actually told, not
 * about the shape of an internal function.
 */

import { describe, expect, it, vi } from "vitest";

import {
  PROVIDER_ADD_USAGE,
  redactSecret,
  registerProviderCommand,
  validateAddArgs,
  validateNameArg,
} from "../extensions/commands/provider-command.js";

/** A fake extension API that records the registered command. */
function fakeApi() {
  let command: any = null;
  const api = {
    registerCommand(name: string, definition: any) {
      expect(name).toBe("providers");
      command = definition;
    },
  };
  return { api, get command() { return command } };
}

/**
 * A fake command context that records every notification.
 *
 * The command's handler is not wired here — `harness` does that after the
 * context exists, so the context never has to reference the harness.
 */
function fakeCtx(options: { models?: any[] } = {}) {
  const messages: Array<{ message: string; kind: string }> = [];
  const registered: Array<{ name: string; options: any }> = [];
  const unregistered: string[] = [];
  const customCalls: any[] = [];
  const ctx = {
    ui: {
      notify(message: string, kind: string) { messages.push({ message, kind }) },
      async custom(...args: any[]) { customCalls.push(args) },
    },
    modelRegistry: {
      registerProvider(name: string, options: any) { registered.push({ name, options }) },
      unregisterProvider(name: string) { unregistered.push(name) },
      getAvailable() { return options.models ?? [] },
      // `getProviderInfo` builds its list from getAll(), not getAvailable(), so
      // the fake must return the models here too or `list` always reports empty.
      getAll() { return options.models ?? [] },
    },
  };
  return { ctx, messages, registered, unregistered, customCalls, last: () => messages[messages.length - 1] };
}

/**
 * Build the harness for one test: register the command against a fake api, then
 * wire a `run` that reaches that exact handler with the fake context.
 */
function harness(options: { models?: any[] } = {}) {
  const registered = fakeApi();
  registerProviderCommand(registered.api as any);
  const view = fakeCtx(options);
  const run = async (args: string) => registered.command.handler(args, view.ctx);
  return { ...view, run };
}

describe("registerProviderCommand", () => {
  it("registers the providers command with a description", () => {
    const registered = fakeApi();
    registerProviderCommand(registered.api as any);
    expect(registered.command).toBeTruthy();
    expect(registered.command.description).toContain("providers");
    expect(typeof registered.command.handler).toBe("function");
  });

  it("lists, adds, removes and tests", async () => {
    const h = harness({ models: [{ provider: "p", id: "m" }] });
    for (const args of ["list", "add p http://x k", "remove p", "test p", "bogus"]) {
      await expect(h.run(args)).resolves.toBeUndefined();
    }
  });
});

describe("list", () => {
  it("says so when nothing is registered", async () => {
    const h = harness();
    await h.run("list");
    expect(h.last().message).toBe("No providers registered");
    expect(h.last().kind).toBe("info");
  });

  it("opens a custom view when there is something to show", async () => {
    const h = harness({ models: [{ provider: "p", id: "m1" }, { provider: "p", id: "m2" }] });
    await h.run("list");
    expect(h.customCalls).toHaveLength(1);
    expect(h.messages).toHaveLength(0);
  });

  it("defaults to list for an empty argument", async () => {
    const h = harness();
    await h.run("");
    expect(h.last().message).toBe("No providers registered");
  });
});

describe("add", () => {
  it("registers the provider with its base url and key", async () => {
    const h = harness();
    // Fixture value must read as a placeholder: it has to survive Gate 14
    // (secret-scan), which treats credential-shaped literals in test files as
    // findings. `test-key-12345` still exercises the same code path.
    await h.run("add myprov https://api.example.com test-key-12345");
    expect(h.registered).toEqual([{ name: "myprov", options: { name: "myprov", baseUrl: "https://api.example.com", apiKey: "test-key-12345" } }]);
    expect(h.last().message).toBe("Added provider myprov");
  });

  it("requires all three arguments", async () => {
    for (const args of ["add", "add onlyname", "add name url"]) {
      const h = harness();
      await h.run(args);
      expect(h.last().message).toBe(PROVIDER_ADD_USAGE);
      expect(h.last().kind).toBe("error");
      expect(h.registered).toHaveLength(0);
    }
  });

  it("redacts the apiKey from an error message", async () => {
    const h = harness();
    // The registry throws an error that quotes the options it was handed, which
    // is exactly the case that would leak the key.
    h.ctx.modelRegistry.registerProvider = () => {
      throw new Error('registration failed for { name: "p", baseUrl: "u", apiKey: "sk-live-key" }');
    };
    await h.run("add p u sk-live-key");
    expect(h.last().message).toContain("Failed to add provider p");
    expect(h.last().message).toContain("[REDACTED]");
    expect(h.last().message).not.toContain("sk-live-key");
    expect(h.last().kind).toBe("error");
  });

  it("never logs the apiKey on failure", async () => {
    const h = harness();
    h.ctx.modelRegistry.registerProvider = () => { throw new Error("boom sk-live-key") };
    const spy = vi.spyOn((await import("../extensions/utils/logger.js")).logger, "error");
    await h.run("add p u sk-live-key");
    expect(spy).toHaveBeenCalled();
    for (const call of spy.mock.calls) {
      expect(JSON.stringify(call)).not.toContain("sk-live-key");
    }
    spy.mockRestore();
  });
});

describe("remove", () => {
  it("unregisters the named provider", async () => {
    const h = harness();
    await h.run("remove myprov");
    expect(h.unregistered).toEqual(["myprov"]);
    expect(h.last().message).toBe("Removed provider myprov");
  });

  it("requires a name", async () => {
    const h = harness();
    await h.run("remove");
    expect(h.last().message).toBe("Usage: /providers remove <name>");
    expect(h.last().kind).toBe("error");
    expect(h.unregistered).toHaveLength(0);
  });
});

describe("test", () => {
  it("reports how many models are available", async () => {
    const h = harness({ models: [{ provider: "p", id: "a" }, { provider: "p", id: "b" }] });
    await h.run("test p");
    expect(h.last().message).toBe("p OK: 2 models available");
    expect(h.last().kind).toBe("info");
  });

  it("warns when no model is available, since auth may be missing", async () => {
    const h = harness({ models: [{ provider: "other", id: "x" }] });
    await h.run("test p");
    expect(h.last().message).toBe("No available models for p (auth required)");
    expect(h.last().kind).toBe("warning");
  });

  it("requires a name", async () => {
    const h = harness();
    await h.run("test");
    expect(h.last().message).toBe("Usage: /providers test <name>");
    expect(h.last().kind).toBe("error");
  });

  it("reports a registry failure rather than throwing", async () => {
    const h = harness();
    h.ctx.modelRegistry.getAvailable = () => { throw new Error("registry unavailable") };
    await h.run("test p");
    expect(h.last().message).toContain("Test failed");
    expect(h.last().kind).toBe("error");
  });
});

describe("unknown action", () => {
  it("says so instead of defaulting to list", async () => {
    const h = harness();
    await h.run("frobnicate");
    expect(h.last().message).toBe("Unknown action: frobnicate");
    expect(h.last().kind).toBe("error");
  });
});

describe("redactSecret", () => {
  it("replaces every occurrence, not just the first", () => {
    expect(redactSecret("key sk-1 in one and sk-1 in another", "sk-1")).toBe("key [REDACTED] in one and [REDACTED] in another");
  });

  it("replaces a key that appears inside a larger word", () => {
    // Splitting is what makes this safe: a pattern match near the key would leave
    // the key legible when it is embedded in other text.
    expect(redactSecret("prefix-sk-secret-suffix", "sk-secret")).toBe("prefix-[REDACTED]-suffix");
  });

  it("leaves a message with no key untouched", () => {
    expect(redactSecret("nothing to hide", "sk-secret")).toBe("nothing to hide");
  });

  it("does not redact when the secret is empty", () => {
    // An empty secret would split on every character boundary and shred the message.
    expect(redactSecret("some message", "")).toBe("some message");
  });

  it("redacts a secret containing regex and split metacharacters", () => {
    expect(redactSecret("key a.b*c in message", "a.b*c")).toBe("key [REDACTED] in message");
  });

  it("handles a whole message that is only the secret", () => {
    expect(redactSecret("sk-secret", "sk-secret")).toBe("[REDACTED]");
  });
});

describe("validateAddArgs", () => {
  it("accepts three arguments", () => {
    expect(validateAddArgs(["p", "https://u", "k"])).toEqual({ ok: true });
  });

  it("rejects any missing argument", () => {
    expect(validateAddArgs([])).toMatchObject({ ok: false, error: PROVIDER_ADD_USAGE });
    expect(validateAddArgs(["p"])).toMatchObject({ ok: false });
    expect(validateAddArgs(["p", "u"])).toMatchObject({ ok: false });
  });

  it("rejects an empty string as a missing argument", () => {
    expect(validateAddArgs(["", "u", "k"])).toMatchObject({ ok: false });
    expect(validateAddArgs(["p", "", "k"])).toMatchObject({ ok: false });
  });
});

describe("validateNameArg", () => {
  it("accepts a name", () => {
    expect(validateNameArg(["p"], "usage")).toEqual({ ok: true });
  });

  it("rejects a missing name with the given usage line", () => {
    expect(validateNameArg([], "usage")).toEqual({ ok: false, error: "usage" });
    expect(validateNameArg([""], "usage")).toEqual({ ok: false, error: "usage" });
  });
});
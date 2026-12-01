/**
 * Keybinding extension wiring tests.
 *
 * `normalize-terminal-key.test.ts` pins the pure decoder; nothing drove the
 * wiring around it — `loadKeybindings`, `buildKeyToCmd`, `handleInputData` and
 * `registerKeybindingExtension` were ~40% of the file, never executed. This
 * suite drives the whole path with fakes: a config on disk, a session_start
 * handler, a terminal-input callback, and the idle/UI guards that decide
 * whether a key press reaches the agent at all.
 */

import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MOCK_HOME = mkdtempSync(join(tmpdir(), "kb-home-"));

vi.mock("node:os", async (importOriginal) => ({ ...(await importOriginal()), homedir: () => MOCK_HOME }));
vi.mock("@earendil-works/pi-coding-agent", () => ({ getAgentDir: () => join(MOCK_HOME, ".piclaw", "agent") }));

const { registerKeybindingExtension } = await import("../extensions/keybinding/keybinding-extension.js");

/** Write the config file the extension reads, in a per-test home. */
function writeConfig(config: unknown): void {
  mkdirSync(join(MOCK_HOME, ".piclaw"), { recursive: true });
  writeFileSync(join(MOCK_HOME, ".piclaw", "config.json"), JSON.stringify(config), "utf8");
}

/** Build a fake api/ctx pair and return the captured terminal-input callback. */
function harness(options: { isIdle?: boolean; hasUI?: boolean; sendThrows?: boolean } = {}) {
  const startHandlers: Array<(event: unknown, ctx: unknown) => Promise<void>> = [];
  const sent: string[] = [];
  const notified: string[] = [];
  let inputHandler: ((data: string) => void) | undefined;
  let unsubscribe = vi.fn();
  const api = {
    on: (event: string, handler: any) => { if (event === "session_start") startHandlers.push(handler); },
    sendUserMessage: (msg: string) => {
      if (options.sendThrows) throw new Error("no session");
      sent.push(msg);
    },
  };
  const ctx = {
    isIdle: () => options.isIdle ?? true,
    hasUI: options.hasUI ?? true,
    ui: {
      onTerminalInput: (fn: (data: string) => void) => { inputHandler = fn; return unsubscribe; },
      notify: (msg: string) => notified.push(msg),
    },
  };
  registerKeybindingExtension(api as never);
  return { startHandlers, sent, notified, ctx, inputHandler: () => inputHandler, unsubscribe: () => unsubscribe };
}

/** Write the config, boot the extension, and return the harness. */
async function boot(config: unknown, options: Parameters<typeof harness>[0] = {}) {
  if (config !== null) writeConfig(config);
  const h = harness(options);
  await h.startHandlers[0]({}, h.ctx);
  return h;
}

beforeEach(() => {
  rmSync(join(MOCK_HOME, ".piclaw"), { recursive: true, force: true });
});

afterEach(() => {
  rmSync(join(MOCK_HOME, ".piclaw"), { recursive: true, force: true });
});

describe("keybinding extension — session start", () => {
  it("subscribes to terminal input when bindings exist", async () => {
    writeConfig({ keybindings: { team: "t" } });
    const h = await boot({ keybindings: { team: "t" } });
    expect(h.inputHandler()).toBeTypeOf("function");
  });

  it("does not subscribe without a config or bindings", async () => {
    const bare = await boot({});
    expect(bare.inputHandler()).toBeUndefined();
  });

  it("reports a broken config and continues with no bindings", async () => {
    mkdirSync(join(MOCK_HOME, ".piclaw"), { recursive: true });
    writeFileSync(join(MOCK_HOME, ".piclaw", "config.json"), "{ not json", "utf8");
    const h = await boot(null);
    expect(h.inputHandler()).toBeUndefined();
  });
});

describe("keybinding extension — input handling", () => {
  it("sends the bound slash command and consumes the key", async () => {
    const h = await boot({ keybindings: { team: "t" } });
    const outcome = h.inputHandler()!("t");
    expect(h.sent).toEqual(["/team"]);
    expect(outcome).toEqual({ consume: true });
  });

  it("matches a binding spelled as an escape sequence", async () => {
    const h = await boot({ keybindings: { tree: "f5" } });
    h.inputHandler()!("\x1b[15~");
    expect(h.sent).toEqual(["/tree"]);
  });

  it("matches a ctrl binding sent as a control byte", async () => {
    const h = await boot({ keybindings: { providers: "ctrl+p" } });
    h.inputHandler()!("\x10");
    expect(h.sent).toEqual(["/providers"]);
  });

  it("ignores keys while the agent is busy or without a UI", async () => {
    for (const options of [{ isIdle: false }, { hasUI: false }]) {
      const h = await boot({ keybindings: { team: "t" } }, options);
      expect(h.inputHandler()!("t")).toBeUndefined();
      expect(h.sent).toEqual([]);
    }
  });

  it("ignores unmapped keys and non-key sequences", async () => {
    const h = await boot({ keybindings: { team: "t" } });
    expect(h.inputHandler()!("z")).toBeUndefined();
    expect(h.inputHandler()!("\x1b")).toBeUndefined();
    expect(h.sent).toEqual([]);
  });

  it("notifies and still consumes when sending fails", async () => {
    const h = await boot({ keybindings: { team: "t" } }, { sendThrows: true });
    const outcome = h.inputHandler()!("t");
    expect(h.notified[0]).toContain("Failed to execute team");
    expect(outcome).toEqual({ consume: true });
  });

  it("skips empty and non-string binding values", async () => {
    writeConfig({ keybindings: { team: "", broken: 42 } });
    const h = harness();
    await h.startHandlers[0]({}, h.ctx);
    expect(h.inputHandler()).toBeUndefined();
  });
});
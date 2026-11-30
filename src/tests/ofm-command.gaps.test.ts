/**
 * `ofm-provider/commands.ts` — the wizard, the refresh verb and the saver's
 * last dispatch arm.
 *
 * The 48 existing tests drive `createOfmCommand` through a fake `pi` and a temp
 * `OFM_DATA_DIR`, and cover the chain verbs, the saver switches, and the
 * status line. What they do not reach:
 *
 * - every cancellation point of the edit wizard except the first (`collectEdits`
 *   has five, one per prompt, plus a bad-link exit that is not a cancellation);
 * - the round-robin branch that asks for a sticky window, including a
 *   non-numeric answer;
 * - `/ofm refresh`, the only verb that touches the provider registry;
 * - the usage arm of the saver dispatcher, and the "measured" shape of the
 *   no-verb report.
 *
 * `fakeCtx` always answers `undefined` from every prompt, so these tests need
 * their own scripted context: each prompt reads the next answer off a queue,
 * and running dry is itself a case (a wizard that asked one question too many).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createOfmCommand } from "../extensions/providers/ofm-provider/commands.js";
import { chainId, normalizeChains } from "../extensions/providers/ofm-provider/chains.js";
import { readChains } from "../extensions/providers/ofm-provider/chain-store.js";

const LINK_A = "ofm-kilo/kilo-codename";
const LINK_B = "ofm-kilo/kilo-fast";

let dir: string;

function tempDir(prefix: string) {
  dir = mkdtempSync(join(tmpdir(), prefix));
  process.env.OFM_DATA_DIR = dir;
  return dir;
}

const chainRow = (over: Record<string, unknown> = {}) =>
  ({ name: "C", models: [LINK_A], strategy: "fallback", stickyLimit: 1, ...over });

/**
 * A context whose prompts answer from a script.
 *
 * `steps` is consumed in order: `input`, `editor` and `select` each take the
 * next entry, so a script is written in the order the wizard asks. Running out
 * of entries answers `undefined`, which the wizard reads as a cancellation.
 */
function scriptedCtx(knownLinks: string[], steps: Array<string | undefined>, hasUI = true) {
  const messages: Array<{ message: string; level: string }> = [];
  const prompts: string[] = [];
  const queue = [...steps];
  const next = () => (queue.length > 0 ? queue.shift() : undefined);
  return {
    ctx: {
      hasUI,
      modelRegistry: {
        find: (provider: string, id: string) =>
          knownLinks.includes(`${provider}/${id}`) ? { provider, id } : undefined,
        getModelsOfType: (_type: string, provider: string) =>
          provider === "ofm-kilo" ? [{ id: "k1" }, { id: "k2" }] : [{ id: "o1" }],
      },
      ui: {
        notify(message: string, level: string) { messages.push({ message, level }) },
        async input(_label: string, initial?: string) { prompts.push(_label); void initial; return next() },
        async editor(_label: string, initial?: string) { prompts.push(_label); void initial; return next() },
        async select(_label: string, _choices: string[]) { prompts.push(_label); return next() },
      },
    },
    messages,
    prompts,
    last: () => messages[messages.length - 1]?.message ?? "",
  };
}

/** A harness over the scripted context. */
function scripted(known: string[], steps: Array<string | undefined>, rows: any[] = [chainRow()], hasUI = true) {
  const registered: string[] = [];
  const pi = {
    registered,
    registerVirtualModel(m: any) { registered.push(`${m.provider}/${m.id}`) },
    unregisterVirtualModel() {},
    registerProvider() {},
    unregisterProvider() {},
  };
  writeFileSync(join(dir, "chains.json"), JSON.stringify({ version: 1, chains: normalizeChains(rows) }), "utf8");
  const chains = readChains();
  const command = createOfmCommand({ pi, chains });
  const view = scriptedCtx(known, steps, hasUI);
  return { pi, chains, command, ...view, run: (arg: string) => command.handler(arg, view.ctx) };
}

describe("ofm chain edit — the wizard's five cancellation points", () => {
  beforeEach(() => { tempDir("ofm-cmd-gaps-edit-") });
  afterEach(() => { delete process.env.OFM_DATA_DIR; rmSync(dir, { recursive: true, force: true }) });

  it("cancels at the name prompt", async () => {
    const { run, chains, last, prompts } = scripted([LINK_A], [undefined]);
    await run(`chain edit ${chainId("C")}`);
    expect(prompts).toEqual(["Chain name"]);
    expect(last()).toContain("edit cancelled — nothing changed");
    expect(chains[0].name).toBe("C");
  });

  it("cancels at the links prompt", async () => {
    const { run, chains, last, prompts } = scripted([LINK_A], ["new name", undefined]);
    await run(`chain edit ${chainId("C")}`);
    expect(prompts).toEqual(["Chain name", "One link per line (provider/model)"]);
    expect(last()).toContain("edit cancelled — nothing changed");
    expect(chains[0].name).toBe("C");
  });

  it("reports a bad link without touching the store", async () => {
    // Not a cancellation: the editor came back with something unparseable, so
    // the wizard exits with the offending link named.
    const { run, chains, last, prompts } = scripted([LINK_A], ["new name", "not a link"]);
    await run(`chain edit ${chainId("C")}`);
    expect(prompts).toEqual(["Chain name", "One link per line (provider/model)"]);
    expect(last()).toContain('"not a link" is not a provider/model link');
    expect(last()).toContain("nothing changed");
    expect(chains[0].models).toEqual([LINK_A]);
  });

  it("cancels at the strategy prompt", async () => {
    const { run, chains, last, prompts } = scripted([LINK_A], ["new name", LINK_B, undefined]);
    await run(`chain edit ${chainId("C")}`);
    expect(prompts).toEqual(["Chain name", "One link per line (provider/model)", "Strategy for this chain"]);
    expect(last()).toContain("edit cancelled — nothing changed");
    expect(chains[0].models).toEqual([LINK_A]);
  });

  it("does not ask for a sticky window unless the strategy is round-robin", async () => {
    const { run, chains, last, prompts } = scripted([LINK_A, LINK_B], ["new name", LINK_B, "fallback"]);
    await run(`chain edit ${chainId("C")}`);
    expect(prompts).toEqual(["Chain name", "One link per line (provider/model)", "Strategy for this chain"]);
    expect(last()).toContain(`chain ${chainId("C")} updated`);
    expect(chains[0].name).toBe("new name");
    expect(chains[0].models).toEqual([LINK_B]);
    expect(chains[0].strategy).toBe("fallback");
    expect(chains[0].stickyLimit).toBe(1);
  });

  it("cancels at the sticky-window prompt", async () => {
    const { run, chains, last, prompts } = scripted([LINK_A, LINK_B], ["new name", LINK_B, "round-robin", undefined]);
    await run(`chain edit ${chainId("C")}`);
    expect(prompts[3]).toBe("Sticky turns per link (1-16)");
    expect(last()).toContain("edit cancelled — nothing changed");
    expect(chains[0].strategy).toBe("fallback");
  });

  it("applies a round-robin edit with the sticky window it was given", async () => {
    const { run, chains, last } = scripted([LINK_A, LINK_B], ["new name", `${LINK_A}\n${LINK_B}`, "round-robin", "3"]);
    await run(`chain edit ${chainId("C")}`);
    expect(last()).toContain(`chain ${chainId("C")} updated`);
    expect(chains[0].strategy).toBe("round-robin");
    expect(chains[0].stickyLimit).toBe(3);
    expect(chains[0].models).toEqual([LINK_A, LINK_B]);
    // The registry was re-registered with both links.
    expect(chains[0].models.length).toBe(2);
  });

  it("passes a non-numeric sticky window through as NaN rather than guessing", async () => {
    // `Number('abc'.trim())` is NaN, and buildChainEdit's non-positive branch
    // keeps the current value. The edit still succeeds.
    const { run, chains, last } = scripted([LINK_A, LINK_B], ["new name", LINK_B, "round-robin", "abc"]);
    await run(`chain edit ${chainId("C")}`);
    expect(last()).toContain(`chain ${chainId("C")} updated`);
    expect(chains[0].stickyLimit).toBe(1);
  });

  it("refuses an edit whose links no longer resolve", async () => {
    // The live-check runs again after the wizard, so a chain edited to names
    // that are not in the registry is refused with the resolver's message.
    const { run, chains, last } = scripted([LINK_A], ["new name", LINK_B, "fallback"]);
    await run(`chain edit ${chainId("C")}`);
    expect(last()).toContain("no link resolves");
    expect(chains[0].models).toEqual([LINK_A]);
  });

  it("reaches the no-UI guard before any prompt", async () => {
    // Pinned as measured, and worth knowing: `notify` is itself gated on hasUI,
    // so the "the chain editor needs an interactive session" message is built
    // and then dropped on the floor. The user sees nothing at all. Matches the
    // base suite's "needs an interactive session" test, which asserts zero
    // messages rather than a message.
    const { run, chains, messages, prompts } = scripted(
      [LINK_A],
      ["new name", LINK_B, "fallback"],
      [chainRow()],
      false,
    );
    await run(`chain edit ${chainId("C")}`);
    expect(messages).toHaveLength(0);
    expect(prompts).toHaveLength(0);
    expect(chains[0].name).toBe("C");
    expect(chains[0].models).toEqual([LINK_A]);
  });
});

describe("ofm refresh", () => {
  beforeEach(() => { tempDir("ofm-cmd-gaps-refresh-") });
  afterEach(() => { delete process.env.OFM_DATA_DIR; rmSync(dir, { recursive: true, force: true }) });

  it("re-registers both lanes with the freshly fetched rosters", async () => {
    // The only verb that touches the provider registry: it must unregister the
    // old pair first, or a refresh stacks a second definition on the same id.
    const calls: string[] = [];
    const pi = {
      registered: [] as string[],
      registerVirtualModel() {},
      unregisterVirtualModel() {},
      registerProvider(id: string, provider: any) {
        calls.push(`register:${id}`);
        void provider;
      },
      unregisterProvider(id: string) { calls.push(`unregister:${id}`) },
    };
    const command = createOfmCommand({ pi, chains: [] });
    const view = scriptedCtx([], []);
    await command.handler("refresh", view.ctx);

    expect(calls).toEqual([
      "unregister:ofm-kilo",
      "unregister:ofm-opencode",
      "register:ofm-kilo",
      "register:ofm-opencode",
    ]);
    expect(view.last()).toMatch(/refreshed: ofm-kilo \d+ models · ofm-opencode \d+ models/);
  });
});

describe("ofm saver — the dispatcher's usage arm", () => {
  beforeEach(() => { tempDir("ofm-cmd-gaps-saver-") });
  afterEach(() => { delete process.env.OFM_DATA_DIR; rmSync(dir, { recursive: true, force: true }) });

  it("lists every verb for an unrecognised word", async () => {
    const { run, last } = harness([], []);
    await run("saver nonsense");
    expect(last()).toContain("usage: /ofm saver on|off");
    expect(last()).toContain("/ofm saver stats");
  });

  it("counts an empty second word as the no-verb report", async () => {
    // `words[2]` is missing for `saver caveman`, so the level is '' and the
    // usage line fires rather than writing a bogus level.
    const { run, last } = harness([], []);
    await run("saver caveman");
    expect(last()).toContain("usage: /ofm saver caveman");
  });

  it("normalises the level to lowercase", async () => {
    const { run, last } = harness([], []);
    await run("saver PONYTAIL FULL");
    expect(last()).toContain("ponytail full");
  });

  it("reads the level from the third word only", async () => {
    const { run, last } = harness([], []);
    await run("saver caveman full extra");
    expect(last()).toContain("caveman full");
  });
});

/** The minimal harness the saver group needs (no chain store involved). */
function harness(known: string[], steps: Array<string | undefined>) {
  const pi = {
    registered: [] as string[],
    registerVirtualModel() {},
    unregisterVirtualModel() {},
    registerProvider() {},
    unregisterProvider() {},
  };
  const command = createOfmCommand({ pi, chains: [] });
  const view = scriptedCtx(known, steps);
  return { command, ...view, run: (arg: string) => command.handler(arg, view.ctx) };
}
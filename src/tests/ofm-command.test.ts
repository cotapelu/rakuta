/**
 * OFM `/ofm` Command Tests
 *
 * The command was moved out of the 398-line factory into `commands.js`, so
 * these tests are what proves the extraction kept its behaviour: every message
 * string, every early return, and the "write the file, resync the live list,
 * re-register the chain" dance the factory depends on.
 *
 * The surface under test is `createOfmCommand({ pi, chains })` driven through a
 * fake `pi` and a temp `OFM_DATA_DIR`. `harness` mirrors the factory exactly:
 * it reads the chain store into the array it hands the command, so a mutation
 * through the command is a mutation of the live list, just as in production.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createOfmCommand } from "../extensions/providers/ofm-provider/commands.js";
import { chainId, normalizeChains } from "../extensions/providers/ofm-provider/chains.js";
import { readChains } from "../extensions/providers/ofm-provider/chain-store.js";

const LINK_A = "ofm-kilo/kilo-codename";
const LINK_B = "ofm-kilo/kilo-fast";
const LINK_C = "ofm-opencode/grok-code";

/** A `pi` that records what the command did to the model registry. */
function fakePi() {
  const registered: string[] = [];
  const unregistered: string[] = [];
  return {
    registered,
    unregistered,
    registerVirtualModel(model: any) { registered.push(`${model.provider}/${model.id}`) },
    unregisterVirtualModel(provider: string, id: string) { unregistered.push(`${provider}/${id}`) },
    registerProvider() {},
    unregisterProvider() {},
  };
}

/** A command context that knows about `chains`' links and nothing else. */
function fakeCtx(knownLinks: string[], hasUI: boolean) {
  const messages: Array<{ message: string; level: string }> = [];
  return {
    ctx: {
      hasUI,
      modelRegistry: {
        find(provider: string, id: string) {
          return knownLinks.includes(`${provider}/${id}`) ? { provider, id } : undefined
        },
        getModelsOfType(type: string, provider: string) {
          return provider === "ofm-kilo" ? [{ id: "k1" }, { id: "k2" }] : [{ id: "o1" }]
        },
      },
      ui: {
        notify(message: string, level: string) { messages.push({ message, level }) },
        async input() { return undefined },
        async editor() { return undefined },
        async select() { return undefined },
      },
    },
    messages,
    last: () => messages[messages.length - 1]?.message ?? "",
  };
}

/** Everything a test needs to drive the command over a temp data dir. */
function harness(knownLinks: string[], opts: { hasUI?: boolean; chains?: any[] } = {}) {
  const pi = fakePi();
  // Exactly what the factory does: the store is the source of truth at startup.
  const chains = opts.chains ?? readChains();
  const command = createOfmCommand({ pi, chains });
  const view = fakeCtx(knownLinks, opts.hasUI ?? true);
  return { pi, chains, command, ...view, run: (arg: string) => command.handler(arg, view.ctx) };
}

/** Point the store at a fresh temp dir; caller must rm it in afterEach. */
let dir: string;

function tempDir(prefix: string) {
  dir = mkdtempSync(join(tmpdir(), prefix));
  process.env.OFM_DATA_DIR = dir;
  return dir;
}

const chainRow = (over: Record<string, unknown> = {}) =>
  ({ name: "C", models: [LINK_A], strategy: "fallback", stickyLimit: 1, ...over });

/** Write the store, then build a harness whose live list is what was written. */
function seeded(known: string[], rows: any[], hasUI = true) {
  writeFileSync(join(dir, "chains.json"), JSON.stringify({ version: 1, chains: normalizeChains(rows) }), "utf8");
  return harness(known, { hasUI });
}

describe("ofm command wiring", () => {
  beforeEach(() => { tempDir("ofm-cmd-") });
  afterEach(() => { delete process.env.OFM_DATA_DIR; rmSync(dir, { recursive: true, force: true }) });

  it("advertises its verbs in the description", () => {
    const { command } = harness([]);
    expect(command.description).toContain("status");
    expect(command.description).toContain("refresh");
    expect(command.description).toContain("saver");
    expect(command.description).toContain("chain");
  });

  it("reports status with no argument", async () => {
    const { run, last } = harness([LINK_A]);
    await run("");
    expect(last()).toContain("ofm-kilo: 2 free models");
    expect(last()).toContain("ofm-opencode: 1 free models");
    expect(last()).toContain("chains: 0");
  });

  it("treats an unknown verb as status", async () => {
    const { run, last } = harness([]);
    await run("nonsense");
    expect(last()).toContain("ofm-kilo:");
  });

  it("stays silent without a UI", async () => {
    const { run, messages } = harness([], { hasUI: false });
    await run("");
    expect(messages).toHaveLength(0);
  });

  it("survives a null argument", async () => {
    const { run, last } = harness([]);
    await run(null as unknown as string);
    expect(last()).toContain("ofm-kilo:");
  });

  it("reports the chain count it actually holds", async () => {
    const { run, last } = harness([LINK_A], { chains: normalizeChains([chainRow(), chainRow({ name: "D", models: [LINK_B] })]) });
    await run("status");
    expect(last()).toContain("chains: 2");
  });
});

describe("ofm chain add", () => {
  beforeEach(() => { tempDir("ofm-cmd-add-") });
  afterEach(() => { delete process.env.OFM_DATA_DIR; rmSync(dir, { recursive: true, force: true }) });

  it("stores, resyncs the live list and registers the chain", async () => {
    const { run, pi, chains, last } = harness([LINK_A, LINK_B]);
    await run(`chain add My Chain | ${LINK_A} | ${LINK_B}`);
    expect(last()).toContain("added with 2/2 links live");
    expect(chains).toHaveLength(1);
    expect(chains[0].id).toBe(chainId("My Chain"));
    expect(pi.registered).toEqual([`ofm-chain/${chainId("My Chain").slice(6)}`]);
  });

  it("keeps an existing chain when a second is added", async () => {
    const { run, chains } = harness([LINK_A, LINK_B], { chains: normalizeChains([chainRow()]) });
    await run(`chain add D | ${LINK_B}`);
    expect(chains).toHaveLength(2);
    expect(chains[0].id).toBe(chainId("C"));
  });

  it("accepts a dead link and names it, keeping the live ones", async () => {
    const { run, chains, last } = harness([LINK_A]);
    await run(`chain add C | ${LINK_A} | ofm-kilo/does-not-exist`);
    expect(last()).toContain("1/2 links live");
    expect(last()).toContain("not resolving right now: ofm-kilo/does-not-exist");
    expect(chains[0].models).toEqual([LINK_A, "ofm-kilo/does-not-exist"]);
  });

  it("refuses an add whose links are all dead", async () => {
    const { run, chains, last } = harness([]);
    await run(`chain add C | ${LINK_A}`);
    expect(last()).toContain("no link resolves right now");
    expect(chains).toHaveLength(0);
    // A refused add writes nothing at all: the existing chains file is never
    // touched, so a refusal cannot clobber what the user already stored.
    expect(() => readFileSync(join(dir, "chains.json"), "utf8")).toThrow();
  });

  it("reports a parse error with an example, storing nothing", async () => {
    const { run, chains, last } = harness([LINK_A]);
    await run("chain add Only A Name");
    expect(last()).toContain("usage: /ofm chain add");
    expect(last()).toContain("round-robin:2");
    expect(chains).toHaveLength(0);
  });

  it("names a bad link instead of dropping it silently", async () => {
    const { run, last } = harness([LINK_A]);
    await run(`chain add C | ${LINK_A} | garbage`);
    expect(last()).toContain('"garbage" is not a provider/model link');
  });

  it("parses a strategy with its sticky window", async () => {
    const { run, chains, last } = harness([LINK_A, LINK_B]);
    await run(`chain add C | ${LINK_A} | ${LINK_B} | round-robin:3`);
    expect(chains[0].strategy).toBe("round-robin");
    expect(chains[0].stickyLimit).toBe(3);
    expect(last()).toContain("round-robin:3");
  });

  it("reads the name as everything before the pipes", async () => {
    const { run, chains } = harness([LINK_A, LINK_B]);
    await run(`chain add Wide Open | ${LINK_A} | ${LINK_B}`);
    expect(chains[0].name).toBe("Wide Open");
  });
});

describe("ofm chain list", () => {
  beforeEach(() => { tempDir("ofm-cmd-list-") });
  afterEach(() => { delete process.env.OFM_DATA_DIR; rmSync(dir, { recursive: true, force: true }) });

  it("lists one line per chain with its live count", async () => {
    const { run, last } = seeded([LINK_A], [chainRow({ models: [LINK_A, LINK_C] })]);
    await run("chain");
    expect(last()).toContain(chainId("C"));
    expect(last()).toContain("1/2 live");
    expect(last()).toContain(`${LINK_A} → ⚠ ${LINK_C}`);
  });

  it("marks a disabled chain", async () => {
    const { run, last } = seeded([LINK_A], [chainRow({ enabled: false })]);
    await run("chain");
    expect(last()).toContain("⏸");
  });

  it("names the sticky window on the strategy", async () => {
    const { run, last } = seeded([LINK_A, LINK_B], [chainRow({ models: [LINK_A, LINK_B], strategy: "round-robin", stickyLimit: 4 })]);
    await run("chain");
    expect(last()).toContain("[round-robin:4]");
  });

  it("tells a first-time user how to add one", async () => {
    const { run, last } = harness([]);
    await run("chain");
    expect(last()).toContain("no chains yet — add one with /ofm chain add");
  });

  it("falls through from an unknown sub-verb to the listing", async () => {
    const { run, last } = seeded([LINK_A], [chainRow()]);
    await run("chain bogus-verb");
    expect(last()).toContain(chainId("C"));
  });
});

describe("ofm chain set", () => {
  beforeEach(() => { tempDir("ofm-cmd-set-") });
  afterEach(() => { delete process.env.OFM_DATA_DIR; rmSync(dir, { recursive: true, force: true }) });

  it("replaces the links", async () => {
    const { run, chains, pi, last } = seeded([LINK_B, LINK_C], [chainRow()]);
    await run(`chain set ${chainId("C")} links ${LINK_B} | ${LINK_C}`);
    expect(last()).toContain("now links 2/2 live");
    expect(chains[0].models).toEqual([LINK_B, LINK_C]);
    expect(pi.registered).toHaveLength(1);
  });

  it("refuses a link list that is all dead", async () => {
    const { run, chains, last } = seeded([], [chainRow()]);
    await run(`chain set ${chainId("C")} links ${LINK_B}`);
    expect(last()).toContain("no link resolves right now");
    expect(chains[0].models).toEqual([LINK_A]);
  });

  it("accepts a target spelled as its display name", async () => {
    const { run, chains } = seeded([LINK_B], [chainRow()]);
    await run(`chain set C links ${LINK_B}`);
    expect(chains[0].models).toEqual([LINK_B]);
  });

  it("sets a strategy", async () => {
    const { run, chains, last } = seeded([LINK_A], [chainRow()]);
    await run(`chain set ${chainId("C")} strategy round-robin`);
    expect(chains[0].strategy).toBe("round-robin");
    expect(last()).toContain("updated (round-robin)");
  });

  it("refuses a strategy outside fallback|round-robin", async () => {
    const { run, chains, last } = seeded([LINK_A], [chainRow()]);
    await run(`chain set ${chainId("C")} strategy bogus`);
    expect(last()).toContain("strategy must be fallback or round-robin");
    expect(chains[0].strategy).toBe("fallback");
  });

  it("sets a sticky window", async () => {
    const { run, chains, last } = seeded([LINK_A], [chainRow()]);
    await run(`chain set ${chainId("C")} sticky 5`);
    expect(chains[0].stickyLimit).toBe(5);
    expect(last()).toContain("(fallback:5)");
  });

  it("clamps a sticky window to 1..16", async () => {
    const { run, chains, last } = seeded([LINK_A], [chainRow()]);
    await run(`chain set ${chainId("C")} sticky 99`);
    expect(last()).toContain("sticky must be 1..16");
    expect(chains[0].stickyLimit).toBe(1);
  });

  it("rejects a non-integer sticky window", async () => {
    const { run, last } = seeded([LINK_A], [chainRow()]);
    await run(`chain set ${chainId("C")} sticky two`);
    expect(last()).toContain("sticky must be 1..16");
  });

  it("rejects a sticky window of zero", async () => {
    const { run, last } = seeded([LINK_A], [chainRow()]);
    await run(`chain set ${chainId("C")} sticky 0`);
    expect(last()).toContain("sticky must be 1..16");
  });

  it("echoes all three usages on garbage", async () => {
    const { run, last } = seeded([LINK_A], [chainRow()]);
    await run("chain set nonsense at all");
    expect(last()).toContain("usage: /ofm chain set <id|name> links <a> | <b>");
    expect(last()).toContain("strategy fallback|round-robin[:sticky]");
    expect(last()).toContain("sticky <n>");
  });

  it("falls through to the usage when the target is unknown", async () => {
    const { run, last } = seeded([LINK_A], [chainRow()]);
    await run("chain set ghost links a | b");
    expect(last()).toContain("usage: /ofm chain set");
  });

  it("does not register a chain that was disabled while editing it", async () => {
    const { run, chains, pi } = seeded([LINK_B], [chainRow({ enabled: false })]);
    await run(`chain set C links ${LINK_B}`);
    expect(chains[0].models).toEqual([LINK_B]);
    expect(pi.registered).toHaveLength(0);
  });
});

describe("ofm chain remove and toggle", () => {
  beforeEach(() => { tempDir("ofm-cmd-rm-") });
  afterEach(() => { delete process.env.OFM_DATA_DIR; rmSync(dir, { recursive: true, force: true }) });

  it("removes a chain and unregisters it", async () => {
    const { run, chains, pi, last } = seeded([LINK_A], [chainRow()]);
    await run(`chain remove ${chainId("C")}`);
    expect(chains).toHaveLength(0);
    expect(pi.unregistered).toEqual([`ofm-chain/${chainId("C").slice(6)}`]);
    expect(last()).toContain("removed");
  });

  it("says which name missed, changing nothing", async () => {
    const { run, chains, last } = seeded([LINK_A], [chainRow()]);
    await run("chain remove ghost");
    expect(last()).toContain('no chain named "ghost"');
    expect(chains).toHaveLength(1);
  });

  it("disables a chain without removing it from the file", async () => {
    const { run, chains, pi, last } = seeded([LINK_A], [chainRow()]);
    await run(`chain disable ${chainId("C")}`);
    expect(last()).toContain("disabled");
    expect(chains).toHaveLength(1);
    expect(chains[0].enabled).toBe(false);
    expect(pi.unregistered).toHaveLength(1);
  });

  it("re-registers a chain when it is re-enabled", async () => {
    const { run, chains, pi, last } = seeded([LINK_A], [chainRow({ enabled: false })]);
    await run(`chain enable ${chainId("C")}`);
    expect(last()).toContain("enabled");
    expect(chains[0].enabled).toBe(true);
    expect(pi.registered).toHaveLength(1);
  });

  it("keeps an unknown name for enable as a no-op that says so", async () => {
    const { run, last } = seeded([LINK_A], [chainRow()]);
    await run("chain enable ghost");
    expect(last()).toContain('no chain named "ghost"');
  });
});

describe("ofm chain edit", () => {
  beforeEach(() => { tempDir("ofm-cmd-edit-") });
  afterEach(() => { delete process.env.OFM_DATA_DIR; rmSync(dir, { recursive: true, force: true }) });

  it("needs an interactive session", async () => {
    const { run, messages, chains } = seeded([LINK_A, LINK_B], [chainRow()], false);
    await run(`chain edit ${chainId("C")}`);
    expect(messages).toHaveLength(0);
    expect(chains[0].name).toBe("C");
  });

  it("reports a cancelled edit and changes nothing", async () => {
    // Every prompt answers undefined, which is the user backing out.
    const { run, chains, last } = seeded([LINK_A, LINK_B], [chainRow()]);
    await run(`chain edit ${chainId("C")}`);
    expect(last()).toContain("edit cancelled — nothing changed");
    expect(chains[0].name).toBe("C");
    expect(chains[0].models).toEqual([LINK_A]);
  });

  it("says which chain missed rather than opening an editor", async () => {
    const { run, last } = seeded([LINK_A], [chainRow()]);
    await run("chain edit ghost");
    expect(last()).toContain('no chain named "ghost"');
  });
});

describe("ofm saver", () => {
  beforeEach(() => { tempDir("ofm-cmd-saver-") });
  afterEach(() => { delete process.env.OFM_DATA_DIR; rmSync(dir, { recursive: true, force: true }) });

  it("reports every switch with no verb", async () => {
    const { run, last } = harness([]);
    await run("saver");
    expect(last()).toContain("token saver:");
    expect(last()).toContain("no request measured yet");
  });

  it("switches the saver on", async () => {
    const { run, last } = harness([]);
    await run("saver on");
    expect(last()).toContain("token saver on");
    expect(readFileSync(join(dir, "saver.json"), "utf8")).toContain('"rtk": true');
  });

  it("switches the saver off", async () => {
    const { run, last } = harness([]);
    await run("saver off");
    expect(last()).toContain("every request ships the tool output as it was returned");
  });

  it("sets a caveman level", async () => {
    const { run, last } = harness([]);
    await run("saver caveman full");
    expect(last()).toContain("caveman full");
  });

  it("refuses an unrecognised level rather than coercing it", async () => {
    const { run, last } = harness([]);
    await run("saver caveman nonsense");
    expect(last()).toContain("usage: /ofm saver caveman");
  });

  it("reports that a prompt family is off", async () => {
    const { run, last } = harness([]);
    await run("saver ponytail off");
    expect(last()).toContain("ponytail off — the prompt family is no longer added");
  });

  it("echoes the saver usage on an unknown verb", async () => {
    const { run, last } = harness([]);
    await run("saver bogus");
    expect(last()).toContain("usage: /ofm saver on|off");
  });

  it("says there is nothing measured for stats on a fresh machine", async () => {
    const { run, last } = harness([]);
    await run("saver stats");
    expect(last()).toContain("no request measured yet");
  });

  it("keeps the switch in the store across a read", async () => {
    const { run } = harness([]);
    await run("saver on");
    const second = harness([]);
    await second.run("saver");
    expect(second.last()).toContain("token saver: ON");
  });
});
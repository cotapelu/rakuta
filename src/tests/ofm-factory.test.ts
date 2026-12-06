/**
 * `ofm-provider/index.ts` — the factory wiring and its two event handlers.
 *
 * The module is the wiring only (chains live in ./runtime.js, the command in
 * ./commands.js), and everything around it was already tested — but the two
 * `on(...)` handlers the factory registers (the first-run disclaimer and the
 * system-prompt families) were never driven, leaving the extension's
 * user-visible behaviour at 44% statements. Both handlers are pinned here.
 */

import { describe, expect, it, vi } from "vitest";

const state = {
  chains: [{ id: "chain:c", name: "c", strategy: "fallback", links: ["ofm-kilo/a"] }],
  saver: { mode: "on" as const },
  prompts: [] as Array<{ text: string }>,
  notice: true,
  acked: 0,
};

vi.mock("../extensions/providers/ofm-provider/chain-store.js", () => ({
  readChains: () => state.chains,
}));
vi.mock("../extensions/providers/ofm-provider/saver-store.js", () => ({
  readSaver: () => state.saver,
}));
vi.mock("../extensions/providers/ofm-provider/token-saver/prompts.js", () => ({
  activePrompts: () => state.prompts,
}));
vi.mock("../extensions/providers/ofm-provider/disclaimer.js", () => ({
  noticeText: () => "NOTICE TEXT",
  shouldNotice: () => state.notice,
  writeAck: () => { state.acked += 1; },
}));
vi.mock("../extensions/providers/ofm-provider/kilo.js", () => ({
  kiloModels: async () => [{ id: "a" }],
  kiloProvider: () => ({ __kilo: true }),
  PROVIDER_ID: "ofm-kilo",
  staticKiloModels: () => [{ id: "static-a" }],
}));
vi.mock("../extensions/providers/ofm-provider/opencode.js", () => ({
  opencodeModels: async () => [{ id: "b" }],
  opencodeProvider: () => ({ __opencode: true }),
  PROVIDER_ID: "ofm-opencode",
  staticOpencodeModels: () => [{ id: "static-b" }],
}));
vi.mock("../extensions/providers/ofm-provider/runtime.js", () => ({
  clampLevel: (x: unknown) => x,
  registerChain: vi.fn(),
  registerChains: vi.fn(),
}));
vi.mock("../extensions/providers/ofm-provider/commands.js", () => ({
  createOfmCommand: () => ({ name: "ofm" }),
}));
vi.mock("../extensions/providers/ofm-provider/chains.js", () => ({
  intersectCapabilities: () => [],
  normalizeChains: (rows: unknown[]) => rows,
}));

const ofmModule = await import("../extensions/providers/ofm-provider/index.js");

/** A fake pi capturing registrations and event handlers. */
function fakePi() {
  const handlers: Record<string, (event: any, ctx?: any) => any> = {};
  const registered: Array<[string, unknown]> = [];
  const pi = {
    registerProvider: (id: string, provider: unknown) => registered.push([id, provider]),
    registerCommand: (name: string, command: unknown) => registered.push([name, command]),
    on: (event: string, handler: any) => { handlers[event] = handler; },
  };
  return { pi, handlers, registered };
}

describe("ofm factory — wiring", () => {
  it("registers both lanes, the chains and the /ofm command", async () => {
    const { pi, registered } = fakePi();
    await ofmModule.default(pi);
    const ids = registered.map(([id]) => id);
    expect(ids).toContain("ofm-kilo");
    expect(ids).toContain("ofm-opencode");
    expect(ids).toContain("ofm");
  });

  it("exposes the chain internals the routing tests use", () => {
    expect(Object.keys(ofmModule.internals).sort()).toEqual([
      "clampLevel",
      "intersectCapabilities",
      "normalizeChains",
      "registerChain",
    ]);
  });
});

describe("ofm factory — the first-run disclaimer", () => {
  it("acks and notifies on an interactive first session", async () => {
    const { pi, handlers } = fakePi();
    await ofmModule.default(pi);
    const notify = vi.fn();
    handlers.session_start({}, { hasUI: true, ui: { notify } });
    expect(state.acked).toBe(1);
    expect(notify).toHaveBeenCalledWith("NOTICE TEXT", "warning");
  });

  it("stays silent without a UI or after the notice was seen", async () => {
    for (const ctx of [{ hasUI: false }, { hasUI: true }]) {
      const before = state.acked;
      const notify = vi.fn();
      const { pi, handlers } = fakePi();
      await ofmModule.default(pi);
      state.acked = before;
      state.notice = false;
      handlers.session_start({}, { ...ctx, ui: { notify } });
      expect(notify).not.toHaveBeenCalled();
      state.notice = true;
    }
  });
});

describe("ofm factory — the system-prompt families", () => {
  it("leaves the prompt alone when no family is active", async () => {
    const { pi, handlers } = fakePi();
    await ofmModule.default(pi);
    state.prompts = [];
    expect(handlers.before_agent_start({ systemPrompt: "base" })).toBeUndefined();
  });

  it("appends the active families after the user's own prompt", async () => {
    const { pi, handlers } = fakePi();
    await ofmModule.default(pi);
    state.prompts = [{ text: "one" }, { text: "two" }];
    const out = handlers.before_agent_start({ systemPrompt: "base" });
    expect(out.systemPrompt).toBe("base\n\none\n\ntwo");
  });
});
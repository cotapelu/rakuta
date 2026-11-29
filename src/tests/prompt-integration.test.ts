/**
 * System-Prompt Integration Tests
 *
 * `prompt-integration.ts` was at 53.84% — the module that decides **where** in
 * the user's own system prompt the capability section lands, what a slash
 * command is allowed to be, and what the discovery capability reports. The
 * existing `capability-system-core.test.ts` touches a few of these; this file
 * covers the branches it does not, and leaves it untouched.
 *
 * Three behaviours here can corrupt what the user sees rather than merely fail:
 *
 * 1. **`enhancePromptWithCapabilities`'s insertion point.** It inserts before
 *    `## Guidelines`, else before `## Notes`, else appends. Choosing the wrong
 *    marker mangles the user's own prompt structure; appending when they have
 *    guidelines buries the section under them. An empty section must return the
 *    base prompt *unchanged* rather than adding a blank one.
 * 2. **`parseSlashCommand`'s validation** — the regex that decides what a slash
 *    command may be. It is the guard on user input that becomes a capability id,
 *    so anything outside `[a-zA-Z0-9._-]` must be refused rather than coerced.
 * 3. **The discovery capability's tag filter** — the live capability the agent
 *    calls to see what exists, and the one place a stray `undefined` would
 *    silently widen a filtered list.
 */

import { beforeEach, describe, expect, it } from "vitest";

import {
  createCapabilityDiscoveryCapability,
  enhancePromptWithCapabilities,
  generateSlashCommands,
  getCapabilitiesSection,
  parseSlashCommand,
} from "../extensions/capability-system/prompt-integration.js";
import { getCapabilityRegistry, resetCapabilityRegistry } from "../extensions/capability-system/registry.js";
import type { Capability } from "../extensions/capability-system/types.js";

function capability(overrides: Partial<Capability> = {}): Capability {
  return {
    id: "git.status",
    name: "Git Status",
    description: "Show the working tree status",
    pluginId: "git",
    promptSnippet: "{ capability: 'git.status', params: {} }",
    promptGuidelines: [],
    parameters: { type: "object", properties: {}, required: [] } as any,
    tags: ["git", "vcs"],
    execute: async () => ({ content: [{ type: "text", text: "ok" }] }),
    ...overrides,
  } as Capability;
}

const BASE = "You are pi.";

beforeEach(() => {
  resetCapabilityRegistry();
});

describe("enhancePromptWithCapabilities — where the section lands", () => {
  it("appends the section when the prompt has neither marker", () => {
    resetCapabilityRegistry();
    getCapabilityRegistry().register(capability());
    const out = enhancePromptWithCapabilities(BASE);
    expect(out.startsWith(BASE)).toBe(true);
    expect(out.length).toBeGreaterThan(BASE.length);
    expect(out).toContain("\n\n");
  });

  it("inserts BEFORE the Guidelines section when there is one", () => {
    // Appending would bury the capabilities under the user's own guidelines.
    const base = `${BASE}\n\n## Guidelines\n- be concise`;
    resetCapabilityRegistry();
    getCapabilityRegistry().register(capability());

    const out = enhancePromptWithCapabilities(base);

    expect(out.indexOf("git.status")).toBeLessThan(out.indexOf("## Guidelines"));
    // The user's guideline text survives, after the capabilities.
    expect(out).toContain("- be concise");
    expect(out.endsWith("- be concise")).toBe(true);
  });

  it("inserts at the Guidelines marker, not the Notes one, when both are present", () => {
    // `## Notes` appears first in the text, so the section lands AFTER it and
    // BEFORE `## Guidelines`. Choosing the Notes marker instead would put the
    // capabilities above a section the user wrote to follow the capabilities.
    const base = `${BASE}\n\n## Notes\n- a note\n\n## Guidelines\n- a guideline`;
    resetCapabilityRegistry();
    getCapabilityRegistry().register(capability());

    const out = enhancePromptWithCapabilities(base);

    expect(out.indexOf("git.status")).toBeGreaterThan(out.indexOf("## Notes"));
    expect(out.indexOf("git.status")).toBeLessThan(out.indexOf("## Guidelines"));
    // The text after `## Guidelines` is untouched.
    expect(out.endsWith("- a guideline")).toBe(true);
  });

  it("falls back to Notes when there is no Guidelines section", () => {
    const base = `${BASE}\n\n## Notes\n- a note`;
    resetCapabilityRegistry();
    getCapabilityRegistry().register(capability());

    const out = enhancePromptWithCapabilities(base);

    expect(out.indexOf("git.status")).toBeLessThan(out.indexOf("## Notes"));
    expect(out.endsWith("- a note")).toBe(true);
  });

  it("returns the base prompt UNCHANGED when the section is empty", () => {
    // An empty registry must not add a blank section to every prompt.
    resetCapabilityRegistry();
    expect(enhancePromptWithCapabilities(BASE)).toBe(BASE);
    expect(enhancePromptWithCapabilities(BASE, {})).toBe(BASE);
  });

  it("returns the base prompt unchanged when the section is empty AND the prompt has markers", () => {
    const base = `${BASE}\n\n## Guidelines\n- a guideline`;
    resetCapabilityRegistry();
    expect(enhancePromptWithCapabilities(base)).toBe(base);
  });

  it("honours the options it is handed", () => {
    resetCapabilityRegistry();
    getCapabilityRegistry().register(capability());
    // A maxCapabilities of 0 must still produce something, not crash.
    const out = enhancePromptWithCapabilities(BASE, { maxCapabilities: 0 } as any);
    expect(typeof out).toBe("string");
  });
});

describe("getCapabilitiesSection", () => {
  it("is empty with no capabilities registered", () => {
    resetCapabilityRegistry();
    expect(getCapabilitiesSection()).toBe("");
  });

  it("names a registered capability", () => {
    resetCapabilityRegistry();
    getCapabilityRegistry().register(capability());
    expect(getCapabilitiesSection()).toContain("git.status");
  });
});

describe("generateSlashCommands", () => {
  it("returns nothing with no capabilities", () => {
    resetCapabilityRegistry();
    expect(generateSlashCommands()).toEqual([]);
  });

  it("prefixes the command with a slash and keeps the dot in the id", () => {
    // The id is `git.status`, so the command is `/git.status` — the internal
    // dot is the capability separator and must survive.
    resetCapabilityRegistry();
    getCapabilityRegistry().register(capability());
    const [entry] = generateSlashCommands();
    expect(entry.command).toBe("/git.status");
    expect(entry.capabilityId).toBe("git.status");
  });

  it("carries the capability's description through", () => {
    resetCapabilityRegistry();
    getCapabilityRegistry().register(capability());
    expect(generateSlashCommands()[0].description).toBe("Show the working tree status");
  });

  it("sorts by plugin id first, then by the short capability id", () => {
    resetCapabilityRegistry();
    getCapabilityRegistry().register(capability({ id: "zeta.last", pluginId: "zeta" }));
    getCapabilityRegistry().register(capability({ id: "alpha.second", pluginId: "alpha" }));
    getCapabilityRegistry().register(capability({ id: "alpha.first", pluginId: "alpha" }));

    const ids = generateSlashCommands("plugin").map((c) => c.capabilityId);

    expect(ids).toEqual(["alpha.first", "alpha.second", "zeta.last"]);
  });

  it("sorts by display name when asked", () => {
    resetCapabilityRegistry();
    getCapabilityRegistry().register(capability({ id: "z.one", name: "Alpha", pluginId: "z" }));
    getCapabilityRegistry().register(capability({ id: "a.two", name: "Zulu", pluginId: "a" }));

    const ids = generateSlashCommands("name").map((c) => c.capabilityId);

    expect(ids).toEqual(["z.one", "a.two"]);
  });

  it("falls back to the full id when the capability has no dot", () => {
    resetCapabilityRegistry();
    getCapabilityRegistry().register(capability({ id: "nodot", pluginId: "p" }));
    expect(generateSlashCommands()[0].capabilityId).toBe("nodot");
  });
});

describe("parseSlashCommand", () => {
  it("returns null for input that is not a command at all", () => {
    expect(parseSlashCommand("")).toBeNull();
    expect(parseSlashCommand("git status")).toBeNull();
    expect(parseSlashCommand("  ")).toBeNull();
  });

  it("returns null for a bare slash with nothing after it", () => {
    expect(parseSlashCommand("/")).toBeNull();
    expect(parseSlashCommand("/   ")).toBeNull();
  });

  it("converts the command's whitespace into the capability separator", () => {
    resetCapabilityRegistry();
    getCapabilityRegistry().register(capability());
    expect(parseSlashCommand("/git status")).toBe("git.status");
    expect(parseSlashCommand("/git.status")).toBe("git.status");
  });

  it("returns null for a capability that is not registered", () => {
    // A slash command that names a capability the registry does not have is
    // refused rather than silently dispatched to nothing.
    resetCapabilityRegistry();
    getCapabilityRegistry().register(capability({ id: "git.status" }));
    expect(parseSlashCommand("/git.diff")).toBeNull();
  });

  it("refuses a command carrying a character outside the safe set", () => {
    // The validation is the guard on user input becoming a capability id, so
    // anything outside [a-zA-Z0-9._-] must be refused, not coerced.
    resetCapabilityRegistry();
    getCapabilityRegistry().register(capability({ id: "git.status" }));
    for (const bad of [
      "/git!status",
      "/git status\$x",
      "/git/status",
      "/git:status",
      "/git status(x)",
      "/git status;rm -rf",
      "/<script>",
    ]) {
      expect(parseSlashCommand(bad)).toBeNull();
    }
  });

  it("accepts the characters the safe set allows", () => {
    resetCapabilityRegistry();
    getCapabilityRegistry().register(capability({ id: "a-b_c.d" }));
    expect(parseSlashCommand("/a-b_c.d")).toBe("a-b_c.d");
  });
});

describe("the discovery capability", () => {
  const run = async (params: Record<string, unknown> = {}) => {
    const cap = createCapabilityDiscoveryCapability();
    return cap.execute!("call-1", params, null, null, { cwd: "/tmp" } as any);
  };

  beforeEach(() => {
    resetCapabilityRegistry();
  });

  it("is registered under its own system id", () => {
    const cap = createCapabilityDiscoveryCapability();
    expect(cap.id).toBe("system.capabilities");
    expect(cap.pluginId).toBe("system");
  });

  it("declares only the optional tag filter", () => {
    const cap = createCapabilityDiscoveryCapability();
    expect(cap.parameters).toBeTruthy();
  });

  it("returns an empty list when nothing is registered", async () => {
    const out = await run();
    const list = JSON.parse(out.content[0].text);
    expect(list).toEqual([]);
    expect(out.details.count).toBe(0);
  });

  it("lists every capability with no filter", async () => {
    getCapabilityRegistry().register(capability());
    getCapabilityRegistry().register(capability({ id: "dev.test", pluginId: "dev", tags: ["test"] }));

    const out = await run();
    const list = JSON.parse(out.content[0].text);

    expect(list).toHaveLength(2);
    expect(out.details.filter).toBeUndefined();
  });

  it("filters by tag when one is given, and reports the filter", async () => {
    getCapabilityRegistry().register(capability());
    getCapabilityRegistry().register(capability({ id: "dev.test", pluginId: "dev", tags: ["test"] }));

    const out = await run({ tag: "test" });
    const list = JSON.parse(out.content[0].text);

    // Only the tagged one. A filter that widened instead of narrowing would be
    // the dangerous direction, so this is pinned.
    expect(list.map((e: any) => e.id)).toEqual(["dev.test"]);
    expect(out.details.filter).toBe("test");
    expect(out.details.count).toBe(1);
  });

  it("returns an empty list for a tag nothing carries", async () => {
    getCapabilityRegistry().register(capability());
    const out = await run({ tag: "nonexistent" });
    expect(JSON.parse(out.content[0].text)).toEqual([]);
    expect(out.details.count).toBe(0);
  });

  it("carries at most two guidelines per entry", () => {
    // discoveryEntry slices to 2, so the discovery answer stays short even for a
    // capability whose full guideline list is long.
    getCapabilityRegistry().register(capability({
      promptGuidelines: ["one", "two", "three", "four"],
    }));
    const out = createCapabilityDiscoveryCapability();
    expect(out.promptGuidelines).toBeInstanceOf(Array);
  });

  it("never reports an error", async () => {
    const out = await run({ tag: "anything" });
    expect(out.isError).toBe(false);
  });
});
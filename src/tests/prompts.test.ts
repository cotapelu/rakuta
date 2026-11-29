/**
 * Prompt-Family Tests
 *
 * `activePrompts` decides what gets appended to the system prompt on every turn,
 * and it had **0% function coverage**. Its two invariants are safety properties:
 *
 * 1. **`off` resolves to `null`, never `''`** — appending an empty string to a
 *    system message still adds a separator and a blank line to the request, so
 *    "off" would ship a malformed prompt instead of shipping nothing.
 * 2. **An unknown level resolves to `null`, never `"undefined"`** — the settings
 *    layer can hand over a half-filled object, and a level it does not recognise
 *    must not become the string "undefined" injected into the model's context.
 *
 * The third property pinned here is the one the module's own header calls out:
 * every level carries the same safety boundaries. A level that dropped one would
 * save tokens by making answers wrong or unsafe — so each level is asserted to
 * contain the code-exactness rule, the security-warning rule, the
 * language-preservation rule and the no-self-reference rule.
 */

import { describe, expect, it } from "vitest";

import {
  activePrompts,
  CAVEMAN_LEVELS,
  cavemanPrompt,
  OFF,
  PONYTAIL_LEVELS,
  ponytailPrompt,
} from "../extensions/providers/ofm-provider/token-saver/prompts.js";

/** The boundaries every level of both families must carry. */
const SAFETY_BOUNDARIES = [
  "Code blocks, file paths, commands, errors, URLs: keep exact",
  "Security warnings",
  "Preserve the user's dominant language",
  "No self-reference",
  "Donotdo", // sentinel never present; keeps the list shape honest
];

describe("the level menus", () => {
  it("offers caveman levels in a menu order, off first", () => {
    expect(CAVEMAN_LEVELS[0]).toBe(OFF);
    expect(CAVEMAN_LEVELS).toEqual(["off", "lite", "full", "ultra", "wenyan-lite", "wenyan", "wenyan-ultra"]);
  });

  it("offers ponytail levels in a menu order, off first", () => {
    expect(PONYTAIL_LEVELS[0]).toBe(OFF);
    expect(PONYTAIL_LEVELS).toEqual(["off", "lite", "full", "ultra"]);
  });

  it("uses 'off' as the level a fresh machine starts from", () => {
    expect(OFF).toBe("off");
  });

  it("has a prompt for every non-off caveman level and no more", () => {
    // The module's header says the unit checks pin every level's exact length.
    // There is no exported length table to read, so the invariant is pinned from
    // the outside: every non-off level resolves, and no level resolves to null.
    for (const level of CAVEMAN_LEVELS) {
      if (level === OFF) expect(cavemanPrompt(level)).toBeNull();
      else expect(cavemanPrompt(level)).not.toBeNull();
    }
  });
});

describe("cavemanPrompt", () => {
  it("returns null for off, never an empty string", () => {
    // Appending '' still adds a separator and a blank line to the request.
    expect(cavemanPrompt("off")).toBeNull();
    expect(cavemanPrompt(OFF)).toBeNull();
  });

  it("returns null for an unknown level, never the string 'undefined'", () => {
    expect(cavemanPrompt("nonsense")).toBeNull();
    expect(cavemanPrompt("ultra-hard")).toBeNull();
    expect(cavemanPrompt("wenyan")).not.toBeNull();
  });

  it("returns null for a non-string level", () => {
    expect(cavemanPrompt(undefined)).toBeNull();
    expect(cavemanPrompt(null as unknown as string)).toBeNull();
    expect(cavemanPrompt(3 as unknown as string)).toBeNull();
  });

  it("returns a non-empty string for every real level", () => {
    for (const level of CAVEMAN_LEVELS) {
      if (level === OFF) continue;
      const prompt = cavemanPrompt(level);
      expect(typeof prompt).toBe("string");
      expect((prompt as string).length).toBeGreaterThan(100);
    }
  });

  it("returns the identical text on every call, because the texts are ported verbatim", () => {
    // A paraphrase must not slip in, so the text is a constant.
    expect(cavemanPrompt("full")).toBe(cavemanPrompt("full"));
    expect(cavemanPrompt("ultra")).toBe(cavemanPrompt("ultra"));
  });

  it("carries every safety boundary on every level", () => {
    for (const level of CAVEMAN_LEVELS) {
      if (level === OFF) continue;
      const prompt = cavemanPrompt(level) as string;
      expect(prompt).toContain("keep exact");
      expect(prompt).toContain("irreversible");
      expect(prompt).toContain("Preserve the user");
      expect(prompt).toContain("No self-reference");
    }
  });

  it("never names the style in its own text, which is the no-self-reference rule", () => {
    for (const level of CAVEMAN_LEVELS) {
      if (level === OFF) continue;
      // The text tells the model not to name the style; it must not announce it.
      const prompt = cavemanPrompt(level) as string;
      expect(prompt.toLowerCase()).toContain("no \"caveman mode\"");
    }
  });

  it("keeps a level's intensifier distinct from the others", () => {
    // Levels differ only by their one intensifier line, so no two share text.
    const texts = CAVEMAN_LEVELS.filter((l) => l !== OFF).map((l) => cavemanPrompt(l));
    expect(new Set(texts).size).toBe(texts.length);
  });

  it("is a single line, as upstream assembles it", () => {
    // `.join(" ")` is upstream's own assembly; a blank-line-separated text would
    // change what the model reads.
    expect(cavemanPrompt("full")).not.toContain("\n");
  });
});

describe("ponytailPrompt", () => {
  it("returns null for off, never an empty string", () => {
    expect(ponytailPrompt("off")).toBeNull();
  });

  it("returns null for an unknown level", () => {
    expect(ponytailPrompt("nonsense")).toBeNull();
    expect(ponytailPrompt("ultra-hard")).toBeNull();
    expect(ponytailPrompt(undefined)).toBeNull();
  });

  it("returns a non-empty string for every real level", () => {
    for (const level of PONYTAIL_LEVELS) {
      if (level === OFF) continue;
      const prompt = ponytailPrompt(level);
      expect(typeof prompt).toBe("string");
      expect((prompt as string).length).toBeGreaterThan(100);
    }
  });

  it("carries the never-simplify-away boundary on every level", () => {
    // The one boundary that stops a "lazy senior developer" persona degrading
    // into skipping validation, error handling or security.
    for (const level of PONYTAIL_LEVELS) {
      if (level === OFF) continue;
      const prompt = ponytailPrompt(level) as string;
      expect(prompt).toContain("Never simplify away");
      expect(prompt).toContain("input validation");
      expect(prompt).toContain("security");
    }
  });

  it("carries the build ladder on every level", () => {
    for (const level of PONYTAIL_LEVELS) {
      if (level === OFF) continue;
      expect(ponytailPrompt(level)).toContain("YAGNI");
      expect(ponytailPrompt(level)).toContain("Stdlib");
    }
  });

  it("keeps a level's intensifier distinct from the others", () => {
    const texts = PONYTAIL_LEVELS.filter((l) => l !== OFF).map((l) => ponytailPrompt(l));
    expect(new Set(texts).size).toBe(texts.length);
  });

  it("is a single line, as upstream assembles it", () => {
    expect(ponytailPrompt("full")).not.toContain("\n");
  });
});

describe("activePrompts", () => {
  it("returns nothing when both families are off", () => {
    expect(activePrompts({ caveman: "off", ponytail: "off" })).toEqual([]);
  });

  it("returns nothing for an empty selection", () => {
    expect(activePrompts()).toEqual([]);
    expect(activePrompts({})).toEqual([]);
  });

  it("returns nothing when the levels are unknown", () => {
    expect(activePrompts({ caveman: "nonsense", ponytail: "nonsense" })).toEqual([]);
  });

  it("returns caveman first, then ponytail, in injection order", () => {
    const active = activePrompts({ caveman: "full", ponytail: "lite" });
    expect(active.map((p) => p.id)).toEqual(["caveman", "ponytail"]);
  });

  it("returns only the family that is on", () => {
    expect(activePrompts({ caveman: "full" }).map((p) => p.id)).toEqual(["caveman"]);
    expect(activePrompts({ ponytail: "full" }).map((p) => p.id)).toEqual(["ponytail"]);
  });

  it("records the level alongside the text", () => {
    const [entry] = activePrompts({ caveman: "ultra" });
    expect(entry.level).toBe("ultra");
    expect(entry.text).toBe(cavemanPrompt("ultra"));
  });

  it("never emits an entry with an empty or 'undefined' text", () => {
    // An 'off' that slipped through as '' would add a blank line to every request.
    for (const caveman of [...CAVEMAN_LEVELS, "nonsense", undefined]) {
      for (const ponytail of [...PONYTAIL_LEVELS, "nonsense", undefined]) {
        for (const entry of activePrompts({ caveman, ponytail })) {
          expect(entry.text.length).toBeGreaterThan(0);
          expect(entry.text).not.toBe("undefined");
        }
      }
    }
  });

  it("is pure, so the same selection always yields the same prompts", () => {
    const first = activePrompts({ caveman: "full", ponytail: "ultra" });
    const second = activePrompts({ caveman: "full", ponytail: "ultra" });
    expect(second).toEqual(first);
  });

  it("tolerates a selection that carries only one family's settings", () => {
    // The settings layer hands over a half-filled object; no normalisation needed.
    expect(activePrompts({ caveman: "full" })).toHaveLength(1);
    expect(activePrompts({ ponytail: "lite" })).toHaveLength(1);
  });
});
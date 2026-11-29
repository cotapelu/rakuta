/**
 * Command-Args Tests
 *
 * `command-args.ts` was at 50% — the parser *every* slash command handler
 * depends on. Its failure mode is uniform and silent: a handler that mis-parses
 * reads `undefined` where the user typed something, and either throws a
 * confusing error or acts on the wrong argument.
 *
 * Three behaviours are pinned, and the third is the one that matters most:
 *
 * 1. **`parseArgs` splits on any whitespace and trims.** A user who pastes a
 *    command with leading spaces, tabs, or a double space gets the same
 *    answer as one who typed it cleanly.
 * 2. **`requireArgs` counts arguments *after* the action**, and its message
 *    includes the action — so the usage line a user sees names the command
 *    they actually ran.
 * 3. **`getArg` takes the usage string verbatim as the error message**, so a
 *    caller's own usage text is what the user sees. Pinned because the
 *    default message otherwise names `<args...>`, which helps nobody.
 */

import { describe, expect, it } from "vitest";

import { getArg, parseArgs, requireArgs } from "../extensions/utils/command-args.js";
import type { ParsedArgs } from "../extensions/utils/command-args.js";

describe("parseArgs", () => {
  it("splits an action from its arguments", () => {
    expect(parseArgs("add foo bar")).toEqual({ action: "add", args: ["foo", "bar"] });
  });

  it("returns an empty action for blank input", () => {
    expect(parseArgs("")).toEqual({ action: "", args: [] });
    expect(parseArgs("   ")).toEqual({ action: "", args: [] });
    expect(parseArgs("\t\n")).toEqual({ action: "", args: [] });
  });

  it("trims leading and trailing whitespace", () => {
    expect(parseArgs("   add foo   ")).toEqual({ action: "add", args: ["foo"] });
  });

  it("collapses a run of whitespace into one separator", () => {
    // Tabs and multiple spaces are one separator, so pasted input parses the
    // same as typed input.
    expect(parseArgs("add\t\tfoo   bar")).toEqual({ action: "add", args: ["foo", "bar"] });
    expect(parseArgs("add\nfoo\nbar")).toEqual({ action: "add", args: ["foo", "bar"] });
  });

  it("returns no arguments for a bare action", () => {
    expect(parseArgs("list")).toEqual({ action: "list", args: [] });
  });

  it("joins nothing and keeps every argument", () => {
    const parsed = parseArgs("cmd a b c d e");
    expect(parsed.action).toBe("cmd");
    expect(parsed.args).toEqual(["a", "b", "c", "d", "e"]);
  });
});

describe("requireArgs", () => {
  it("passes when enough arguments are present", () => {
    expect(() => requireArgs(parseArgs("cmd a b"), 2)).not.toThrow();
  });

  it("passes when more than enough are present", () => {
    expect(() => requireArgs(parseArgs("cmd a b c"), 1)).not.toThrow();
  });

  it("throws when too few are present", () => {
    expect(() => requireArgs(parseArgs("cmd a"), 2)).toThrow();
  });

  it("passes a bare action when zero arguments are required", () => {
    expect(() => requireArgs(parseArgs("cmd"), 0)).not.toThrow();
  });

  it("throws when zero arguments are present and one is required", () => {
    expect(() => requireArgs(parseArgs("cmd"), 1)).toThrow();
  });

  it("names the action in its default usage message", () => {
    // `parseArgs` keeps only the first word as the action, so the usage line
    // names that word, not the whole command the user typed.
    expect(() => requireArgs(parseArgs("chain add"), 2)).toThrow(/Usage: chain/);
  });

  it("states the count needed in its default usage message", () => {
    expect(() => requireArgs(parseArgs("cmd a"), 3)).toThrow(/at least 3/);
  });

  it("uses the caller's usage string verbatim when given one", () => {
    // The caller knows its own command better than any default.
    const usage = "Usage: /ofm chain set <id|name> links <a> | <b>";
    // `parseArgs` keeps only the first word as the action, so "ofm chain set"
    // is action=ofm, args=[chain, set] = 2 arguments; requiring 3 throws.
    expect(() => requireArgs(parseArgs("ofm chain set"), 3, usage)).toThrow(usage);
  });

  it("counts arguments AFTER the action, never the action itself", () => {
    // The action is not counted, so a command with one argument and a
    // requirement of one passes.
    expect(() => requireArgs(parseArgs("cmd one-arg"), 1)).not.toThrow();
  });
});

describe("getArg", () => {
  const parsed = parseArgs("cmd alpha beta gamma");

  it("returns an argument by index", () => {
    expect(getArg(parsed, 0)).toBe("alpha");
    expect(getArg(parsed, 1)).toBe("beta");
    expect(getArg(parsed, 2)).toBe("gamma");
  });

  it("returns undefined past the end when no default is given", () => {
    expect(getArg(parsed, 3)).toBeUndefined();
    expect(getArg(parsed, 99)).toBeUndefined();
  });

  it("returns the default past the end when one is given", () => {
    expect(getArg(parsed, 3, "fallback")).toBe("fallback");
    expect(getArg(parsed, 99, "fallback")).toBe("fallback");
  });

  it("returns undefined for a negative index, not the default", () => {
    // `index < parsed.args.length` is true for -1, so the branch is taken and
    // `args[-1]` is undefined. The default is NOT applied. Pinned because it is
    // surprising: a negative index yields undefined while an out-of-range
    // positive one yields the default.
    expect(getArg(parsed, -1, "def")).toBeUndefined();
    expect(getArg(parsed, -1)).toBeUndefined();
  });

  it("returns the default when there are no arguments", () => {
    const bare = parseArgs("cmd");
    expect(getArg(bare, 0, "def")).toBe("def");
    expect(getArg(bare, 0)).toBeUndefined();
  });

  it("returns an argument over the default when it exists", () => {
    expect(getArg(parsed, 0, "def")).toBe("alpha");
  });

  it("distinguishes an empty-string argument from a missing one", () => {
    // `''` is a real argument (index 0 exists), so it wins over the default.
    const withEmpty = parseArgs("cmd '' arg");
    expect(withEmpty.args[0]).toBe("''");
    expect(getArg(withEmpty, 0, "def")).toBe("''");
  });
});

describe("the round-trip a command handler performs", () => {
  it("parses, then requires the arguments it needs", () => {
    const parsed = parseArgs("  chain   add  My Chain | a/b  ");
    expect(parsed.action).toBe("chain");
    expect(parsed.args[0]).toBe("add");
    requireArgs(parsed, 3);
    expect(getArg(parsed, 1)).toBe("My");
    expect(getArg(parsed, 9, "none")).toBe("none");
  });

  it("rejects a command missing its arguments with a usable message", () => {
    const parsed = parseArgs("chain");
    expect(() => requireArgs(parsed, 2, "Usage: /ofm chain add <name> | <link>")).toThrow(
      "Usage: /ofm chain add <name> | <link>"
    );
  });

  it("is pure, so the same input yields the same shape", () => {
    expect(parseArgs("a b c")).toEqual(parseArgs("a b c"));
  });
});

describe("the ParsedArgs contract", () => {
  it("has exactly an action and an args array", () => {
    const parsed: ParsedArgs = parseArgs("cmd a");
    expect(Object.keys(parsed).sort()).toEqual(["action", "args"]);
    expect(Array.isArray(parsed.args)).toBe(true);
  });
});
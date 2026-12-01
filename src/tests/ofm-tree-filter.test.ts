/**
 * `token-saver/filters/tree.ts` — the `tree` compactor's arms.
 *
 * The filter suite covers the filter's happy path; this pins the ones it
 * leaves open: the summary-line drop, leading/trailing blank trimming, and
 * the JS-only line cap (the ported Rust original has no cap).
 */

import { describe, expect, it } from "vitest";
import { tree } from "../extensions/providers/ofm-provider/token-saver/filters/tree.js";
import { TREE_MAX_LINES } from "../extensions/providers/ofm-provider/token-saver/constants.js";

const nested = ["src", "  lib", "    a.rs"].join("\n");

describe("tree filter", () => {
  it("keeps the glyphs and indentation", () => {
    expect(tree(nested)).toBe(nested);
    expect((tree as { filterName?: string }).filterName).toBe("tree");
  });

  it("drops the directories/files summary line", () => {
    const out = tree(`${nested}\n3 directories, 4 files`);
    expect(out).toBe(nested);
  });

  it("trims leading and trailing blank lines, keeping interior ones", () => {
    const out = tree(`\n\n${nested}\n\nmid\n\n\n`);
    expect(out).toBe(`${nested}\n\nmid`);
  });

  it("caps an over-long tree with a marker naming the cut", () => {
    const rows = Array.from({ length: TREE_MAX_LINES + 5 }, (_, i) => `line-${i}`);
    const out = tree(rows.join("\n"));
    const lines = out.split("\n");
    expect(lines).toHaveLength(TREE_MAX_LINES + 1);
    expect(lines[lines.length - 1]).toBe("... +5 more lines");
  });
});
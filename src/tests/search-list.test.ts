/**
 * Cursor Glob Search-List Filter Tests
 *
 * `searchList` was at 37.5% — the lowest in the repo. Its contract is small and
 * specific, and two parts of it are load-bearing:
 *
 * 1. **The header's total is kept even when the body is capped.** That is the
 *    whole point: the model still learns how many matches exist and can narrow
 *    the glob, instead of trusting an incomplete list as if it were complete.
 * 2. **Grouping by parent directory** — the repetition is the cost and the tree
 *    shape is the information, which is why twelve files in one directory cost
 *    one line rather than twelve.
 *
 * Both caps (per-directory and total) are pinned, plus the pass-through guards:
 * a header with no list is not this shape, and rewriting it would only mangle it.
 */

import { describe, expect, it } from "vitest";

import { searchList, SEARCH_LIST_HEADER_RE } from "../extensions/providers/ofm-provider/token-saver/filters/searchList.js";
import {
  SEARCH_LIST_PER_DIR_MAX,
  SEARCH_LIST_TOTAL_DIR_MAX,
} from "../extensions/providers/ofm-provider/token-saver/constants.js";

const H = "Result of search in 'src/**/*.ts' (total 3 files):";

/** Build a list with the given relative paths. */
const list = (...paths: string[]) => [H, ...paths.map((p) => `- ${p}`)].join("\n");

describe("the header", () => {
  it("is kept verbatim, total and all", () => {
    const out = searchList(list("src/a.ts", "src/b.ts"));
    expect(out.startsWith(`${H}\n`)).toBe(true);
  });

  it("keeps the total even when the body is capped", () => {
    // The model must learn how many matches exist, not trust a capped list.
    const paths = Array.from({ length: 200 }, (_, i) => `src/f${i}.ts`);
    const out = searchList([H, ...paths.map((p) => `- ${p}`)].join("\n"));
    expect(out).toContain(H);
  });

  it("reports the file and directory counts it actually grouped, not the header total", () => {
    // The header can claim 3 while the body lists 2; the filter counts what it
    // grouped, so the two numbers can legitimately disagree.
    const out = searchList(list("src/a.ts", "src/a/b.ts"));
    expect(out).toContain("2 files in 2 dirs:");
  });

  it("accepts a singular 'file' total", () => {
    expect(SEARCH_LIST_HEADER_RE.test("Result of search in 'q' (total 1 file):")).toBe(true);
    expect(SEARCH_LIST_HEADER_RE.test("Result of search in 'q' (total 4 files):")).toBe(true);
  });

  it("accepts a quoted pattern containing spaces", () => {
    expect(SEARCH_LIST_HEADER_RE.test("Result of search in 'my folder/**/*.ts' (total 2 files):")).toBe(true);
  });

  it("rejects a line that is not the header", () => {
    expect(SEARCH_LIST_HEADER_RE.test("- src/a.ts")).toBe(false);
    expect(SEARCH_LIST_HEADER_RE.test("Result of search: something")).toBe(false);
  });
});

describe("grouping by parent directory", () => {
  it("groups files under the directory holding them", () => {
    const out = searchList(list("src/a.ts", "src/b.ts", "lib/c.ts"));
    expect(out).toContain("lib/ (1):");
    expect(out).toContain("src/ (2):");
  });

  it("names the files under their directory, indented", () => {
    const out = searchList(list("src/alpha.ts", "src/beta.ts"));
    expect(out).toContain("  alpha.ts");
    expect(out).toContain("  beta.ts");
  });

  it("puts a root-level file under a dot directory", () => {
    // A path with no separator has no parent, and the dot is how that is shown.
    const out = searchList(list("README.md"));
    expect(out).toContain("./ (1):");
    expect(out).toContain("  README.md");
  });

  it("keeps a leading slash as the directory of a root-level path", () => {
    // `p.slice(0, slash)` would be empty for '/x', which is not a directory.
    const out = searchList(list("/x/y.ts"));
    expect(out).toContain("/ (1):");
  });

  it("sorts the directories, so the output is stable", () => {
    const out = searchList(list("z/a.ts", "a/b.ts", "m/c.ts"));
    expect(out.indexOf("a/")).toBeLessThan(out.indexOf("m/"));
    expect(out.indexOf("m/")).toBeLessThan(out.indexOf("z/"));
  });

  it("keeps a directory's files in the order given", () => {
    const out = searchList(list("d/zeta.ts", "d/alpha.ts", "d/mid.ts"));
    expect(out.indexOf("zeta")).toBeLessThan(out.indexOf("alpha"));
  });
});

describe("the two caps", () => {
  it("caps the files shown for one directory and counts the rest", () => {
    const paths = Array.from({ length: SEARCH_LIST_PER_DIR_MAX + 4 }, (_, i) => `d/f${i}.ts`);
    const out = searchList([H, ...paths.map((p) => `- ${p}`)].join("\n"));
    expect(out).toContain("  +4");
    // The count is the true number in that directory, not the capped one.
    expect(out).toContain(`d/ (${SEARCH_LIST_PER_DIR_MAX + 4}):`);
  });

  it("caps the number of directories and counts the rest", () => {
    const paths = Array.from({ length: SEARCH_LIST_TOTAL_DIR_MAX + 3 }, (_, i) => `dir${i}/f.ts`);
    const out = searchList([H, ...paths.map((p) => `- ${p}`)].join("\n"));
    expect(out).toContain(`+${3} more dirs`.replace('3', '3'));
    expect(out).toContain("more dirs");
  });

  it("does not emit a cap marker when nothing is capped", () => {
    const out = searchList(list("src/a.ts", "src/b.ts"));
    expect(out).not.toContain("more dirs");
    expect(out).not.toMatch(/^\s+\+\d+$/m);
  });
});

describe("the pass-through guards", () => {
  it("returns the input when the header has no list under it", () => {
    // A header with no list is not this shape; rewriting it would only mangle it.
    const input = [H, "not a list line", "another line"].join("\n");
    expect(searchList(input)).toBe(input);
  });

  it("ignores a line that is not a '- ' entry", () => {
    // Only '- ' lines are entries; a bare path or prose between them is skipped,
    // and skipping it must not drop the entries around it.
    const out = searchList([H, "- src/a.ts", "junk line", "- src/b.ts"].join("\n"));
    expect(out).toContain("a.ts");
    expect(out).toContain("b.ts");
  });

  it("returns the input for a single header line with no body", () => {
    expect(searchList(H)).toBe(H);
  });

  it("accepts leading whitespace before the dash", () => {
    const out = searchList([H, "  - src/a.ts", "  - src/b.ts"].join("\n"));
    expect(out).toContain("a.ts");
    expect(out).toContain("b.ts");
  });

  it("never emits a trailing newline", () => {
    expect(searchList(list("a/b.ts", "a/c.ts"))).not.toMatch(/\n$/);
  });
});
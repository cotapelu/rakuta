/**
 * `codebase.safe_edit` Pure-Operation Tests
 *
 * `safe_edit` is the capability that writes to a user's working tree, so its
 * pure core — `applyEditInMemory` and `validateEditOp` — is what decides whether
 * a bad range throws *before* a file is touched, or corrupts it after. Those two
 * had no tests, and neither did the diff the user reads back.
 *
 * Every assertion here pins real behaviour: the line arithmetic (0-indexed,
 * end-exclusive), the ordering of replace/insert/delete splice calls, which
 * ranges are refused and why, and the exact diff prefix (`  ` context, `-`/`+`
 * changes) a caller pipes back to the model.
 */

import { describe, expect, it } from "vitest";

import {
  applyEditInMemory,
  computeDiff,
  groupOperationsByFile,
  validateEditOp,
} from "../extensions/capability-system/plugins/codebase/capabilities/safe-edit-operations.js";
import type { EditOperation } from "../extensions/capability-system/plugins/codebase/capabilities/safe-edit-operations.js";

const op = (over: Partial<EditOperation>): EditOperation => ({
  file: "src/a.ts",
  editType: "replace",
  range: { start: 0, end: 1 },
  newCode: "",
  ...over,
});

const THREE_LINES = "one\ntwo\nthree";

describe("validateEditOp", () => {
  it("accepts a range inside the file", () => {
    expect(() => validateEditOp(op({ range: { start: 0, end: 2 } }), 3)).not.toThrow();
  });

  it("accepts an empty range at the end of file", () => {
    expect(() => validateEditOp(op({ range: { start: 3, end: 3 } }), 3)).not.toThrow();
  });

  it("refuses a negative start", () => {
    expect(() => validateEditOp(op({ range: { start: -1, end: 1 } }), 3)).toThrow(/Invalid range/);
  });

  it("refuses an end before the start", () => {
    expect(() => validateEditOp(op({ range: { start: 2, end: 1 } }), 3)).toThrow(/Invalid range/);
  });

  it("refuses an end past the last line", () => {
    // 3 lines means end may be 3, never 4.
    expect(() => validateEditOp(op({ range: { start: 0, end: 4 } }), 3)).toThrow(/for file with 3 lines/);
  });

  it("requires newCode for replace", () => {
    expect(() => validateEditOp(op({ newCode: undefined }), 3)).toThrow(/newCode is required for editType 'replace'/);
  });

  it("requires newCode for insert", () => {
    expect(() => validateEditOp(op({ editType: "insert", newCode: undefined }), 3)).toThrow(/newCode is required/);
  });

  it("does not require newCode for delete", () => {
    expect(() => validateEditOp(op({ editType: "delete", newCode: undefined, range: { start: 0, end: 1 } }), 3)).not.toThrow();
  });
});

describe("applyEditInMemory — replace", () => {
  it("replaces the range and keeps every other line", () => {
    const out = applyEditInMemory(op({ range: { start: 0, end: 2 }, newCode: "first" }), THREE_LINES);
    expect(out).toBe("first\nthree");
  });

  it("splices a multi-line replacement over a single line", () => {
    const out = applyEditInMemory(op({ range: { start: 1, end: 2 }, newCode: "two-a\ntwo-b" }), THREE_LINES);
    expect(out).toBe("one\ntwo-a\ntwo-b\nthree");
  });

  it("replaces an empty range as an insertion at that point", () => {
    const out = applyEditInMemory(op({ range: { start: 1, end: 1 }, newCode: "inserted" }), THREE_LINES);
    expect(out).toBe("one\ninserted\ntwo\nthree");
  });

  it("can delete everything by replacing the whole range", () => {
    const out = applyEditInMemory(op({ range: { start: 0, end: 3 }, newCode: "" }), THREE_LINES);
    expect(out).toBe("");
  });
});

describe("applyEditInMemory — insert", () => {
  it("inserts before the index without removing anything", () => {
    const out = applyEditInMemory(op({ editType: "insert", range: { start: 1, end: 1 }, newCode: "1.5" }), THREE_LINES);
    expect(out).toBe("one\n1.5\ntwo\nthree");
  });

  it("inserts at the front", () => {
    const out = applyEditInMemory(op({ editType: "insert", range: { start: 0, end: 0 }, newCode: "zero" }), THREE_LINES);
    expect(out).toBe("zero\none\ntwo\nthree");
  });

  it("inserts at the end", () => {
    const out = applyEditInMemory(op({ editType: "insert", range: { start: 3, end: 3 }, newCode: "four" }), THREE_LINES);
    expect(out).toBe("one\ntwo\nthree\nfour");
  });

  it("inserts a multi-line block", () => {
    const out = applyEditInMemory(op({ editType: "insert", range: { start: 2, end: 2 }, newCode: "a\nb" }), THREE_LINES);
    expect(out).toBe("one\ntwo\na\nb\nthree");
  });
});

describe("applyEditInMemory — delete", () => {
  it("removes the range", () => {
    const out = applyEditInMemory(op({ editType: "delete", range: { start: 1, end: 2 } }), THREE_LINES);
    expect(out).toBe("one\nthree");
  });

  it("removes several lines", () => {
    const out = applyEditInMemory(op({ editType: "delete", range: { start: 0, end: 2 } }), THREE_LINES);
    expect(out).toBe("three");
  });

  it("an empty delete range is a no-op", () => {
    const out = applyEditInMemory(op({ editType: "delete", range: { start: 1, end: 1 } }), THREE_LINES);
    expect(out).toBe(THREE_LINES);
  });
});

describe("applyEditInMemory — guards", () => {
  it("refuses a range past the end of the file", () => {
    expect(() => applyEditInMemory(op({ range: { start: 0, end: 99 } }), THREE_LINES)).toThrow(/Invalid range/);
  });

  it("refuses a negative start", () => {
    expect(() => applyEditInMemory(op({ range: { start: -1, end: 1 } }), THREE_LINES)).toThrow(/Invalid range/);
  });

  it("refuses replace with no newCode", () => {
    expect(() => applyEditInMemory(op({ newCode: undefined }), THREE_LINES)).toThrow(/newCode is required/);
  });

  it("refuses an unknown editType", () => {
    expect(() => applyEditInMemory(op({ editType: "rewrite" as EditOperation["editType"] }), THREE_LINES)).toThrow(/Unknown editType/);
  });

  it("does not mutate the input content", () => {
    const original = THREE_LINES;
    applyEditInMemory(op({ range: { start: 0, end: 1 }, newCode: "changed" }), original);
    expect(original).toBe(THREE_LINES);
  });

  it("handles an empty file", () => {
    // An empty string is one empty line, not zero lines, so inserting into it
    // yields two lines — the original blank one and the new one. The range
    // {0,0} is valid because end may equal lineCount.
    expect(applyEditInMemory(op({ editType: "insert", range: { start: 0, end: 0 }, newCode: "a" }), "")).toBe("a\n");
  });

  it("treats a trailing newline as an extra empty line", () => {
    // "a\nb\n" is three lines: a, b, and an empty last one.
    const out = applyEditInMemory(op({ editType: "insert", range: { start: 2, end: 2 }, newCode: "c" }), "a\nb\n");
    expect(out).toBe("a\nb\nc\n");
  });
});

describe("computeDiff", () => {
  /** The body, with the `---`/`+++` header removed so its markers cannot match. */
  const bodyOf = (diff: string) => diff.slice(diff.indexOf("\n", diff.indexOf("+++ b/")) + 1);

  it("emits a git-style header for the file", () => {
    const diff = computeDiff("a\nb", "a\nb", "src/x.ts");
    expect(diff.startsWith("diff --git a/src/x.ts b/src/x.ts\n--- a/src/x.ts\n+++ b/src/x.ts\n")).toBe(true);
  });

  it("marks an unchanged line as context with two leading spaces", () => {
    const diff = computeDiff("keep\nold", "keep\nnew", "f.ts");
    expect(diff).toContain("\n  keep\n");
  });

  it("marks a replaced line with -old then +new", () => {
    const body = bodyOf(computeDiff("old", "new", "f.ts"));
    expect(body).toBe("- old\n+ new\n");
  });

  it("reports a removed line as -", () => {
    // Positional: the second line becomes "c", so it is a change, not a clean
    // deletion. The original line is always named with '-'.
    const body = bodyOf(computeDiff("a\nb\nc", "a\nc", "f.ts"));
    expect(body).toContain("- b\n");
  });

  it("reports an added line as +", () => {
    const body = bodyOf(computeDiff("a\nc", "a\nb\nc", "f.ts"));
    expect(body).toContain("+ b\n");
  });

  it("is positional, so an insertion also names the line it shifted", () => {
    // Documented, not asserted away: this compactor compares line N to line N,
    // so inserting a line shows both a removal at that position and additions.
    // A caller must not read '-' here as "this line was deleted from the file".
    const body = bodyOf(computeDiff("a\nc", "a\nb\nc", "f.ts"));
    expect(body).toContain("- c\n");
    expect(body).toContain("+ b\n");
    expect(body).toContain("+ c\n");
  });

  it("produces only context lines for identical content", () => {
    const body = bodyOf(computeDiff("a\nb", "a\nb", "f.ts"));
    expect(body).toBe("  a\n  b\n");
  });

  it("emits a header with no body for two empty files", () => {
    expect(computeDiff("", "", "f.ts")).toBe("diff --git a/f.ts b/f.ts\n--- a/f.ts\n+++ b/f.ts\n");
  });

  it("handles a file becoming empty", () => {
    const diff = computeDiff("a\nb", "", "f.ts");
    expect(diff).toContain("- a\n- b\n");
  });

  it("handles an empty file gaining content", () => {
    const diff = computeDiff("", "a", "f.ts");
    expect(diff).toContain("+ a\n");
  });

  it("does not emit a marker for a blank context line", () => {
    // Blank lines are '' on both sides and `else if (orig)` skips them.
    const diff = computeDiff("a\n\nb", "a\n\nb", "f.ts");
    expect(diff).not.toContain("   \n");
  });
});

describe("groupOperationsByFile", () => {
  it("groups operations under their file, preserving order", () => {
    const ops = [
      op({ file: "a.ts", range: { start: 0, end: 1 }, newCode: "x" }),
      op({ file: "b.ts", range: { start: 0, end: 1 }, newCode: "y" }),
      op({ file: "a.ts", range: { start: 1, end: 2 }, newCode: "z" }),
    ];
    const grouped = groupOperationsByFile(ops);
    expect([...grouped.keys()]).toEqual(["a.ts", "b.ts"]);
    expect(grouped.get("a.ts")).toHaveLength(2);
    expect(grouped.get("b.ts")).toHaveLength(1);
    // Order within a file is the order given, which is the order they apply in.
    expect(grouped.get("a.ts")?.[0].newCode).toBe("x");
    expect(grouped.get("a.ts")?.[1].newCode).toBe("z");
  });

  it("returns an empty map for no operations", () => {
    expect(groupOperationsByFile([]).size).toBe(0);
  });

  it("keeps one entry when every operation targets the same file", () => {
    const grouped = groupOperationsByFile([op({ file: "a.ts" }), op({ file: "a.ts" })]);
    expect(grouped.size).toBe(1);
    expect(grouped.get("a.ts")).toHaveLength(2);
  });
});

describe("sequential edits on one file", () => {
  it("applies each operation to the result of the previous one", () => {
    // This is what computeFinalContents does with a group: fold, not re-apply.
    let content = THREE_LINES;
    content = applyEditInMemory(op({ range: { start: 0, end: 1 }, newCode: "ONE" }), content);
    content = applyEditInMemory(op({ editType: "insert", range: { start: 1, end: 1 }, newCode: "1.5" }), content);
    content = applyEditInMemory(op({ editType: "delete", range: { start: 2, end: 3 } }), content);
    expect(content).toBe("ONE\n1.5\nthree");
  });

  it("a later range is measured against the already-edited content", () => {
    let content = THREE_LINES;
    content = applyEditInMemory(op({ range: { start: 0, end: 1 }, newCode: "a\nb\nc" }), content);
    // content is now a,b,c,two,three — line 3 is "two".
    content = applyEditInMemory(op({ editType: "delete", range: { start: 3, end: 4 } }), content);
    expect(content).toBe("a\nb\nc\nthree");
  });
});
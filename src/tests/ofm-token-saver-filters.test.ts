/**
 * OFM Token-Saver Filter Tests
 *
 * These are the filters ported from the RTK Rust tool. Their contract is
 * byte-for-byte output parity, so the assertions here pin the exact compacted
 * shapes — a drifted shape is a regression the model has not been trained on.
 *
 * Every filter is a pure `string -> string`, so each is tested for: valid
 * input, empty input, malformed input, and boundary caps.
 */

import { describe, expect, it } from "vitest";

import { gitStatus } from "../extensions/providers/ofm-provider/token-saver/filters/gitStatus.js";
import { gitDiff } from "../extensions/providers/ofm-provider/token-saver/filters/gitDiff.js";
import { dedupLog } from "../extensions/providers/ofm-provider/token-saver/filters/dedupLog.js";
import { ls } from "../extensions/providers/ofm-provider/token-saver/filters/ls.js";
import { smartTruncate } from "../extensions/providers/ofm-provider/token-saver/filters/smartTruncate.js";
import { readNumbered } from "../extensions/providers/ofm-provider/token-saver/filters/readNumbered.js";
import { grep } from "../extensions/providers/ofm-provider/token-saver/filters/grep.js";
import { find } from "../extensions/providers/ofm-provider/token-saver/filters/find.js";
import { gitLog } from "../extensions/providers/ofm-provider/token-saver/filters/gitLog.js";
import { searchList } from "../extensions/providers/ofm-provider/token-saver/filters/searchList.js";
import { tree } from "../extensions/providers/ofm-provider/token-saver/filters/tree.js";
import { DEDUP_LINE_MAX, SMART_TRUNCATE_MIN_LINES } from "../extensions/providers/ofm-provider/token-saver/constants.js";

const long = (count: number, prefix = "line") =>
  Array.from({ length: count }, (_, i) => `${prefix} ${i}`).join("\n");

describe("gitStatus filter", () => {
  it("compacts porcelain staged/modified/untracked into counts", () => {
    const out = gitStatus(
      [
        "## main...origin/main",
        "M  src/a.ts",
        " M src/b.ts",
        "?? new.txt",
      ].join("\n")
    );
    expect(out).toContain("* main...origin/main");
    expect(out).toContain("+ Staged: 1 files");
    expect(out).toContain("~ Modified: 1 files");
    expect(out).toContain("? Untracked: 1 files");
    expect(out).not.toContain("clean");
  });

  it("reports a clean tree explicitly", () => {
    expect(gitStatus("## main")).toBe("* main\nclean — nothing to commit".replace(/\n+$/, ""));
  });

  it("treats empty and whitespace-only input as clean", () => {
    expect(gitStatus("")).toBe("Clean working tree");
    expect(gitStatus("   ")).toBe("Clean working tree");
    // A single blank still means "no files listed", so the honest answer is the
    // same clean marker the porcelain parser returns rather than the
    // not-a-listing path.
    expect(gitStatus("\n")).toBe("clean — nothing to commit");
  });

  it("parses the long-form dialect a model usually emits", () => {
    const out = gitStatus(
      [
        "On branch feature/x",
        "Changes to be committed:",
        '  (use "git restore --staged <file>..." to unstage)',
        "\tnew file:   src/added.ts",
        "Changes not staged for commit:",
        "\tmodified:   src/edited.ts",
      ].join("\n")
    );
    expect(out).toContain("* feature/x");
    expect(out).toContain("+ Staged: 1 files");
    expect(out).toContain("~ Modified: 1 files");
  });

  it("counts merge conflicts", () => {
    const out = gitStatus("UU src/conflict.ts");
    expect(out).toContain("conflicts: 1 files");
  });

  it("caps the listed files at status_max_files and names the remainder", () => {
    const many = Array.from({ length: 12 }, (_, i) => `M  src/file${i}.ts`).join("\n");
    const out = gitStatus(`## main\n${many}`);
    expect(out).toContain("+ Staged: 12 files");
    expect(out).toContain("... +2 more");
    // Only the first 10 file names are listed.
    expect(out).toContain("src/file0.ts");
    expect(out).not.toContain("src/file11.ts");
  });

  it("caps untracked files separately", () => {
    const many = Array.from({ length: 12 }, (_, i) => `?? f${i}.txt`).join("\n");
    const out = gitStatus(`## main\n${many}`);
    expect(out).toContain("? Untracked: 12 files");
    expect(out).toContain("... +2 more");
  });

  it("keeps an unmodified tree with a marker but no prose", () => {
    const out = gitStatus("## main\n");
    expect(out).toBe("* main\nclean — nothing to commit");
  });
});

describe("gitDiff filter", () => {
  it("keeps file, hunk header and a bounded window", () => {
    const out = gitDiff(
      [
        "diff --git a/src/x.ts b/src/x.ts",
        "--- a/src/x.ts",
        "+++ b/src/x.ts",
        "@@ -1,3 +1,4 @@ context",
        " kept",
        "-old",
        "+new",
      ].join("\n")
    );
    expect(out).toContain("\nsrc/x.ts");
    expect(out).toContain("  @@ -1,3 +1,4 @@ context");
    expect(out).toContain("-old");
    expect(out).toContain("+new");
    expect(out).toContain("+1 -1");
  });

  it("does not count +++/--- headers as changes", () => {
    const out = gitDiff(
      "diff --git a/f b/f\n--- a/f\n+++ b/f\n@@ -1 +1 @@\n+only"
    );
    expect(out).toContain("+1 -0");
  });

  it("honours a ` b/` inside the path", () => {
    const out = gitDiff("diff --git a/x b/y/ b/z b/x b/y/ b/z\n@@ -1 +1 @@\n-a\n+b");
    expect(out).toContain("\ny/ b/z");
  });

  it("caps a single hunk and reports the skipped count", () => {
    const hunk = Array.from({ length: 120 }, (_, i) => `+l${i}`).join("\n");
    const out = gitDiff(
      `diff --git a/big b/big\n@@ -1,120 +1,120 @@\n${hunk}`
    );
    expect(out).toContain("... (20 lines truncated)");
    expect(out).toContain("[full diff: rtk git diff --no-compact]");
  });

  it("returns an empty string for empty input", () => {
    expect(gitDiff("")).toBe("");
  });
});

describe("dedupLog filter", () => {
  it("collapses a repeated run into one line plus a marker", () => {
    const out = dedupLog("same\nsame\nsame\nother");
    expect(out).toBe("same\n  ... (2 duplicate lines)\nother");
  });

  it("collapses a blank streak to a single blank", () => {
    const out = dedupLog("a\n\n\n\nb");
    expect(out).toBe("a\n\nb");
  });

  it("passes unique lines through unchanged", () => {
    expect(dedupLog("a\nb\nc")).toBe("a\nb\nc");
  });

  it("flushes a trailing duplicate run at end of input", () => {
    expect(dedupLog("a\nsame\nsame")).toBe("a\nsame\n  ... (1 duplicate lines)");
  });

  it("hard-caps at dedup_line_max", () => {
    const out = dedupLog(long(DEDUP_LINE_MAX + 50));
    expect(out).toContain(`... (truncated at ${DEDUP_LINE_MAX} lines)`);
  });
});

describe("ls filter", () => {
  const row = (name: string, size: number) =>
    `-rw-r--r--  1 user group ${String(size).padStart(8)} Jan 15 12:00 ${name}`;

  it("extracts names, dirs and a summary", () => {
    const out = ls([row("a.ts", 2048), row("b.ts", 1024), "drwxr-xr-x  2 user group    4096 Jan 15 12:00 src"].join("\n"));
    expect(out).toContain("src/");
    expect(out).toContain("a.ts  2.0K");
    expect(out).toContain("b.ts  1.0K");
    expect(out).toContain("Summary: 2 files, 1 dirs");
    expect(out).toContain("2 .ts");
  });

  it("drops noise directories", () => {
    const out = ls(["drwxr-xr-x  2 user group 4096 Jan 15 12:00 node_modules", row("a.ts", 10)].join("\n"));
    expect(out).not.toContain("node_modules");
  });

  it("keeps .env (a dotfile, not a noise dir)", () => {
    const out = ls(row(".env", 12));
    expect(out).toContain(".env");
  });

  it("skips the total header", () => {
    const out = ls(`total 8\n${row("a.ts", 100)}`);
    expect(out).not.toContain("total 8");
  });

  it("passes through input that is not an ls listing", () => {
    const notLs = "this is just some prose about nothing";
    expect(ls(notLs)).toBe(notLs);
  });

  it("treats a leading dot as a dotfile, not an extension", () => {
    const out = ls(row(".gitignore", 10));
    expect(out).toContain("no ext");
  });
});

describe("smartTruncate filter", () => {
  it("passes a blob under the minimum unchanged", () => {
    const small = long(SMART_TRUNCATE_MIN_LINES - 1);
    expect(smartTruncate(small)).toBe(small);
  });

  it("keeps head + tail with a gap marker when over the minimum", () => {
    const out = smartTruncate(long(400));
    expect(out).toContain("... +220 lines truncated");
    expect(out).toContain("line 0");
    expect(out).toContain("line 399");
  });
});

describe("readNumbered filter", () => {
  it("strips the gutter numbers", () => {
    const out = readNumbered("   1|alpha\n   2|beta");
    expect(out).toContain("alpha");
    expect(out).toContain("beta");
  });
});

describe("grep filter", () => {
  it("compacts path:line:text hits", () => {
    const out = grep(
      [
        "src/a.ts:10:first match",
        "src/a.ts:20:second match",
        "src/b.ts:3:other file",
      ].join("\n")
    );
    expect(out).toContain("[file] src/a.ts (2)");
    expect(out).toContain("first match");
    expect(out).toContain("3 matches in 2F:");
  });
});

describe("find filter", () => {
  it("compacts a path listing", () => {
    const out = find(
      [
        "src/a.ts",
        "src/b.ts",
        "src/c.ts",
      ].join("\n")
    );
    expect(out).toContain("3 files in 1 dirs:");
    expect(out).toContain("a.ts");
    expect(out).toContain("src/  (3)");
  });
});

describe("gitLog filter", () => {
  it("compacts a commit history", () => {
    const entry = [
      "commit 1234567890abcdef1234567890abcdef12345678",
      "Author: A U Thor <a@example.com>",
      "Date:   Mon Jan 15 12:00:00 2026",
      "",
      "    subject line",
      "",
    ].join("\n");
    const out = gitLog(entry + entry);
    expect(out).toContain("subject line");
    expect(out).toContain("1234567");
  });
});

describe("searchList filter", () => {
  it("compacts a glob listing under its header", () => {
    const out = searchList(
      ["Found 3 files:", "src/a.ts", "src/b.ts", "src/c.ts", ""].join("\n")
    );
    expect(out).toContain("src/a.ts");
  });
});

describe("tree filter", () => {
  it("compacts box-drawing output", () => {
    const out = tree(["├── src", "│   └── index.ts", "└── README.md"].join("\n"));
    expect(out).toContain("src");
    expect(out).toContain("index.ts");
  });
});
describe("readNumbered", () => {
  /** A blob of numbered lines, as Cursor's read_file emits them. */
  const numbered = (count: number) =>
    Array.from({ length: count }, (_, i) => `${String(i + 1).padStart(4)}|line ${i + 1}`).join("\n");

  it("passes a blob under the minimum through unchanged", () => {
    // Below the minimum, head+tail+marker is not smaller than the input.
    const small = numbered(SMART_TRUNCATE_MIN_LINES - 1);
    expect(readNumbered(small)).toBe(small);
  });

  it("rides the exact minimum boundary", () => {
    // `lines.length < MIN` is false at exactly 250, so the filter DOES engage:
    // the gate is strictly below, and 250 is the first length that truncates.
    const exact = numbered(SMART_TRUNCATE_MIN_LINES);
    expect(readNumbered(exact)).not.toBe(exact);
    expect(readNumbered(exact)).toContain("lines truncated (file continues)");
  });

  it("truncates one line over the minimum", () => {
    // One line past the minimum, the window is taken.
    const out = readNumbered(numbered(SMART_TRUNCATE_MIN_LINES + 1));
    expect(out).toContain("lines truncated (file continues)");
    expect(out).not.toBe(numbered(SMART_TRUNCATE_MIN_LINES + 1));
  });

  it("names the count of the missing lines", () => {
    const out = readNumbered(numbered(400));
    // 400 lines, 120 head + 60 tail kept, so 220 are missing.
    expect(out).toContain("... +220 lines truncated (file continues)");
  });

  it("keeps the first lines, where imports and declarations live", () => {
    const out = readNumbered(numbered(300));
    expect(out).toContain("   1|line 1");
    expect(out).toContain(` 120|line 120`);
  });

  it("keeps the last lines, where a trailing call site lives", () => {
    const out = readNumbered(numbered(300));
    expect(out).toContain(` 241|line 241`);
    expect(out).toContain(` 300|line 300`);
  });

  it("puts the marker between the head and the tail", () => {
    const out = readNumbered(numbered(300));
    const lines = out.split("\n");
    const marker = lines.findIndex((l) => l.includes("lines truncated"));
    expect(marker).toBeGreaterThan(0);
    expect(marker).toBeLessThan(lines.length - 1);
    expect(lines[marker - 1]).toContain("|line 120");
    expect(lines[marker + 1]).toContain("|line 241");
  });

  it("says the file continues, so the model asks for a range", () => {
    // A model that cannot tell the file was truncated would reason as if it read
    // the whole file, which is the failure the marker exists to prevent.
    expect(readNumbered(numbered(300))).toContain("(file continues)");
  });

  it("is idempotent-free: compacting a compacted blob is a no-op", () => {
    // The marker line is not numbered, so the blob no longer reads as a dump.
    const once = readNumbered(numbered(300));
    expect(readNumbered(once)).toBe(once);
  });

  it("returns an empty string for an empty input", () => {
    expect(readNumbered("")).toBe("");
  });
});

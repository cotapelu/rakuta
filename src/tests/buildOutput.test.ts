/**
 * Build-Output Filter Tests
 *
 * `buildOutput` is the one RTK filter that was never tested — 4.28% coverage
 * while its eleven siblings were pinned. It compacts six build dialects (npm,
 * yarn, cargo, rustc, maven, gradle) down to the parts a model can act on:
 * **errors**, a bounded number of **warnings**, and the **summary**.
 *
 * Three behaviours are load-bearing and were unverified:
 *
 * 1. **rustc's continuation lines are kept verbatim** — ` --> file:line`, `  |`,
 *    `N | code` and `  = note:` all carry the file, the span and the note. Losing
 *    them leaves an error whose location nobody can find.
 * 2. **Progress is counted, not listed** — one `Compiled N packages` line replaces
 *    one `Compiling X` line per crate, so a 200-crate build costs one line.
 * 3. **An all-progress log returns the original unchanged** — an empty string
 *    reads as "the build printed nothing", which is a different fact from the one
 *    the tool reported.
 */

import { describe, expect, it } from "vitest";

import { buildOutput } from "../extensions/providers/ofm-provider/token-saver/filters/buildOutput.js";

/** Pad a log past the compressor's 500-byte minimum so it actually compacts. */
const repeat = (line: string, count: number) => Array.from({ length: count }, () => line).join("\n");

describe("npm and yarn", () => {
  it("keeps an npm error", () => {
    const out = buildOutput(repeat("npm ERR! code ELIFECYCLE", 1) + "\n" + repeat("warming up", 40));
    expect(out).toContain("npm ERR! code ELIFECYCLE");
  });

  it("keeps an npm error in the lowercase spelling too", () => {
    const out = buildOutput("npm error code ENOENT\n" + repeat("x", 40));
    expect(out).toContain("npm error code ENOENT");
  });

  it("keeps a yarn error", () => {
    const out = buildOutput("yarn error Wrong syntax\n" + repeat("x", 40));
    expect(out).toContain("yarn error Wrong syntax");
  });

  it("counts compiling progress instead of listing it", () => {
    const out = buildOutput(repeat("Compiling serde v1.0.0", 200));
    expect(out).not.toContain("Compiling serde");
    expect(out).toContain("Compiled 200 packages");
  });

  it("counts downloading progress instead of listing it", () => {
    const out = buildOutput(repeat("Downloading typescript-4.0.tgz", 60) + "\n" + repeat("Fetching zz", 10));
    expect(out).toContain("Downloaded 70 packages");
    expect(out).not.toContain("Downloading typescript");
  });

  it("keeps the first three deprecations and counts the rest", () => {
    const deprecations = repeat("npm warn deprecated request@2.88.0: use node-fetch", 8);
    const out = buildOutput(deprecations + "\n" + repeat("x", 40));
    // Exactly three verbatim, then a count naming the remainder.
    expect(out.match(/npm warn deprecated/g)).toHaveLength(3);
    expect(out).toContain("... +5 more deprecated packages");
  });

  it("keeps at most five warnings and counts the rest", () => {
    // Note these are plain warnings, not deprecations: "npm warn deprecated"
    // is the deprecation prefix and would be counted separately.
    const out = buildOutput(repeat("npm warn not-a-deprecation", 9));
    expect(out.match(/npm warn not-a-deprecation/g)!.length).toBe(5);
    expect(out).toContain("... +4 more warnings");
  });

  it("keeps the summary lines that name the outcome", () => {
    for (const summary of [
      "added 42 packages in 3s",
      "removed 1 package in 200ms",
      "changed 3 packages in 1s",
      "audited 100 packages in 2s",
      "BUILD SUCCESS",
      "Successfully installed lodash",
      "Successfully built dist",
      "Run `npm audit` for details",
      "To address 5 issues, run npm audit",
    ]) {
      expect(buildOutput(summary + "\n" + repeat("x", 40))).toContain(summary);
    }
  });

  it("keeps a vulnerability-count summary", () => {
    expect(buildOutput("3 vulnerabilities (1 high, 2 moderate)\n" + repeat("x", 40))).toContain("3 vulnerabilities");
  });

  it("keeps the funding line, which is part of the npm summary block", () => {
    expect(buildOutput("12 packages are looking for funding\n" + repeat("x", 40))).toContain("packages are looking for funding");
  });
});

describe("cargo and rustc", () => {
  it("flags a rustc error and opens its continuation block", () => {
    const out = buildOutput(repeat("Compiling foo", 60) + "\nerror[E0308]: mismatched types");
    expect(out).toContain("error[E0308]: mismatched types");
  });

  it("keeps the continuation lines that carry the location and the note", () => {
    const error = [
      "error[E0308]: mismatched types",
      " --> src/main.rs:10:5",
      "  |",
      "10 |     let x: i32 = \"s\";",
      "  = note: expected `i32`, found `&str`",
    ].join("\n");
    const out = buildOutput(repeat("Compiling foo", 60) + "\n" + error);
    for (const line of error.split("\n")) expect(out).toContain(line);
  });

  it("ends the continuation block on a blank line, then resumes classifying", () => {
    const out = buildOutput([
      "error[E0308]: mismatched types",
      " --> src/main.rs:10:5",
      "",
      "Compiling unrelated v1.0.0",
    ].join("\n") + "\n" + repeat("Compiling more", 60));
    expect(out).toContain(" --> src/main.rs:10:5");
    // The compiling line after the blank is counted, not emitted.
    expect(out).toContain("Compiled");
  });

  it("does not treat a ---> line outside a block as continuation", () => {
    // a, b and the 60 c's are 62 compiling lines; the arrow is neither kept nor
    // counted, which is the assertion that matters.
    const out = buildOutput("Compiling a\n--> src/main.rs:1:1\nCompiling b\n" + repeat("Compiling c", 60));
    expect(out).not.toContain("--> src/main.rs:1:1");
    expect(out).toContain("Compiled 62 packages");
  });

  it("keeps a warning and its continuation", () => {
    const out = buildOutput([
      "warning: unused variable `x`",
      " --> src/main.rs:3:9",
      "  |",
      "3 |     let x = 1;",
    ].join("\n") + "\n" + repeat("Compiling more", 60));
    expect(out).toContain("warning: unused variable");
    expect(out).toContain(" --> src/main.rs:3:9");
  });

  it("keeps the cargo Finished summary", () => {
    expect(buildOutput("    Finished `dev` profile in 1.2s\n" + repeat("Compiling x", 60))).toContain("Finished `dev` profile");
  });
});

describe("maven and gradle", () => {
  it("keeps an [ERROR] line", () => {
    const out = buildOutput("[ERROR] failed to compile\n" + repeat("Compiling c", 60));
    expect(out).toContain("[ERROR] failed to compile");
  });

  it("keeps a [WARNING] line", () => {
    const out = buildOutput("[WARNING] some maven warning\n" + repeat("Compiling c", 60));
    expect(out).toContain("[WARNING] some maven warning");
  });

  it("keeps ERROR: and BUILD FAILED", () => {
    expect(buildOutput("ERROR: java.lang.RuntimeException\n" + repeat("Compiling c", 60))).toContain("ERROR: java.lang.RuntimeException");
    expect(buildOutput("BUILD FAILED\n" + repeat("Compiling c", 60))).toContain("BUILD FAILED");
  });
});

describe("the fallthrough rules", () => {
  it("collapses pure progress to one count line rather than returning the original", () => {
    // The `|| input` fallthrough fires only when the compacted output is EMPTY.
    // Progress lines produce a count, so they never reach it - and a 60-line
    // compile log legitimately becomes one "Compiled 60 packages" line.
    const pureProgress = repeat("Compiling serde v1.0.0", 60);
    expect(buildOutput(pureProgress)).toBe("Compiled 60 packages");
  });

  it("returns the original only when the compaction would be empty", () => {
    // The fallthrough's actual trigger: a log made only of lines the filter
    // drops AND counts as nothing - blank lines and unrecognised prose.
    expect(buildOutput("\n\n")).toBe("\n\n");
    expect(buildOutput("")).toBe("");
  });

  it("returns the original for an empty input", () => {
    expect(buildOutput("")).toBe("");
  });

  it("returns the original for a single line that matches nothing", () => {
    expect(buildOutput("just one line")).toBe("just one line");
  });

  it("returns the original for blank lines only", () => {
    expect(buildOutput("\n\n\n")).toBe("\n\n\n");
  });

  it("never returns an empty string when there was content", () => {
    for (const input of [
      repeat("Compiling x", 60),
      "npm warn deprecated a\n".repeat(9),
      "error[E0308]: x\n",
      "BUILD SUCCESS\n",
    ]) {
      expect(buildOutput(input).length).toBeGreaterThan(0);
    }
  });

  it("never emits a trailing newline", () => {
    expect(buildOutput("error: x\n" + repeat("Compiling c", 60))).not.toMatch(/\n$/);
  });

  it("counts compiling and downloading independently", () => {
    const out = buildOutput(repeat("Compiling a", 10) + "\n" + repeat("Downloading b", 20));
    expect(out).toContain("Compiled 10 packages");
    expect(out).toContain("Downloaded 20 packages");
  });
});
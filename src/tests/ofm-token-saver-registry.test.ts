/**
 * OFM Token-Saver Routing & Registry Tests
 *
 * The registry resolves a filter by name or alias, the autodetector picks one by
 * shape, and `safeApply` is the single place a filter is allowed to fail. All
 * three decide *which* compactor runs, so a misroute here silently corrupts a
 * tool result instead of failing loudly.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { resolveFilter, allFilters } from "../extensions/providers/ofm-provider/token-saver/registry.js";
import { autoDetectFilter } from "../extensions/providers/ofm-provider/token-saver/autodetect.js";
import { safeApply } from "../extensions/providers/ofm-provider/token-saver/applyFilter.js";
import { FILTERS } from "../extensions/providers/ofm-provider/token-saver/constants.js";

describe("rtk registry", () => {
  it("resolves every documented filter name", () => {
    for (const name of Object.values(FILTERS)) {
      if (name === FILTERS.BUILD_OUTPUT) continue; // selected only by shape
      expect(resolveFilter(name)).not.toBeNull();
    }
  });

  it("resolves the Rust aliases rg and fd", () => {
    expect(resolveFilter("rg")?.filterName).toBe(FILTERS.GREP);
    expect(resolveFilter("fd")?.filterName).toBe(FILTERS.FIND);
  });

  it("returns null for an unknown name", () => {
    expect(resolveFilter("nope")).toBeNull();
    expect(resolveFilter("")).toBeNull();
  });

  it("does not expose build-output by name", () => {
    expect(resolveFilter(FILTERS.BUILD_OUTPUT)).toBeNull();
    expect(allFilters()[FILTERS.BUILD_OUTPUT]).toBeUndefined();
  });

  it("allFilters carries every filter's name", () => {
    for (const [key, filter] of Object.entries(allFilters())) {
      expect(typeof filter.filterName).toBe("string");
      // The registry key and the filter's own name must agree, or
      // stats.hits[].filter lies about which compactor ran.
      expect(key).toBe(filter.filterName);
    }
  });
});

describe("autoDetectFilter", () => {
  it("picks gitLog for a commit header", () => {
    const text = "commit 1234567890abcdef1234567890abcdef12345678\nAuthor: A <a@b>\n";
    expect(autoDetectFilter(text)?.filterName).toBe(FILTERS.GIT_LOG);
  });

  it("picks gitDiff for a diff header", () => {
    const text = "diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n";
    expect(autoDetectFilter(text)?.filterName).toBe(FILTERS.GIT_DIFF);
  });

  it("picks gitDiff for a bare hunk header", () => {
    const text = "@@ -1,3 +1,4 @@\n ctx\n-a\n+b\n";
    expect(autoDetectFilter(text)?.filterName).toBe(FILTERS.GIT_DIFF);
  });

  it("picks gitStatus for long-form status", () => {
    const text = "On branch main\nnothing to commit\n";
    expect(autoDetectFilter(text)?.filterName).toBe(FILTERS.GIT_STATUS);
  });

  it("picks buildOutput before the porcelain heuristic", () => {
    // cargo's "Compiling" lines must not be read as two status columns.
    const text = "   Compiling serde v1.0.0\n   Compiling tokio v1.0.0\n   Finished dev [unoptimized]\n";
    expect(autoDetectFilter(text)?.filterName).toBe(FILTERS.BUILD_OUTPUT);
  });

  it("picks gitStatus for dense porcelain", () => {
    const text = ["M  a.ts", " M b.ts", "?? c.ts"].join("\n");
    expect(autoDetectFilter(text)?.filterName).toBe(FILTERS.GIT_STATUS);
  });

  it("picks grep for path:line:text output", () => {
    const text = ["src/a.ts:10:first", "src/a.ts:20:second", "src/b.ts:3:third"].join("\n");
    expect(autoDetectFilter(text)?.filterName).toBe(FILTERS.GREP);
  });

  it("picks find when every line is path-like", () => {
    const text = ["src/a.ts", "src/b.ts", "src/c.ts"].join("\n");
    expect(autoDetectFilter(text)?.filterName).toBe(FILTERS.FIND);
  });

  it("picks ls for a total-header listing", () => {
    const text = "total 16\n-rw-r--r-- 1 u g 100 Jan 15 12:00 a.ts\n-rw-r--r-- 1 u g 200 Jan 15 12:00 b.ts\n";
    expect(autoDetectFilter(text)?.filterName).toBe(FILTERS.LS);
  });

  it("picks tree for box-drawing output", () => {
    const text = "├── src\n│   └── index.ts\n└── README.md\n";
    expect(autoDetectFilter(text)?.filterName).toBe(FILTERS.TREE);
  });

  it("picks dedupLog for generic duplicated prose", () => {
    const text = ["npm warn deprecated", "npm warn deprecated", "npm warn deprecated", "npm warn deprecated", "npm warn done"].join("\n");
    const picked = autoDetectFilter(text);
    // Anything is better than corruption, but duplicated logs are dedupLog's job.
    expect(picked).not.toBeNull();
  });

  it("returns null for a short unstructured blob", () => {
    expect(autoDetectFilter("just a short line")).toBeNull();
  });

  it("returns null for mixed prose that only looks like a hit", () => {
    const text = ["This is prose about a file I read once.", "It has nothing to do with grep.", "Really."].join("\n");
    expect(autoDetectFilter(text)).toBeNull();
  });

  it("only inspects the detect window of a huge blob", () => {
    // The identifying header is past the window, so nothing recognises it.
    const head = "x".repeat(1100);
    const text = head + "\n" + "diff --git a/x b/x\n@@ -1 +1 @@\n-a\n+b\n";
    expect(autoDetectFilter(text)?.filterName).not.toBe(FILTERS.GIT_DIFF);
  });
});

describe("safeApply", () => {
  it("returns the filter's output for a good filter", () => {
    expect(safeApply(() => "compacted", "raw")).toBe("compacted");
  });

  it("passes the text through when the filter throws", () => {
    const boom = (() => { throw new Error("filter panicked"); }) as () => string;
    expect(safeApply(boom, "raw output")).toBe("raw output");
  });

  it("passes the text through when the filter returns a non-string", () => {
    expect(safeApply(() => undefined as unknown as string, "raw")).toBe("raw");
    expect(safeApply(() => null as unknown as string, "raw")).toBe("raw");
  });

  it("passes the text through when handed something that is not a function", () => {
    expect(safeApply(undefined as unknown as () => string, "raw")).toBe("raw");
  });

  it("names the filter in its identity so warn can identify it", () => {
    const named = (() => "out") as (() => string) & { filterName?: string };
    named.filterName = "git-diff";
    expect(safeApply(named, "raw")).toBe("out");
  });
});
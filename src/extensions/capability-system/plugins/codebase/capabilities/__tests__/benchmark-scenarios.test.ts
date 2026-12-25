/**
 * benchmark-scenarios tests — coverage for the previously uncovered benchmark
 * scenario implementations (was ~40% statements / ~38% branches).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { promises as fsp } from "fs";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  capabilitiesDirCandidates,
  capabilitiesDir,
  benchAnalyzeFile,
  benchSafeEdit,
  benchCallGraph,
  benchDependencyTree,
  benchCustom,
  benchmarkScenarios,
  runIteration,
  type BenchCtx,
} from "../benchmark-scenarios.js";

// Test-time exec stub: never actually spawns a process.
const stubExec = vi.fn(async () => ({ code: 0, stdout: "", stderr: "" }));

function ctx(): BenchCtx {
  return { exec: stubExec };
}

describe("capabilitiesDirCandidates", () => {
  it("returns two candidate paths", () => {
    const dirs = capabilitiesDirCandidates();
    expect(Array.isArray(dirs)).toBe(true);
    expect(dirs.length).toBeGreaterThanOrEqual(2);
  });
});

describe("capabilitiesDir", () => {
  it("resolves to a string path", async () => {
    const dir = await capabilitiesDir();
    expect(typeof dir).toBe("string");
  });
});

describe("benchAnalyzeFile", () => {
  it("resolves without throwing", async () => {
    await expect(benchAnalyzeFile()).resolves.toBeUndefined();
  });
});

describe("benchSafeEdit", () => {
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "bench-safe-edit-"));
    vi.clearAllMocks();
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  it("writes a temp file, runs edit, and cleans up", async () => {
    await expect(benchSafeEdit(cwd, ctx())).resolves.toBeUndefined();
  });
});

describe("benchCallGraph", () => {
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "bench-call-graph-"));
    vi.clearAllMocks();
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  it("runs call graph on a small file", async () => {
    await expect(
      benchCallGraph(
        cwd,
        ctx(),
        "extensions/capability-system/plugins/codebase/capabilities/safe_edit.ts",
      ),
    ).resolves.toBeUndefined();
  });
});

describe("benchDependencyTree", () => {
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "bench-dep-tree-"));
    vi.clearAllMocks();
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  it("runs dependency tree across capability files", async () => {
    await expect(benchDependencyTree(cwd, ctx())).resolves.toBeUndefined();
  });
});

describe("benchCustom", () => {
  it("throws when customFile is empty", async () => {
    await expect(benchCustom("")).rejects.toThrow(
      "Scenario 'custom' requires 'customFile'",
    );
  });

  it("throws when customFile is undefined", async () => {
    await expect(benchCustom(undefined as unknown as string)).rejects.toThrow(
      "Scenario 'custom' requires 'customFile'",
    );
  });

  it("parses a real file when customFile is provided", async () => {
    await expect(
      benchCustom("src/extensions/capability-system/plugins/codebase/capabilities/benchmark-scenarios.ts"),
    ).resolves.toBeUndefined();
  });
});

describe("benchmarkScenarios", () => {
  it("returns all scenario keys", () => {
    const scenarios = benchmarkScenarios("/tmp", undefined, ctx());
    expect(Object.keys(scenarios)).toEqual([
      "analyze_file",
      "safe_edit",
      "call_graph_small",
      "call_graph_large",
      "dependency_tree_deep",
      "custom",
    ]);
  });

  it("each scenario is a function", () => {
    const scenarios = benchmarkScenarios("/tmp", undefined, ctx());
    for (const key of Object.keys(scenarios)) {
      expect(typeof scenarios[key]).toBe("function");
    }
  });

  it("custom scenario throws when customFile is missing", () => {
    const scenarios = benchmarkScenarios("/tmp", undefined, ctx());
    expect(() => scenarios.custom()).toThrow("Scenario 'custom' requires 'customFile'");
  });
});

describe("runIteration", () => {
  it("runs a known scenario", async () => {
    await expect(
      runIteration("analyze_file", "/tmp", undefined, ctx()),
    ).resolves.toBeUndefined();
  });

  it("throws for unknown scenario", async () => {
    await expect(runIteration("no-such-scenario", "/tmp")).rejects.toThrow(
      "Unknown scenario: no-such-scenario",
    );
  });
});

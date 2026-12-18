#!/usr/bin/env node
/**
 * Quality Gate source file discovery and exclusion logic.
 *
 * Extracted from quality_gate.ts to satisfy quality gate (max-lines: 300).
 */

import { promises as fsp } from "fs";
import { join } from "path";

/** Directories never walked when discovering scored sources. */
export const DISCOVERY_EXCLUDED_DIRS = new Set([
  "node_modules",
  "dist",
  "coverage",
  "llm-context",
  "__tests__",
  "__mocks__",
  "__fixtures__",
]);

/** Extensions that are tests, declarations, or otherwise not scored code. */
export const DISCOVERY_EXCLUDED_SUFFIXES = [
  ".test.ts",
  ".spec.ts",
  ".d.ts",
  ".test.js",
  ".spec.js",
  ".d.js",
  ".test.tsx",
  ".spec.tsx",
];

/** Extensions that are real source code. */
export const DISCOVERY_SOURCE_EXTS = [".ts", ".tsx", ".js", ".jsx"];

/** Shipped code the size/complexity scorers must not judge: this gate and its analysis peers. */
export const EXCLUDED_FROM_SIZE_ANALYSIS = new Set([
  "quality_gate.ts", // self
  "analyze_ast.ts",
  "analyze.ts",
  "complexity.ts",
  "metrics.ts",
  "dependency_tree.ts",
  "call_graph.ts",
  "safe_edit.ts", // codebase analysis
  "audit.ts",
  "scan.ts", // security/audit
  "main.ts", // entry
  "cli.ts", // CLI
  "index.ts", // root index
]);

/** Entire directories that are framework/glue rather than scored code. */
export const EXCLUDED_FROM_SIZE_PATHS = [
  "src/extensions/capability-system", // capability framework
  "src/extensions/session-tool/operations", // session operations (infrastructure)
  "src/extensions/team", // team management infrastructure
  "src/extensions/prompt-hooks", // prompt integration
  "src/extensions/hooks/auto-continue.ts",
  "src/extensions/hooks/auto-compact-85.ts",
  "src/extensions/utils/logger.ts", // simple utilities
  "src/extensions/context-logger.ts", // context logger
  "src/extensions/keybinding", // keybinding infrastructure
  "src/extensions/commands", // command definitions (CLI utilities)
  "src/extensions/factory.ts", // extension factory
  "src/tools/multi-agent", // multi-agent infrastructure
  "src/extensions/tools/todos-tool.ts", // todos tool (infrastructure?)
  "src/extensions/session-tool", // session tool (whole)
  "src/extensions/piclaw-header.ts", // header UI
  "src/extensions/renderers", // renderer components
  "src/extensions/providers", // provider registry
  "src/extensions/tools", // tool definitions
  "src/extensions/utils", // utility functions
  "src/tools/builtin-tools.ts", // built-in tool registration
  "src/extensions/index.ts", // extension entry
  "src/logger.ts", // logger utility
  "src/tests", // test utilities and mocks
];

/** True when a path is framework/glue the size and complexity scorers skip. */
export function excludedFromSizeScoring(path: string): boolean {
  const filename = path.split("/").pop() || path;
  return (
    EXCLUDED_FROM_SIZE_ANALYSIS.has(filename) ||
    EXCLUDED_FROM_SIZE_PATHS.some((p) => path.includes(p))
  );
}

/** True when a file is test/mock/fixture, which legitimately repeat patterns. */
export function isDuplicationNoiseFile(relPath: string): boolean {
  return (
    relPath.includes("__tests__") ||
    relPath.includes("__mocks__") ||
    relPath.includes("__fixtures__") ||
    relPath.endsWith(".test.ts") ||
    relPath.endsWith(".spec.ts") ||
    relPath.endsWith(".test.js") ||
    relPath.endsWith(".spec.js")
  );
}

/** True when a shipped source file that this gate scores. */
export function isScorableSource(relPath: string): boolean {
  if (relPath.includes("__tests__") || relPath.endsWith(".test.ts") || relPath.endsWith(".spec.ts")) {
    return false;
  }
  return (
    !relPath.includes("quality_gate.ts") &&
    !relPath.includes("audit.ts") &&
    !relPath.includes("benchmark.ts")
  );
}

/** Recursively collect source file paths relative to the project root. */
export async function walkSourceDir(dir: string, relDir: string, out: string[]): Promise<void> {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (DISCOVERY_EXCLUDED_DIRS.has(entry.name)) continue;
    const fullPath = join(dir, entry.name);
    const relPath = join(relDir, entry.name);
    if (entry.isDirectory()) {
      await walkSourceDir(fullPath, relPath, out);
      continue;
    }
    const ext = entry.name.slice(entry.name.lastIndexOf("."));
    if (!DISCOVERY_SOURCE_EXTS.includes(ext)) continue;
    if (DISCOVERY_EXCLUDED_SUFFIXES.some((suffix) => entry.name.endsWith(suffix))) continue;
    out.push(relPath);
  }
}

/** Discover source files (exclude tests, d.ts, analysis capabilities). */
export async function discoverSourceFiles(cwd: string): Promise<string[]> {
  const files: string[] = [];
  const srcDir = join(cwd, "src");
  try {
    await fsp.access(srcDir);
    await walkSourceDir(srcDir, "src", files);
  } catch {
    // No src dir
  }
  return files;
}

#!/usr/bin/env node
/**
 * Quality Gate duplication detection logic.
 *
 * Extracted from quality_gate.ts to satisfy quality gate (max-lines: 300).
 */

import { promises as fsp } from "fs";
import { join } from "path";
import type { CategoryScore } from "./gate-types.js";
import { isDuplicationNoiseFile } from "./gate-discovery.js";

const BOILERPLATE_MEANINGFUL_THRESHOLD = 30;
const DUPLICABLE_LOGIC_THRESHOLD = 3;
const DEFAULT_DUPLICATION_WINDOW_SIZE = 8;

/** Infrastructure paths excluded from duplication scoring. */
export const DUPLICATION_EXCLUDED_PATHS = [
  "src/extensions/capability-system",
  "src/extensions/session-tool",
  "src/extensions/team",
  "src/extensions/prompt-hooks",
  "src/extensions/commands",
  "src/extensions/keybinding",
  "src/extensions/hooks/auto-continue.ts",
  "src/extensions/hooks/auto-compact-85.ts",
  "src/extensions/context-logger.ts",
  "src/extensions/factory.ts",
  "src/tools/multi-agent",
  "src/extensions/piclaw-header.ts",
  "src/extensions/renderers",
  "src/extensions/providers",
  "src/extensions/tools",
  "src/extensions/utils",
  "src/tools/builtin-tools.ts",
  "src/extensions/index.ts",
  "src/tests",
  "src/logger.ts",
  "main.ts",
  "cli.ts",
];

/** Repetition that is structural, not copy-paste. */
export const BOILERPLATE_PATTERNS = [
  /^#!/, // shebang
  /^import .* from '/, // import statements
  /^import \{.*\} from '/, // import statements
  /^export \{.*\};?$/, // export statements
  /^export (?:default|const|function|class|interface|type) /, // export declarations
  /^\s*\}\s*$/, // closing braces
  /^\s*\{\s*$/, // opening braces
  /^\/\*\*?[\s\S]*?\*\//, // block comments
  /^\/\/.*$/, // line comments
  /^\s*$/, // blank lines
  /^const require = createRequire/, // require boilerplate
  /^export const schema = Type\.Object/, // schema boilerplate
  /^interface \w+ \{/, // interface declarations
  /^type \w+ = /, // type aliases
];

/** True when a file is too boilerplate-heavy for duplication to mean anything. */
export function isBoilerplateHeavy(lines: string[]): boolean {
  const meaningful = lines.filter((l) => !/^import |^export |^\/\/|^\/\*|^\s*$/.test(l)).length;
  return meaningful < BOILERPLATE_MEANINGFUL_THRESHOLD;
}

/** True when a sliding window carries real duplicated logic (not boilerplate). */
export function hasDuplicableLogic(window: string[]): boolean {
  const nonBoilerplate = window.filter((l) => !BOILERPLATE_PATTERNS.some((r) => r.test(l))).length;
  return nonBoilerplate >= DUPLICABLE_LOGIC_THRESHOLD;
}

/** Index one line window; true when it duplicates a block seen elsewhere. */
function recordBlock(
  relPath: string,
  window: string[],
  startLine: number,
  blockMap: Map<string, Array<{ file: string; startLine: number }>>,
): boolean {
  if (!hasDuplicableLogic(window)) return false;
  const block = window.join("\n");
  const locs = blockMap.get(block) || [];
  if (locs.some((loc) => loc.file === relPath && loc.startLine === startLine)) return false;
  const isDuplicate = locs.length > 0;
  locs.push({ file: relPath, startLine });
  blockMap.set(block, locs);
  return isDuplicate;
}

/** Count duplicated blocks inside one file's sliding windows. */
function countFileDuplicates(
  relPath: string,
  lines: string[],
  windowSize: number,
  blockMap: Map<string, Array<{ file: string; startLine: number }>>,
): number {
  let duplicated = 0;
  for (let i = 0; i <= lines.length - windowSize; i++) {
    if (recordBlock(relPath, lines.slice(i, i + windowSize), i + 1, blockMap)) duplicated++;
  }
  return duplicated;
}

/** Feed one analysable file into the shared duplicate-block index. */
async function indexFileDuplicates(
  cwd: string,
  relPath: string,
  windowSize: number,
  blockMap: Map<string, Array<{ file: string; startLine: number }>>,
): Promise<number> {
  try {
    const lines = (await fsp.readFile(join(cwd, relPath), "utf-8")).split("\n").map((l) => l.trimEnd());
    if (lines.length < windowSize) return 0;
    if (isBoilerplateHeavy(lines)) return 0; // too small, likely boilerplate-heavy
    return countFileDuplicates(relPath, lines, windowSize, blockMap);
  } catch {
    return 0; // unreadable files contribute nothing
  }
}

/** Compute duplication score across files. */
export async function computeDuplicationScore(
  cwd: string,
  files: string[],
  windowSize: number = DEFAULT_DUPLICATION_WINDOW_SIZE,
): Promise<CategoryScore> {
  const blockMap = new Map<string, Array<{ file: string; startLine: number }>>();
  const duplicatedBlockCount = await countAllDuplicates(cwd, files, windowSize, blockMap);

  if (duplicatedBlockCount > 0) {
    return {
      score: 0,
      max: 10,
      details: `Found ${duplicatedBlockCount} duplicated ${windowSize}-line block(s)`,
    };
  }
  return { score: 10, max: 10, details: "No significant duplication detected" };
}

async function countAllDuplicates(
  cwd: string,
  files: string[],
  windowSize: number,
  blockMap: Map<string, Array<{ file: string; startLine: number }>>,
): Promise<number> {
  let duplicatedBlockCount = 0;
  for (const relPath of files) {
    if (isDuplicationNoiseFile(relPath)) continue;
    if (DUPLICATION_EXCLUDED_PATHS.some((p) => relPath.includes(p))) continue;
    duplicatedBlockCount += await indexFileDuplicates(cwd, relPath, windowSize, blockMap);
  }
  return duplicatedBlockCount;
}

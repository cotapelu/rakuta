#!/usr/bin/env tsx
/**
 * Quality Budget — per-file ranking (support tool for Gate 5).
 *
 * `npm run quality-budget` reports totals; this ranks the violations by file so
 * the next slice of work is chosen by measurement instead of by which file was
 * opened most recently. It uses the same measurement library the gate does
 * (`quality-budget-lib.ts`, the TypeScript compiler API), so its numbers and the
 * gate's agree — a second implementation would drift.
 *
 * Usage: npx tsx scripts/quality-budget-rank.ts [--top N]
 */
import * as fs from "node:fs";
import * as cp from "node:child_process";
import { analyzeFiles, violations } from "./quality-budget-lib.js";

const top = Number(process.argv[process.argv.indexOf("--top") + 1] || 0) || undefined;

/** The shipped sources the gate measures, with tests excluded by kind. */
function discoverSources(): string[] {
  return cp.execSync(
    "find src -name '*.ts' | grep -v -E '/(tests?|__tests__)/|(\\.test|\\.spec)\\.ts$'",
    { encoding: "utf8" },
  ).toString().trim().split("\n").filter(Boolean);
}

interface FileSummary {
  file: string;
  count: number;
  violations: string[];
}

/** Violation counts per file, worst first. */
function rankByFile(): FileSummary[] {
  const sources = new Map<string, string>();
  for (const file of discoverSources()) sources.set(file, fs.readFileSync(file, "utf8"));

  const byFile = new Map<string, FileSummary>();
  for (const violation of violations(analyzeFiles(sources))) {
    let entry = byFile.get(violation.file);
    if (!entry) {
      entry = { file: violation.file, count: 0, violations: [] };
      byFile.set(violation.file, entry);
    }
    entry.count += 1;
    entry.violations.push(`${violation.name}(${violation.lines}L/c${violation.complexity})`);
  }
  return [...byFile.values()].sort((a, b) => b.count - a.count);
}

function main(): void {
  const ranked = rankByFile();
  const shown = top === undefined ? ranked : ranked.slice(0, top);

  for (const entry of shown) {
    const relative = entry.file.replace(/^src\//, "");
    console.log(String(entry.count).padStart(4), relative, "::", entry.violations.join(", "));
  }

  const total = ranked.reduce((sum, entry) => sum + entry.count, 0);
  console.log(`TOTAL FILES ${ranked.length} VIOLATIONS ${total}`);
}

main();
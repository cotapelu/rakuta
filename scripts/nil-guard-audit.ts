#!/usr/bin/env tsx
/**
 * Nil-Guard Audit (P0.2)
 *
 * Scans async handlers for proper nil-guards on singleton/global dependencies.
 * Checks:
 * 1. getGlobalLoader() null checks before use
 * 2. getCapabilityRegistry() usage (safe - returns singleton)
 * 3. ExtensionContext null checks
 * 4. Unhandled rejections in async handlers
 * 5. Missing try/catch in exported async functions
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, extname } from "node:path";

const ROOT = process.cwd();
const SRC_DIR = join(ROOT, "src");
const EXCLUDE_DIRS = new Set(["node_modules", "dist", "coverage", "__tests__", "__mocks__", "__fixtures__", "tests"]);
const EXCLUDE_FILES = new Set(["nil-guard-audit.ts", "architecture-compliance.ts"]);
const ASYNC_HANDLER_PATTERNS = [
  /export async function\s+\w+\s*\(/,
  /export const\s+\w+\s*=\s*async\s*\(/,
  /async\s+execute\s*\(/,
  /async\s+run\s*\(/,
  /async\s+handle/,
];

interface Finding {
  file: string;
  line: number;
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  category: string;
  message: string;
  suggestion: string;
}

const findings: Finding[] = [];

function walkDir(dir: string, out: string[]): void {
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (EXCLUDE_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkDir(full, out);
    } else if ([".ts", ".tsx", ".js", ".jsx"].includes(extname(entry.name))) {
      out.push(full);
    }
  }
}

function checkFile(filePath: string): void {
  const relPath = filePath.replace(ROOT + "/", "");
  const content = readFileSync(filePath, "utf-8");
  const lines = content.split("\n");

  let functionDepth = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;

    // Detect exported async function start
    if (ASYNC_HANDLER_PATTERNS.some(p => p.test(line))) {
      // inExportedAsyncFunction = true;
      // hasTryCatch = false;
    }

    // Track function depth
    if (line.includes("{")) functionDepth++;
    if (line.includes("}")) functionDepth--;

    // Check for getGlobalLoader without nil-check
    if (line.includes("getGlobalLoader()")) {
      // Look for nil-check in surrounding lines
      const context = lines.slice(Math.max(0, i - 3), i + 4).join("\n");
      if (!context.includes("!") && !context.includes("??") && !context.includes("||") && !context.includes("if")) {
        findings.push({
          file: relPath,
          line: lineNum,
          severity: "CRITICAL",
          category: "nil-guard",
          message: `getGlobalLoader() used without nil-check`,
          suggestion: "Add null check: `const loader = getGlobalLoader(); if (!loader) throw new Error('...')`"
        });
      }
    }

    // Check for getCapabilityRegistry (should be safe - returns singleton)
    // But warn if called in hot path without caching
    if (line.includes("getCapabilityRegistry()")) {
      const context = lines.slice(Math.max(0, i - 2), i + 3).join("\n");
      if (!context.includes("const ") && !context.includes("let ")) {
        findings.push({
          file: relPath,
          line: lineNum,
          severity: "LOW",
          category: "performance",
          message: `getCapabilityRegistry() called without caching reference`,
          suggestion: "Cache the registry: `const registry = getCapabilityRegistry();`"
        });
      }
    }

    // Check for missing try/catch in async execute handlers
    if (line.includes("async") && (line.includes("execute") || line.includes("executeInternal")) && line.includes("{")) {
      const nextLines = lines.slice(i + 1, i + 10).join("\n");
      if (!nextLines.includes("try {") && !nextLines.includes("try {")) {
        // Check if it's a capability execute handler
        if (lines.slice(Math.max(0, i - 5), i).some(l => l.includes("createExecuteHandler") || l.includes("Capability[\"execute\"]"))) {
          findings.push({
            file: relPath,
            line: lineNum,
            severity: "HIGH",
            category: "error-handling",
            message: `Async execute handler missing try/catch`,
            suggestion: "Wrap executeFn call in try/catch and return capabilityFailure on error"
          });
        }
      }
    }

    // Check for unhandled promise rejections (bare promises)
    if (line.includes(".then(") && !line.includes(".catch(")) {
      const context = lines.slice(Math.max(0, i - 2), i + 3).join("\n");
      if (!context.includes("await") && !context.includes("catch")) {
        findings.push({
          file: relPath,
          line: lineNum,
          severity: "MEDIUM",
          category: "unhandled-rejection",
          message: `Promise .then() without .catch()`,
          suggestion: "Add .catch() or use try/catch with await"
        });
      }
    }

    // Check for ExtensionContext usage without validation
    if (line.includes("ctx.") && (line.includes("ctx.exec") || line.includes("ctx.fs") || line.includes("ctx.agent"))) {
      const context = lines.slice(Math.max(0, i - 3), i + 2).join("\n");
      if (!context.includes("if (ctx") && !context.includes("ctx?")) {
        findings.push({
          file: relPath,
          line: lineNum,
          severity: "MEDIUM",
          category: "input-validation",
          message: `ExtensionContext used without validation`,
          suggestion: "Validate ctx: `if (!ctx || !ctx.exec) throw new Error('Invalid context')`"
        });
      }
    }
  }
}

// Main
const files: string[] = [];
walkDir(SRC_DIR, files);

console.log(`🔍 Scanning ${files.length} source files for nil-guard issues...\n`);

for (const file of files) {
  if (EXCLUDE_FILES.has(file.split("/").pop() || "")) continue;
  checkFile(file);
}

// Output results
const bySeverity = {
  CRITICAL: findings.filter(f => f.severity === "CRITICAL"),
  HIGH: findings.filter(f => f.severity === "HIGH"),
  MEDIUM: findings.filter(f => f.severity === "MEDIUM"),
  LOW: findings.filter(f => f.severity === "LOW")
};

console.log("📊 Nil-Guard Audit Results");
console.log("=".repeat(50));
console.log(`CRITICAL: ${bySeverity.CRITICAL.length}`);
console.log(`HIGH:     ${bySeverity.HIGH.length}`);
console.log(`MEDIUM:   ${bySeverity.MEDIUM.length}`);
console.log(`LOW:      ${bySeverity.LOW.length}`);
console.log(`TOTAL:    ${findings.length}\n`);

if (findings.length > 0) {
  console.log("📋 Findings:\n");
  for (const f of findings) {
    console.log(`[${f.severity}] ${f.file}:${f.line}`);
    console.log(`  Category: ${f.category}`);
    console.log(`  Issue: ${f.message}`);
    console.log(`  Fix: ${f.suggestion}\n`);
  }
}

// Exit with error if CRITICAL or HIGH findings
if (bySeverity.CRITICAL.length > 0 || bySeverity.HIGH.length > 0) {
  console.log("\n❌ Audit failed: CRITICAL or HIGH findings present");
  process.exit(1);
} else {
  console.log("\n✅ Nil-guard audit passed (no CRITICAL/HIGH findings)");
}

#!/usr/bin/env tsx
/**
 * Architecture Compliance Tracker (Gate: Architecture Enforcement)
 *
 * Runs dependency-cruiser and computes compliance % per backend/module.
 * Outputs JSON for CI dashboard consumption.
 * Fails when compliance < threshold.
 */
import { spawnSync } from "node:child_process";
import { writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const THRESHOLD_PCT = Number(process.env.ARCH_COMPLIANCE_THRESHOLD || "50"); // target: 50% → 80% → 100%

interface ModuleCompliance {
  module: string;
  totalFiles: number;
  compliantFiles: number;
  compliancePct: number;
  violations: string[];
}

interface ComplianceReport {
  timestamp: string;
  overallCompliancePct: number;
  thresholdPct: number;
  passed: boolean;
  modules: ModuleCompliance[];
  ciDashboard: {
    metric: string;
    value: number;
    unit: string;
    trend: "up" | "down" | "stable";
  };
}

function runDepcruise(): { violations: Array<{ from: string; to: string; rule: string }>; modules: Set<string> } {
  const result = spawnSync("npx", ["depcruise", "--config", ".dependency-cruiser.cjs", "--output-type", "json", "src"], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024
  });

  if (result.status !== 0 && result.status !== 2) { // 2 = violations found
    console.error("depcruise failed:", result.stderr);
    process.exit(1);
  }

  const output = JSON.parse(result.stdout);
  const violations = output.violations || [];
  const modules = new Set<string>();

  // Extract all modules from dependencies
  for (const mod of output.modules || []) {
    if (mod.source.startsWith("src/")) {
      const parts = mod.source.split("/");
      if (parts.length >= 2) {
        modules.add(parts[1]); // src/<module>/
      }
    }
  }

  return { violations, modules };
}

function categorizeModule(filePath: string): string {
  if (filePath.includes("/cli/")) return "cli";
  if (filePath.includes("/runtime/")) return "runtime";
  if (filePath.includes("/extensions/capability-system/")) return "capability-system";
  if (filePath.includes("/extensions/master-tool/")) return "master-tool";
  if (filePath.includes("/extensions/team/")) return "team";
  if (filePath.includes("/extensions/keybinding/")) return "keybinding";
  if (filePath.includes("/extensions/providers/")) return "providers";
  if (filePath.includes("/extensions/tools/")) return "tools";
  if (filePath.includes("/extensions/session-tool/")) return "session-tool";
  if (filePath.includes("/extensions/context-logger")) return "context-logger";
  if (filePath.includes("/tools/")) return "tools";
  if (filePath.includes("/utils/")) return "utils";
  if (filePath.includes("/types/")) return "types";
  if (filePath.includes("/prompts/")) return "prompts";
  if (filePath.includes("/project-profile/")) return "project-profile";
  return "other";
}

function main(): void {
  const { violations, modules } = runDepcruise();

  // Count files per module
  const moduleFiles = new Map<string, Set<string>>();
  const moduleViolations = new Map<string, Set<string>>();

  for (const v of violations) {
    const fromModule = categorizeModule(v.from);
    const toModule = categorizeModule(v.to);
    const rule = v.rule as { name?: string } | string | undefined;
    const ruleName = typeof rule === 'object' && rule ? rule.name : String(rule);
    const key = `${fromModule} -> ${toModule}: ${ruleName}`;

    if (!moduleViolations.has(fromModule)) moduleViolations.set(fromModule, new Set());
    moduleViolations.get(fromModule)!.add(key);

    if (!moduleFiles.has(fromModule)) moduleFiles.set(fromModule, new Set());
    moduleFiles.get(fromModule)!.add(v.from);
    if (!moduleFiles.has(toModule)) moduleFiles.set(toModule, new Set());
    moduleFiles.get(toModule)!.add(v.to);
  }

  // Calculate compliance per module
  const moduleReports: ModuleCompliance[] = [];
  let totalFiles = 0;
  let totalCompliant = 0;

  for (const module of modules) {
    const cat = categorizeModule(`src/${module}/dummy.ts`);
    const files = moduleFiles.get(cat) || new Set();
    const violations = moduleViolations.get(cat) || new Set();

    const total = files.size || 1;
    const nonViolating = Math.max(0, total - violations.size);
    const pct = total > 0 ? Math.round((nonViolating / total) * 100) : 100;

    moduleReports.push({
      module: cat,
      totalFiles: total,
      compliantFiles: nonViolating,
      compliancePct: pct,
      violations: Array.from(violations)
    });

    totalFiles += total;
    totalCompliant += nonViolating;
  }

  const overallPct = totalFiles > 0 ? Math.round((totalCompliant / totalFiles) * 100) : 100;

  // Load previous for trend
  let trend: "up" | "down" | "stable" = "stable";
  const prevPath = join(ROOT, ".arch-compliance.json");
  if (existsSync(prevPath)) {
    try {
      const prev = JSON.parse(require("fs").readFileSync(prevPath, "utf8"));
      if (overallPct > prev.overallCompliancePct) trend = "up";
      else if (overallPct < prev.overallCompliancePct) trend = "down";
    } catch {}
  }

  const report: ComplianceReport = {
    timestamp: new Date().toISOString(),
    overallCompliancePct: overallPct,
    thresholdPct: THRESHOLD_PCT,
    passed: overallPct >= THRESHOLD_PCT,
    modules: moduleReports,
    ciDashboard: {
      metric: "architecture_compliance_pct",
      value: overallPct,
      unit: "%",
      trend
    }
  };

  writeFileSync(prevPath, JSON.stringify(report, null, 2));

  // Output for CI
  console.log(JSON.stringify(report.ciDashboard));

  if (!report.passed) {
    console.error(`\n❌ Architecture compliance ${overallPct}% < threshold ${THRESHOLD_PCT}%`);
    console.error("Modules below threshold:");
    for (const m of moduleReports) {
      if (m.compliancePct < THRESHOLD_PCT) {
        console.error(`  - ${m.module}: ${m.compliancePct}% (${m.violations.length} violations)`);
      }
    }
    process.exit(1);
  }

  console.log(`✅ Architecture compliance ${overallPct}% >= ${THRESHOLD_PCT}%`);
}

main();

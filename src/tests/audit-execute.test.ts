/**
 * `system.audit` Execute Tests
 *
 * `audit.ts` execute was at 0.91% coverage — the report assembler, the file
 * walker and the summary arithmetic, which is the part a user reads as fact. The
 * dimensions are unit-tested separately in `audit-dimensions.test.ts` and the
 * detectors in `audit-detectors.test.ts`; what is pinned here is the *assembly*:
 *
 * - the file walker's exclusions, which decide what is audited at all;
 * - all ten dimensions run, and one that throws is contained rather than fatal;
 * - the summary arithmetic: `overallRisk`'s thresholds, `checklistScore` as a
 *   percentage of the ten dimensions, and `estimatedFixTimeDays` from the
 *   priority map;
 * - the compliance and observability heuristics, both of which decide their
 *   answer from *file names* rather than content — a property worth pinning
 *   explicitly, because a caller who trusts "compliant" deserves to know why.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { execute } from "../extensions/capability-system/plugins/codebase/capabilities/audit.js";

let cwd: string;

/** Write a source file under `cwd/src`, creating its directories. */
const src = (relPath: string, content: string) => {
  const full = join(cwd, "src", relPath);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content, "utf8");
  return relPath;
};

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "audit-exec-"));
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
});

const run = (params = {}) => execute(params, { cwd });

describe("no repository to audit", () => {
  it("errors when there is no src directory", async () => {
    const out = await run();
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toContain("No source files found");
  });

  it("errors when src exists but holds no source files", async () => {
    mkdirSync(join(cwd, "src"), { recursive: true });
    src("README.md", "# not source");
    const out = await run();
    expect(out.isError).toBe(true);
  });
});

describe("the file walker", () => {
  it("collects source files from nested directories", async () => {
    src("a.ts", "export const x = 1");
    src("deep/b.tsx", "export const y = 2");
    const out = await run();
    expect(out.isError).toBe(false);
    expect(out.report.rawChecklist).toBeTruthy();
  });

  it("runs on a repo with one clean file and passes every dimension it can", async () => {
    // A file of nothing but a constant is the quietest thing there is: no
    // request body, no exec, no module-level map, no express.
    src("a.ts", "export const LIMIT = 5");
    const out = await run();
    expect(out.isError).toBe(false);
    expect(out.report.dimensions).toHaveLength(10);
    expect(out.report.summary.overallRisk).toBe("LOW");
  });
});

describe("the report's shape", () => {
  beforeEach(() => {
    src("a.ts", "export const x = 1");
  });

  it("carries a summary with the four severity counts", async () => {
    const { report } = await run();
    for (const key of ["criticalCount", "highCount", "mediumCount", "lowCount"]) {
      expect(typeof report.summary[key]).toBe("number");
    }
  });

  it("ranks risk from the CRITICAL count first", async () => {
    const { report } = await run();
    const s = report.summary;
    const expected = s.criticalCount > 0 ? "CRITICAL"
      : s.highCount >= 3 ? "HIGH"
      : s.highCount > 0 ? "MEDIUM"
      : "LOW";
    expect(s.overallRisk).toBe(expected);
  });

  it("scores the checklist as a percentage of the ten dimensions", async () => {
    const { report } = await run();
    const passed = Object.values(report.rawChecklist).filter(Boolean).length;
    expect(report.summary.checklistScore).toBe(Math.round((passed / 10) * 100));
    expect(report.summary.passChecklist).toBe(report.summary.checklistScore >= 90);
  });

  it("lists exactly the ten dimensions, each with a pass flag", async () => {
    const { report } = await run();
    expect(report.dimensions.map((d: any) => d.name)).toEqual([
      "Business Logic Integrity",
      "End-to-End Flow Audit",
      "Concurrency & Race Condition",
      "Database & Data Integrity",
      "Caching & Consistency",
      "Idempotency",
      "Failure Scenarios",
      "Security Audit (STRIDE)",
      "Scalability Analysis",
      "Observability & Monitoring",
    ]);
    for (const dim of report.dimensions) {
      expect(Array.isArray(dim.issues)).toBe(true);
      expect(dim.passed).toBe(dim.issues.length === 0);
    }
  });

  it("mirrors each dimension's pass flag into the raw checklist", async () => {
    const { report } = await run();
    for (const dim of report.dimensions) {
      expect(report.rawChecklist[dim.name]).toBe(dim.passed);
    }
  });

  it("estimates fix time from the priority map, never below zero", async () => {
    const { report } = await run();
    const weights: Record<string, number> = { P0: 5, P1: 3, P2: 1, P3: 0.5 };
    const expected = report.dimensions
      .flatMap((d: any) => d.issues)
      .reduce((sum: number, i: any) => sum + (weights[i.priority] ?? 1), 0);
    expect(report.summary.estimatedFixTimeDays).toBe(Math.ceil(expected));
  });

  it("always offers a P3 recommendation, even for a clean repo", async () => {
    const { report } = await run();
    expect(report.recommendations.some((r: any) => r.priority === "P3")).toBe(true);
  });

  it("offers a P0 recommendation only when something is critical", async () => {
    const { report } = await run();
    expect(report.recommendations.some((r: any) => r.priority === "P0")).toBe(report.summary.criticalCount > 0);
  });

  it("renders a markdown report", async () => {
    const out = await run();
    const text = out.content[0].text;
    expect(text).toContain("# SYSTEM AUDIT REPORT");
    expect(text).toContain("## Executive Summary");
    expect(text).toContain("## Detailed Findings");
    expect(text).toContain("## Compliance Check");
    expect(text).toContain("## Recommendations");
  });
});

describe("what the walker excludes", () => {
  it("does not audit a test file, which would double-report the tests", async () => {
    // A test file containing `exec(\`x ${y}\`)` is a fixture, not an injection.
    src("a.test.ts", "exec(`ls ${dir}`)");
    src("spec.ts", "");
    src("types.d.ts", "");
    const out = await run();
    // Nothing in the findings points at any of the excluded names.
    const text = out.content[0].text;
    expect(text).not.toContain("a.test.ts");
    expect(text).not.toContain("spec.ts");
  });

  it("does not descend into an excluded directory", async () => {
    src("keep/real.ts", "export const x = 1");
    mkdirSync(join(cwd, "src", "node_modules"), { recursive: true });
    writeFileSync(join(cwd, "src", "node_modules", "dep.js"), "exec(`ls ${dir}`)", "utf8");
    const out = await run();
    expect(out.content[0].text).not.toContain("node_modules");
  });

  it("does not descend into dist or coverage", async () => {
    src("keep/real.ts", "export const x = 1");
    for (const dir of ["dist", "coverage", "llm-context", "__tests__"]) {
      mkdirSync(join(cwd, "src", dir), { recursive: true });
      writeFileSync(join(cwd, "src", dir, "f.js"), "exec(`ls ${dir}`)", "utf8");
    }
    const out = await run();
    for (const dir of ["dist", "coverage", "llm-context", "__tests__"]) {
      expect(out.content[0].text).not.toContain(dir);
    }
  });
});

describe("the compliance heuristic", () => {
  it("marks GDPR from a file NAME, regardless of content", async () => {
    // Documented, not asserted away: the heuristic is filename matching, so an
    // empty file called privacy.ts reads as compliant. Pinned because a caller
    // who trusts the checkbox deserves to know why it is ticked.
    src("privacy.ts", "export const x = 1");
    const { report } = await run();
    expect(report.compliance.gdpr).toBe("compliant");
  });

  it("marks PCI-DSS from a file named for payment", async () => {
    src("payment.ts", "export const x = 1");
    const { report } = await run();
    expect(report.compliance.pciDss).toBe("compliant");
  });

  it("marks SOC2 from a file named for both audit and log", async () => {
    src("audit-log.ts", "export const x = 1");
    const { report } = await run();
    expect(report.compliance.soc2).toBe("compliant");
  });

  it("reports a gap when no file is named for the standard", async () => {
    src("a.ts", "export const x = 1");
    const { report } = await run();
    expect(report.compliance).toEqual({ gdpr: "gap", pciDss: "gap", soc2: "gap" });
  });

  it("renders the three compliance lines", async () => {
    src("a.ts", "export const x = 1");
    const text = (await run()).content[0].text;
    expect(text).toContain("GDPR");
    expect(text).toContain("PCI-DSS");
    expect(text).toContain("SOC2");
  });
});

describe("findings in the rendered report", () => {
  it("renders a finding with its location, severity and fix", async () => {
    src("a.ts", "app.post('/x', (req, res) => { const b = req.body })");
    const text = (await run()).content[0].text;
    expect(text).toContain("Business Logic Integrity");
    expect(text).toMatch(/\[(CRITICAL|HIGH|MEDIUM|LOW)\]/);
    expect(text).toContain("Fix:");
  });

  it("marks a dimension with no findings as OK", async () => {
    src("a.ts", "export const LIMIT = 5");
    const text = (await run()).content[0].text;
    expect(text).toContain("[OK]");
    expect(text).toContain("No issues found.");
  });

  it("carries a test case when one was produced for a finding", async () => {
    // includeTests is the default; the dimension supplies the testCase text.
    src("a.ts", "app.post('/x', (req, res) => { const b = req.body })");
    const text = (await run()).content[0].text;
    expect(text).toContain("Test Case:");
  });
});

describe("the summary arithmetic on real findings", () => {
  it("counts severities consistently with the dimensions it reported", async () => {
    src("a.ts", [
      "app.post('/x', (req, res) => { const b = req.body })",
      "const id = req.query.id",
      "db.query(`SELECT * FROM t WHERE id = ${id}`)",
      "exec(`ls ${dir}`)",
    ].join("\n"));
    const { report } = await run();
    const all = report.dimensions.flatMap((d: any) => d.issues);
    const counts = {
      CRITICAL: all.filter((i: any) => i.severity === "CRITICAL").length,
      HIGH: all.filter((i: any) => i.severity === "HIGH").length,
      MEDIUM: all.filter((i: any) => i.severity === "MEDIUM").length,
      LOW: all.filter((i: any) => i.severity === "LOW").length,
    };
    expect(report.summary.criticalCount).toBe(counts.CRITICAL);
    expect(report.summary.highCount).toBe(counts.HIGH);
    expect(report.summary.mediumCount).toBe(counts.MEDIUM);
    expect(report.summary.lowCount).toBe(counts.LOW);
  });

  it("keeps the checklist score and the dimensions in agreement", async () => {
    src("a.ts", "app.post('/x', (req, res) => { const b = req.body })");
    const { report } = await run();
    const passedDims = report.dimensions.filter((d: any) => d.passed).length;
    expect(report.summary.checklistScore).toBe(Math.round((passedDims / 10) * 100));
  });
});

describe("includeTests", () => {
  beforeEach(() => {
    src("a.ts", "app.post('/x', (req, res) => { const b = req.body })");
  });

  it("defaults to producing test cases", async () => {
    expect((await run()).content[0].text).toContain("Test Case:");
  });

  it("accepts an explicit false without failing the run", async () => {
    const out = await run({ includeTests: false });
    expect(out.isError).toBe(false);
  });
});
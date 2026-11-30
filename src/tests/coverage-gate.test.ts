import { describe, expect, it } from "vitest";
import { checkCoverage, readThresholds } from "../tools/release/coverage-gate.js";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const CONFIG_WITH_THRESHOLDS = `
export default defineConfig({
  test: {
    coverage: {
      thresholds: {
        global: {
          statements: 80,
          branches: 75,
          functions: 80,
          lines: 80,
        },
      },
    },
  },
});
`;

describe("readThresholds", () => {
  it("extracts every metric from the global block", () => {
    expect(readThresholds(CONFIG_WITH_THRESHOLDS)).toEqual({
      statements: 80,
      branches: 75,
      functions: 80,
      lines: 80,
    });
  });

  it("ignores metrics that are not inside the global block", () => {
    // `perFile` thresholds must not be mistaken for the gate's floor.
    const config = `
      test: {
        coverage: {
          thresholds: {
            perFile: { statements: 99 },
            global: { statements: 80, branches: 80, functions: 80, lines: 80 },
          },
        },
      }
    `;
    expect(readThresholds(config)).toEqual({
      statements: 80,
      branches: 80,
      functions: 80,
      lines: 80,
    });
  });

  it("throws when the config declares no global block", () => {
    expect(() => readThresholds("export default {};")).toThrow(/global/);
  });
});

describe("checkCoverage", () => {
  function writeRoot(summary: unknown, config: string): string {
    const root = mkdtempSync(join(tmpdir(), "rakuta-cov-gate-"));
    mkdirSync(join(root, "coverage"), { recursive: true });
    writeFileSync(join(root, "coverage", "coverage-summary.json"), JSON.stringify(summary));
    writeFileSync(join(root, "vitest.config.ts"), config);
    return root;
  }

  const summaryAt = (values: Record<string, number>) => ({
    total: Object.fromEntries(
      ["statements", "branches", "functions", "lines"].map((metric) => [
        metric,
        { pct: values[metric] ?? 100 },
      ]),
    ),
  });

  it("returns no findings when every metric clears the threshold", () => {
    const root = writeRoot(summaryAt({ statements: 90, branches: 90, functions: 90, lines: 90 }), CONFIG_WITH_THRESHOLDS);
    expect(checkCoverage(root)).toEqual([]);
  });

  it("reports only the metrics that fall short", () => {
    const root = writeRoot(summaryAt({ statements: 60, branches: 60, functions: 95, lines: 95 }), CONFIG_WITH_THRESHOLDS);
    const findings = checkCoverage(root);
    expect(findings.map((f) => f.metric)).toEqual(["statements", "branches"]);
    expect(findings[0]).toMatchObject({ metric: "statements", measured: 60, required: 80 });
  });

  it("uses the threshold from the file, not a hardcoded number", () => {
    // branches floor is 75 in this config, so 76% must pass here even though
    // the repository floor is 80.
    const root = writeRoot(summaryAt({ branches: 76 }), CONFIG_WITH_THRESHOLDS);
    expect(checkCoverage(root)).toEqual([]);
  });

  it("fails loudly when the coverage summary is missing", () => {
    const root = mkdtempSync(join(tmpdir(), "rakuta-cov-gate-"));
    writeFileSync(join(root, "vitest.config.ts"), CONFIG_WITH_THRESHOLDS);
    expect(() => checkCoverage(root)).toThrow(/coverage summary not found/);
  });
});
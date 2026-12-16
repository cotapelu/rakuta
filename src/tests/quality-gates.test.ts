/**
 * Quality gate integrity — what still enforces quality after the
 * 27-gate pipeline removal.
 *
 * HISTORY: this file verified the Makefile-driven 27-gate pipeline
 * (`make all-gates`, 20 gate targets, 9 `npm run *-scan` / `*-check`
 * scripts). That pipeline was removed on 2026-12-16 by explicit
 * instruction, which turned 10 of this file's 13 assertions into gates
 * whose subject no longer exists — X.md §18: a gate that only prints
 * without verifying a real exit code is not a gate.
 *
 * What follows asserts the enforcement that DOES exist today: the
 * `vite.config.ts` Quality Gate (X.md §5 thresholds) and the publish
 * surface.
 *
 * DEBT — recorded, not silently dropped. These release gates now have NO
 * mechanical enforcement: secret scan · compliance check · license scan ·
 * package audit · sign-off · observability check · config validation ·
 * PII scan · mutation check. Revisit trigger: any `npm publish`, or the
 * first release candidate.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import viteConfig from "../../vite.config.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const packageJson = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const rules = viteConfig.lint?.rules ?? {};
const lintOptions = viteConfig.lint?.options ?? {};

/** Severity of a rule entry, normalised across "error" and ["error", ...]. */
function severityOf(entry: unknown): string | undefined {
  if (Array.isArray(entry)) return String(entry[0]);
  return entry === undefined ? undefined : String(entry);
}

describe("quality gate integrity", () => {
  it("enforces at least 80 percent coverage on every metric", () => {
    const thresholds = viteConfig.test?.coverage?.thresholds?.global as
      | Record<string, number>
      | undefined;

    expect(thresholds).toBeDefined();
    for (const metric of ["statements", "branches", "functions", "lines"]) {
      expect(thresholds?.[metric]).toBeGreaterThanOrEqual(80);
    }
  });

  it("runs the suite over sources and integration tests", () => {
    expect(viteConfig.test?.include).toEqual(
      expect.arrayContaining(["src/**/*.test.ts", "tests/**/*.test.ts"]),
    );
  });

  it("gates function size, complexity and nesting at error level", () => {
    expect(severityOf(rules["max-lines-per-function"])).toBe("error");
    expect(severityOf(rules["complexity"])).toBe("error");
    expect(severityOf(rules["max-nested-callbacks"])).toBe("error");
    expect(severityOf(rules["max-lines"])).toBe("error");
  });

  it("gates magic constants and duplicate imports at error level", () => {
    expect(severityOf(rules["no-magic-numbers"])).toBe("error");
    expect(severityOf(rules["no-duplicate-imports"])).toBe("error");
    expect(severityOf(rules["no-duplicates"])).toBe("error");
  });

  it("refuses eval and debugger at error level", () => {
    expect(severityOf(rules["no-eval"])).toBe("error");
    expect(severityOf(rules["no-debugger"])).toBe("error");
  });

  it("lints with type-aware rules enabled", () => {
    expect(lintOptions.typeAware).toBe(true);
    expect(lintOptions.typeCheck).toBe(true);
  });

  it("loads the ESLint plugin namespaces oxlint implements", () => {
    expect(viteConfig.lint?.plugins).toEqual(
      expect.arrayContaining(["typescript", "import", "node"]),
    );
  });

  it("publishes only the runtime artifact", () => {
    expect(packageJson.files).toEqual(["dist", "!dist/**/*.map"]);
  });

  it("does not copy TypeScript sources into the published artifact", () => {
    const buildScript = packageJson.scripts.build as string;

    expect(buildScript).not.toContain('cpx "src/extensions/**/*" dist/extensions');
  });
});
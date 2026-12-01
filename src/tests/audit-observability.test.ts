/**
 * `system.audit` — the Observability Gaps section of the report.
 *
 * `audit.ts` classified observability gaps by `issue.location.includes(...)`,
 * but every issue the Observability dimension emits carries the consolidated
 * location `"multiple files"` — so all three classification branches were dead
 * and the report's Observability Gaps section never rendered (defect #28).
 * The classification must read the issue's own text.
 *
 * One fixture file triggers all three gaps at once: plain `console.log`
 * without JSON (logs), a `server`-named file with no metric keywords
 * (metrics), and `express` with no health/ready/live path (alerts).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { execute } from "../extensions/capability-system/plugins/codebase/capabilities/audit.js";

let cwd: string;

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "audit-obs-"));
});

afterEach(() => {
  try { rmSync(cwd, { recursive: true, force: true }); } catch {}
});

const src = (relPath: string, content: string) => {
  const full = join(cwd, "src", relPath);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content, "utf8");
  return relPath;
};

/** Run the audit and return the markdown report text. */
async function reportText(): Promise<string> {
  const result = await execute({}, { cwd });
  expect(result.isError).toBe(false);
  return result.content[0].text as string;
}

describe("system.audit — Observability Gaps section", () => {
  it("renders the section and names each gap the audit found", async () => {
    src("server.ts", [
      "import express from 'express';",
      "const app = express();",
      "app.get('/', (_req, res) => { console.log('hit'); res.send('ok'); });",
    ].join("\n"));

    const report = await reportText();

    expect(report).toContain("## Observability Gaps");
    expect(report).toContain("- Missing logs:");
    expect(report).toContain("- Missing metrics:");
    expect(report).toContain("- Missing alerts:");
  });

  it("omits the section entirely when the dimension found no gaps", async () => {
    // A file that logs structured JSON, exposes metric keywords, and whose
    // path names a health endpoint — nothing for the dimension to report.
    src("health.ts", [
      "import { logger } from './logger.js';",
      "logger.info(JSON.stringify({ event: 'up' }));",
      "export const http_requests_total = 0;",
    ].join("\n"));

    const report = await reportText();

    expect(report).not.toContain("## Observability Gaps");
  });

  it("keeps the structured-logging and metrics detail fields populated", async () => {
    src("server.ts", [
      "import express from 'express';",
      "const app = express();",
      "app.get('/', (_req, res) => { console.log('hit'); res.send('ok'); });",
    ].join("\n"));

    const result = await execute({}, { cwd });
    // execute returns the structured report alongside the rendered text.
    const observability = (result as any).report.observabilityGaps;

    expect(observability.missingLogs).toHaveLength(1);
    expect(observability.missingMetrics).toHaveLength(1);
    expect(observability.missingAlerts).toHaveLength(1);
  });
});
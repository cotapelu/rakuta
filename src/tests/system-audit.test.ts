/**
 * `system.audit` capability (the lint/type/security shell-out audit).
 *
 * Not to be confused with `codebase.audit` (`plugins/codebase`), which is
 * unit-tested elsewhere. This one had no suite at all — which is how defect
 * #30 survived: it decided "lint FAIL" from a bare-word /error/ grep over
 * vp lint's output, and the summary line of a CLEAN run reads
 * "Found 0 errors and 21 warnings". Detection is now the exit code.
 */

import { describe, expect, it } from "vitest";
import { execute } from "../extensions/capability-system/plugins/system/capabilities/audit.js";

/** A ctx whose exec replays canned command results in order. */
function ctxWith(commands: Record<string, { code: number; stdout?: string; stderr?: string }>) {
  const seen: string[] = [];
  return {
    seen,
    ctx: {
      cwd: "/repo",
      exec: async (command: string, args: string[]) => {
        seen.push(`${command} ${args.join(" ")}`);
        const key = args[0] ?? "";
        const result = commands[key] ?? commands[args.join(" ")] ?? { code: 0 };
        return { code: result.code, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
      },
    },
  };
}

const CLEAN_LINT_OUTPUT = "src/a.ts:1:1: warning eslint(no-console): Unexpected\n\nFound 0 errors and 21 warnings in 283 files";

describe("system.audit — host contract", () => {
  it("errors actionably instead of throwing when ctx.exec is missing", async () => {
    const result = await execute({}, { cwd: "/repo" });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("requires a host context with exec()");
    expect(result.details.error).toBe("missing_ctx_exec");
  });
});

describe("system.audit — check detection (defect #30)", () => {
  it("reports lint PASS for a warning-only run", async () => {
    const { ctx } = ctxWith({
      run: { code: 0, stdout: CLEAN_LINT_OUTPUT },
      audit: { code: 0 },
    });
    const result = await execute({}, ctx);
    expect(result.content[0].text).toContain("Lint: PASS");
    expect(result.content[0].text).not.toContain("Lint errors detected");
  });

  it("reports lint FAIL when the lint command exits non-zero", async () => {
    const { ctx } = ctxWith({
      run: { code: 1, stderr: "src/a.ts: error typescript(no-floating-promises): ..." },
      audit: { code: 0 },
    });
    const result = await execute({}, ctx);
    expect(result.content[0].text).toContain("Lint: FAIL");
  });

  it("reports type-check PASS and FAIL by exit code", async () => {
    const pass = ctxWith({ run: { code: 0, stdout: CLEAN_LINT_OUTPUT }, audit: { code: 0 } });
    const clean = await execute({}, pass.ctx);
    expect(clean.content[0].text).toContain("Type Check: PASS");

    const fail = ctxWith({ run: { code: 1 }, audit: { code: 0 } });
    const dirty = await execute({}, fail.ctx);
    expect(dirty.content[0].text).toContain("Type Check: FAIL");
  });

  it("reports the security audit by npm audit's exit code", async () => {
    const clean = ctxWith({ run: { code: 0, stdout: CLEAN_LINT_OUTPUT }, audit: { code: 0, stdout: "found 0 vulnerabilities" } });
    expect((await execute({}, clean.ctx)).content[0].text).toContain("Security Audit: PASS");

    const vulns = ctxWith({ run: { code: 0, stdout: CLEAN_LINT_OUTPUT }, audit: { code: 1, stdout: "3 high severity vulnerabilities" } });
    const report = (await execute({}, vulns.ctx)).content[0].text;
    expect(report).toContain("Security Audit: FAIL");
    expect(report).toContain("3 high severity vulnerabilities");
  });
});

describe("system.audit — command failures", () => {
  it("treats a thrown exec as a failed check, not a crash", async () => {
    const ctx = {
      cwd: "/repo",
      exec: async () => { throw Object.assign(new Error("spawn npm ENOENT"), { code: 127 }); },
    };
    const result = await execute({}, ctx);
    // A failed check is an error result by design (the report drives a gate).
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Lint: FAIL");
  });

  it("runs exactly lint, check and audit", async () => {
    const { ctx, seen } = ctxWith({ run: { code: 0, stdout: CLEAN_LINT_OUTPUT }, audit: { code: 0 } });
    await execute({}, ctx);
    expect(seen).toEqual(["npm run lint", "npm run check", "npm audit --audit-level=high"]);
  });

  it("is not an error result when every check passes", async () => {
    const { ctx } = ctxWith({ run: { code: 0, stdout: CLEAN_LINT_OUTPUT }, audit: { code: 0 } });
    const result = await execute({}, ctx);
    expect(result.isError).toBe(false);
  });
});
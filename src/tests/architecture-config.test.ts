/**
 * Architecture Gate regression tests (Gate 5 / FULL.md §26.2).
 *
 * Two controls, per FULL.md §28.1 ("rule mới cần positive control (plant
 * violation bị bắt) trước khi tin gate"):
 *
 *   1. NEGATIVE: the real tree passes with zero errors (and, if it ever
 *      doesn't, this test names the rule that fired).
 *   2. POSITIVE: a planted CLI→internals import MUST fail the gate. A gate
 *      that has never caught anything is not a gate — the previous config
 *      crashed on schema-invalid options and had therefore never run at all,
 *      while reporting 255 "violations" of a rule that matched every
 *      intra-module import (dependency-cruiser cannot backreference capture
 *      groups) the moment it did.
 */

import { describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(__dirname, "../..");
const CONFIG = resolve(root, ".dependency-cruiser.cjs");
const DEPCRUISE = resolve(root, "node_modules/.bin/depcruise");

interface CruiseSummary {
  summary: { violations: Array<{ rule: { name: string; severity: string }; from: string; to: string }> };
}

/** Runs the architecture gate against `target`, from `cwd`, with the repo's config. */
function cruise(cwd: string, target: string): { status: number; stderr: string; summary: CruiseSummary["summary"] | null } {
  const result = spawnSync(DEPCRUISE, ["--config", CONFIG, "--output-type", "json", target], {
    cwd,
    encoding: "utf-8",
    maxBuffer: 1 << 28,
  });
  let summary: CruiseSummary["summary"] | null = null;
  try {
    summary = (JSON.parse(result.stdout) as CruiseSummary).summary;
  } catch {
    summary = null; // config invalid / crash — stderr carries the reason
  }
  return { status: result.status ?? 1, stderr: result.stderr, summary };
}

/** Minimal repo skeleton the config expects (tsConfig path resolves from cwd). */
const FIXTURE_TSCONFIG = JSON.stringify(
  {
    compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true },
    include: ["src"],
  },
  null,
  2,
) + "\n";

describe("architecture gate", () => {
  it("NEGATIVE CONTROL: the real tree has zero error-severity violations", () => {
    const { status, summary } = cruise(root, "src");
    expect(summary).not.toBeNull();
    const errors = (summary?.violations ?? []).filter((v) => v.rule.severity === "error");
    expect(errors).toEqual([]);
    expect(status).toBe(0);
  }, 120_000);

  it("POSITIVE CONTROL: a planted cli -> extensions-internals import fails the gate", () => {
    const fixture = mkdtempSync(join(tmpdir(), "arch-gate-"));
    try {
      mkdirSync(join(fixture, "src/cli"), { recursive: true });
      mkdirSync(join(fixture, "src/extensions/widgets"), { recursive: true });
      writeFileSync(join(fixture, "tsconfig.json"), FIXTURE_TSCONFIG);
      writeFileSync(join(fixture, "src/extensions/widgets/internal.ts"), "export const secret = 1;\n");
      writeFileSync(
        join(fixture, "src/cli/index.ts"),
        "import { secret } from '../extensions/widgets/internal.js';\nexport const leak = secret;\n",
      );
      const { summary } = cruise(fixture, "src");
      const names = (summary?.violations ?? []).map((v) => v.rule.name);
      expect(names).toContain("no-cli-to-internals");
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  }, 120_000);

  it("POSITIVE CONTROL: a planted runtime -> cli import fails the gate", () => {
    const fixture = mkdtempSync(join(tmpdir(), "arch-gate-"));
    try {
      mkdirSync(join(fixture, "src/runtime"), { recursive: true });
      mkdirSync(join(fixture, "src/cli"), { recursive: true });
      writeFileSync(join(fixture, "tsconfig.json"), FIXTURE_TSCONFIG);
      writeFileSync(join(fixture, "src/cli/session-store.ts"), "export const store = {};\n");
      writeFileSync(
        join(fixture, "src/runtime/index.ts"),
        "import { store } from '../cli/session-store.js';\nexport const s = store;\n",
      );
      const { summary } = cruise(fixture, "src");
      const names = (summary?.violations ?? []).map((v) => v.rule.name);
      expect(names).toContain("no-runtime-to-cli");
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  }, 120_000);

  it("allows cli -> extensions/index.ts (public barrel)", () => {
    const fixture = mkdtempSync(join(tmpdir(), "arch-gate-"));
    try {
      mkdirSync(join(fixture, "src/cli"), { recursive: true });
      mkdirSync(join(fixture, "src/extensions"), { recursive: true });
      writeFileSync(join(fixture, "tsconfig.json"), FIXTURE_TSCONFIG);
      writeFileSync(join(fixture, "src/extensions/index.ts"), "export const registry = {};\n");
      writeFileSync(
        join(fixture, "src/cli/index.ts"),
        "import { registry } from '../extensions/index.js';\nexport const r = registry;\n",
      );
      const { summary } = cruise(fixture, "src");
      const errors = (summary?.violations ?? []).filter((v) => v.rule.severity === "error");
      expect(errors).toEqual([]);
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  }, 120_000);
});
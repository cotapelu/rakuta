import { describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import {
  CAPABILITY_WORKER_SUBPATH,
  parseInWorker,
  resolveWorkerPath,
  workerCandidates,
  WORKER_FILENAME,
} from "../capabilities/parser-worker.js";

/** The capabilities directory this module lives in, as a POSIX-ish path. */
const CAPABILITIES_DIR = `extensions/capability-system/plugins/codebase/capabilities`;

describe("workerCandidates", () => {
  it("tries the sibling first, because the source tree always resolves there", () => {
    const candidates = workerCandidates("/repo/src/extensions/capability-system/plugins/codebase/capabilities");

    expect(candidates[0]).toBe(
      "/repo/src/extensions/capability-system/plugins/codebase/capabilities/parserWorker.js",
    );
  });

  it("includes the module's own directory for the hoisted dist chunk", () => {
    // vp pack hoists this entry into a shared chunk at the dist/ root, so the
    // worker lives at dist/ + CAPABILITY_WORKER_SUBPATH. The upward walk must
    // therefore start at the module directory itself, not at its parent.
    const candidates = workerCandidates("/pkg/dist");

    expect(candidates[1]).toBe(`/pkg/dist/${CAPABILITIES_DIR}/parserWorker.js`);
  });

  it("keeps walking upward for chunks hoisted deeper than the output root", () => {
    const candidates = workerCandidates("/pkg/dist/nested/chunks");

    expect(candidates).toContain(`/pkg/dist/nested/chunks/${CAPABILITIES_DIR}/parserWorker.js`);
    expect(candidates).toContain(`/pkg/dist/${CAPABILITIES_DIR}/parserWorker.js`);
    expect(candidates).toContain(`/pkg/${CAPABILITIES_DIR}/parserWorker.js`);
    // The walk stops at the last real directory above the filesystem root, so
    // the final candidate is `/pkg/…`, never a bare `/…`.
    expect(candidates.at(-1)).toBe(`/pkg/${CAPABILITIES_DIR}/parserWorker.js`);
  });

  it("honours an explicit worker file name", () => {
    expect(workerCandidates("/pkg/dist", "other-worker.js")[1]).toBe(
      `/pkg/dist/${CAPABILITIES_DIR}/other-worker.js`,
    );
  });

  it("exports the subpath and file name the runtime resolves against", () => {
    expect(CAPABILITY_WORKER_SUBPATH).toBe(CAPABILITIES_DIR);
    expect(WORKER_FILENAME).toBe("parserWorker.js");
  });
});

describe("resolveWorkerPath", () => {
  it("resolves the real worker in the source tree", async () => {
    const resolved = await resolveWorkerPath();
    expect(existsSync(resolved)).toBe(true);
    expect(resolved.endsWith(WORKER_FILENAME)).toBe(true);
  });

  it("throws an actionable error instead of a bare path reference", async () => {
    // A fresh module instance is required: `resolveWorkerPath` caches its first
    // hit for the process lifetime, and the test above primes that cache.
    vi.resetModules();
    const fresh = await import("../capabilities/parser-worker.js");

    await expect(fresh.resolveWorkerPath("definitely-missing-worker.js")).rejects.toThrow(
      /Parser worker not found \(looked for definitely-missing-worker\.js\)/,
    );
    await expect(fresh.resolveWorkerPath("definitely-missing-worker.js")).rejects.toThrow(
      /copy-runtime-assets/,
    );
  });
});

describe("parseInWorker", () => {
  it("parses TypeScript source and reports the AST", async () => {
    const ast = await parseInWorker("export const answer: number = 42;");

    expect(ast.type).toBe("Program");
    expect(ast.errors ?? []).toHaveLength(0);
    expect(ast.body[0]?.type).toBe("ExportNamedDeclaration");
  });

  it("returns an empty program for blank input without invoking the parser", async () => {
    const ast = await parseInWorker("   \n\t ");

    expect(ast).toEqual({ type: "Program", body: [], sourceType: "module", errors: [] });
  });

  it("surfaces a syntax error instead of hanging", async () => {
    // The worker posts `{ error }`; the promise rejects so a caller can never
    // mistake a failed parse for an empty AST.
    await expect(parseInWorker("function broken( {")).rejects.toThrow(
      /content length \d+/,
    );
  });
});
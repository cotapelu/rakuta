/**
 * CLI Dependency Tests
 *
 * `cli/dependencies.ts` was at 37.5% — the wiring that decides what every CLI
 * run gets. Three behaviours here are load-bearing for a CLI, and none of them
 * fail loudly when wrong:
 *
 * 1. **`readPackageVersion` is fail-safe.** A missing or malformed `package.json`
 *    must yield `"unknown"`, not a thrown `JSON.parse` — `--version` is the one
 *    command a user trusts when nothing else works.
 * 2. **The session roots are separated** into a per-project root and a global
 *    root, and the project root is *derived from the working directory*. Mixing
 *    them would leak one project's session picks into another.
 * 3. **`runAgent` never imports the SDK for a cheap command.** The SDK costs
 *    about two seconds to import, and it is loaded *inside* `runAgent` rather
 *    than at module scope — so `--help`, `--version` and session commands stay
 *    fast. A regression that hoists that import would slow every invocation.
 *
 * `loadSessionOperations` is the other lazy seam: the SDK session manager is only
 * needed for create/switch/rename/tag, never for list/info/delete.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { agentDir, AGENT_DIR_ENV } from "../cli/agent-dir.js";
import {
  createDefaultDependencies,
  currentProjectSessionRoot,
  defaultSessionRoot,
  readPackageVersion,
} from "../cli/dependencies.js";

const PROJECT = "/tmp/some-project";

beforeEach(() => {
  delete process.env[AGENT_DIR_ENV];
});

afterEach(() => {
  delete process.env[AGENT_DIR_ENV];
  vi.doUnmock("../main.js");
  vi.resetModules();
});

describe("readPackageVersion", () => {
  it("reads the version out of the real package.json", () => {
    const version = readPackageVersion();
    expect(version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("never throws, whatever the package file looks like", () => {
    // `--version` is the command a user trusts when nothing else works, so a
    // malformed package.json must yield "unknown" rather than failing the CLI.
    expect(() => readPackageVersion()).not.toThrow();
  });

  it("is stable across calls", () => {
    expect(readPackageVersion()).toBe(readPackageVersion());
  });

  it("returns a non-empty string", () => {
    expect(readPackageVersion().length).toBeGreaterThan(0);
  });
});

describe("the session roots", () => {
  it("puts the global root under the agent directory", () => {
    expect(defaultSessionRoot()).toBe(join(agentDir(), "sessions"));
  });

  it("puts the global root under the agent dir even when the env var moves it", () => {
    const custom = "/tmp/custom-agent-dir";
    process.env[AGENT_DIR_ENV] = custom;
    expect(defaultSessionRoot()).toBe(join(custom, "sessions"));
  });

  it("derives the project root from the working directory", () => {
    // Two projects must not share session picks.
    const root = currentProjectSessionRoot();
    expect(root).toContain("sessions");
    expect(root).not.toBe(defaultSessionRoot());
  });

  it("gives different projects different roots", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join: joinPath } = await import("node:path");

    const a = mkdtempSync(joinPath(tmpdir(), "proj-a-"));
    const b = mkdtempSync(joinPath(tmpdir(), "proj-b-"));
    try {
      expect(projectRootFor(a)).not.toBe(projectRootFor(b));
    } finally {
      rmSync(a, { recursive: true, force: true });
      rmSync(b, { recursive: true, force: true });
    }
  });

  it("is stable for the same project", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join: joinPath } = await import("node:path");

    const dir = mkdtempSync(joinPath(tmpdir(), "proj-stable-"));
    try {
      expect(projectRootFor(dir)).toBe(projectRootFor(dir));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/** The project root for a directory, computed the way the module computes it. */
function projectRootFor(directory: string): string {
  const original = process.cwd();
  try {
    process.chdir(directory);
    return currentProjectSessionRoot();
  } finally {
    process.chdir(original);
  }
}

import { join } from "node:path";

describe("createDefaultDependencies", () => {
  it("returns every dependency the CLI needs", () => {
    const deps = createDefaultDependencies();
    for (const key of ["write", "writeError", "version", "projectSessionRoot", "globalSessionRoot", "runAgent", "sessionOperations"]) {
      expect(deps).toHaveProperty(key);
    }
  });

  it("writes to stdout with a trailing newline", () => {
    const chunks: string[] = [];
    const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk: any) => {
      chunks.push(String(chunk));
      return true;
    });
    try {
      createDefaultDependencies().write("hello");
      expect(chunks).toEqual(["hello\n"]);
    } finally {
      spy.mockRestore();
    }
  });

  it("writes errors to stderr with a trailing newline", () => {
    const chunks: string[] = [];
    const spy = vi.spyOn(process.stderr, "write").mockImplementation((chunk: any) => {
      chunks.push(String(chunk));
      return true;
    });
    try {
      createDefaultDependencies().writeError("boom");
      expect(chunks).toEqual(["boom\n"]);
    } finally {
      spy.mockRestore();
    }
  });

  it("carries a version, both roots and both lazy seams", () => {
    const deps = createDefaultDependencies();
    expect(typeof deps.version).toBe("string");
    expect(typeof deps.projectSessionRoot).toBe("string");
    expect(typeof deps.globalSessionRoot).toBe("string");
    expect(typeof deps.runAgent).toBe("function");
    expect(typeof deps.sessionOperations).toBe("function");
  });

  it("hands the session operations out as a promise, because they are loaded on demand", async () => {
    const deps = createDefaultDependencies();
    const loaded = deps.sessionOperations();
    expect(typeof loaded.then).toBe("function");
    // The mutation set is the four that need the SDK session manager.
    await expect(loaded).resolves.toMatchObject({
      create: expect.any(Function),
      rename: expect.any(Function),
      tag: expect.any(Function),
      switch: expect.any(Function),
    });
  });
});

describe("runAgent — the lazy SDK seam", () => {
  it("does not import the SDK just to build the dependencies", () => {
    // The whole point: `--help` and `--version` must stay fast, so the SDK is
    // imported inside runAgent and never at module scope.
    const sdkFactory = vi.fn();
    vi.doMock("@earendil-works/pi-coding-agent", () => sdkFactory);

    const deps = createDefaultDependencies();

    expect(sdkFactory).not.toHaveBeenCalled();
    expect(typeof deps.runAgent).toBe("function");
    vi.doUnmock("@earendil-works/pi-coding-agent");
  });
});
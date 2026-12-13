import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  firstDirWith,
  firstExistingFile,
  holdsMarkdown,
  isDirectory,
} from "../asset-path.js";

/** Build `<root>/<relative...>` and return it. */
function makeDir(root: string, ...relative: string[]): string {
  const dir = join(root, ...relative);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe("isDirectory", () => {
  it("is true for a directory and false for a file", () => {
    const root = mkdtempSync(join(tmpdir(), "asset-path-"));
    try {
      const dir = makeDir(root, "a-dir");
      const file = join(root, "a-file.txt");
      writeFileSync(file, "x");
      expect(isDirectory(dir)).toBe(true);
      expect(isDirectory(file)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("is false for a path that does not exist", () => {
    expect(isDirectory(join(tmpdir(), "rakuta-does-not-exist-xyz"))).toBe(false);
  });
});

describe("firstDirWith", () => {
  it("returns the first existing candidate, skipping the missing ones", () => {
    const root = mkdtempSync(join(tmpdir(), "asset-path-"));
    try {
      // The default probe wants a directory a loader can actually read from.
      const present = makeDir(root, "dist", "extensions", "tools");
      writeFileSync(join(present, "analyze-code.md"), "# skill");
      const found = firstDirWith([
        join(root, "skills"),
        join(root, "skill-reader", "skills"),
        present,
      ]);
      expect(found).toBe(present);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("returns undefined when no candidate exists", () => {
    const root = mkdtempSync(join(tmpdir(), "asset-path-"));
    try {
      expect(firstDirWith([join(root, "nope"), join(root, "nope2")])).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("respects a probe that requires a marker file", () => {
    const root = mkdtempSync(join(tmpdir(), "asset-path-"));
    try {
      const empty = makeDir(root, "empty");
      const marked = makeDir(root, "marked");
      writeFileSync(join(marked, "manifest.json"), "{}");
      const found = firstDirWith([empty, marked], (entries) => entries.includes("manifest.json"));
      expect(found).toBe(marked);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("skips a candidate the probe rejects", () => {
    const root = mkdtempSync(join(tmpdir(), "asset-path-"));
    try {
      const empty = makeDir(root, "empty");
      const found = firstDirWith([empty], () => false);
      expect(found).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("firstExistingFile", () => {
  it("returns the first candidate that is an existing file", () => {
    const root = mkdtempSync(join(tmpdir(), "asset-path-"));
    try {
      const present = join(root, "worker", "child-worker.js");
      mkdirSync(join(root, "worker"), { recursive: true });
      writeFileSync(present, "// worker");
      expect(firstExistingFile([join(root, "worker.js"), present])).toBe(present);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("does not treat a directory as a file", () => {
    const root = mkdtempSync(join(tmpdir(), "asset-path-"));
    try {
      const dir = makeDir(root, "as-dir");
      expect(firstExistingFile([dir])).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("holdsMarkdown", () => {
  it("is true only when a .md entry is present", () => {
    expect(holdsMarkdown(["a.md"])).toBe(true);
    expect(holdsMarkdown(["a.ts", "b.json"])).toBe(false);
    expect(holdsMarkdown([])).toBe(false);
  });
});
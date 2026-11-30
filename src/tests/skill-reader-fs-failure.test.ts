/**
 * `read_skill` failure paths that need a filesystem to produce.
 *
 * These three errors only happen when the skills directory is not the bundled
 * one: it does not exist, it is not a directory, or reading it fails. Mocking
 * `fs/promises` per test with `spyOn` cannot work — the module namespace is
 * sealed — so the whole module is mocked here and this file stays separate from
 * the tool-level tests that need the real filesystem.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("fs/promises", () => ({
  stat: vi.fn(),
  readdir: vi.fn(),
  readFile: vi.fn(),
  default: { stat: vi.fn(), readdir: vi.fn(), readFile: vi.fn() },
}));

const fs = await import("fs/promises");

/** Load the module fresh so it picks up the mock above. */
async function load() {
  vi.resetModules();
  return import("../extensions/tools/skill-reader/read-skill.js");
}

beforeEach(() => { vi.clearAllMocks(); });

describe("read_skill — filesystem failures", () => {
  it("names the directory when stat() fails", async () => {
    (fs.stat as any).mockRejectedValue(Object.assign(new Error("ENOENT"), { code: "ENOENT" }));
    const mod = await load();
    const result = await mod.executeLoadSkill({ skill: undefined });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Cannot access skills directory");
    expect(result.stderr).toContain("skills");
  });

  it("reports when the path is not a directory", async () => {
    (fs.stat as any).mockResolvedValue({ isDirectory: () => false });
    const mod = await load();
    const result = await mod.executeLoadSkill({ skill: undefined });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Skills directory not found");
  });

  it("says so plainly when the directory holds no skill files", async () => {
    (fs.stat as any).mockResolvedValue({ isDirectory: () => true });
    (fs.readdir as any).mockResolvedValue(["readme.txt", "notes.json"]);
    const mod = await load();
    const result = await mod.executeLoadSkill({ skill: undefined });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("No skill templates found");
  });

  it("surfaces a read error rather than returning an empty success", async () => {
    (fs.stat as any).mockResolvedValue({ isDirectory: () => true });
    (fs.readdir as any).mockResolvedValue(["broken.md"]);
    (fs.readFile as any).mockRejectedValue(Object.assign(new Error("EACCES"), { code: "EACCES" }));
    const mod = await load();
    const result = await mod.executeLoadSkill({ skill: "broken" });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("EACCES");
  });
});
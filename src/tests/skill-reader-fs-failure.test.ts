/**
 * `read_skill` failure paths that need a filesystem to produce.
 *
 * These three errors only happen when the skills directory is not the bundled
 * one: it does not exist, it is not a directory, or reading it fails.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock fs/promises at module level using vi.hoisted so mock fns persist
// across resetModules() calls in load().
const mockStat = vi.hoisted(() => vi.fn());
const mockReaddir = vi.hoisted(() => vi.fn());
const mockReadFile = vi.hoisted(() => vi.fn());

vi.mock("fs/promises", () => ({
  stat: mockStat,
  readdir: mockReaddir,
  readFile: mockReadFile,
  default: { stat: mockStat, readdir: mockReaddir, readFile: mockReadFile },
}));

/** Load the module fresh so it picks up the mock above. */
async function load() {
  vi.resetModules();
  return import("../extensions/tools/skill-reader/read-skill.js");
}

beforeEach(() => {});

describe("read_skill — filesystem failures", () => {
  it("names the directory when stat() fails", async () => {
    mockStat.mockRejectedValue(Object.assign(new Error("ENOENT"), { code: "ENOENT" }));
    const mod = await load();
    const result = await mod.executeLoadSkill({ skill: undefined });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Cannot access skills directory");
    expect(result.stderr).toContain("skills");
  });

  it("reports when the path is not a directory", async () => {
    mockStat.mockResolvedValue({ isDirectory: () => false });
    const mod = await load();
    const result = await mod.executeLoadSkill({ skill: undefined });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Skills directory not found");
  });

  it("says so plainly when the directory holds no skill files", async () => {
    mockStat.mockResolvedValue({ isDirectory: () => true });
    mockReaddir.mockResolvedValue(["readme.txt", "notes.json"]);
    const mod = await load();
    const result = await mod.executeLoadSkill({ skill: undefined });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("No skill templates found");
  });

  it("surfaces a read error rather than returning an empty success", async () => {
    mockStat.mockResolvedValue({ isDirectory: () => true });
    mockReaddir.mockResolvedValue(["broken.md"]);
    mockReadFile.mockImplementation(() => { throw new Error("EACCES"); });
    const mod = await load();
    const result = await mod.executeLoadSkill({ skill: "broken" });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("EACCES");
  });
});

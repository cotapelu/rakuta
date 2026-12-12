import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findSession, listSessions, deleteSession, projectSessionRoot } from "../cli/session-store.js";

function sessionRoot(): string {
  return mkdtempSync(join(tmpdir(), "jf-session-store-cov-"));
}

function writeTranscript(root: string, id: string, lines: string[]): string {
  mkdirSync(root, { recursive: true });
  const filePath = join(root, `2026-01-01T00-00-00-000Z_${id}.jsonl`);
  writeFileSync(filePath, `${lines.join("\n")}\n`, "utf8");
  return filePath;
}

describe("session store coverage", () => {
  let root: string;
  beforeEach(() => {
    root = sessionRoot();
  });
  afterEach(() => {
    try { rmSync(root, { recursive: true, force: true }); } catch {}
  });

  it("deleteSession returns false when session not found", () => {
    const id = "019f2866-29df-705f-8ec9-0f30cc6b5469";
    writeTranscript(root, id, [
      JSON.stringify({ type: "session", version: 3, id, timestamp: "2026-01-01T00:00:00.000Z", cwd: root }),
    ]);
    const result = deleteSession([root], "non-existent-id");
    expect(result).toBe(false);
  });

  it("deleteSession returns true and deletes file when session found", () => {
    const id = "019f2866-29df-705f-8ec9-0f30cc6b546a";
    writeTranscript(root, id, [
      JSON.stringify({ type: "session", version: 3, id, timestamp: "2026-01-01T00:00:00.000Z", cwd: root }),
    ]);
    const result = deleteSession([root], id);
    expect(result).toBe(true);
  });

  it("projectSessionRoot encodes special characters in cwd", () => {
    const agentDir = "/home/user/.pi";
    const cwd = "/home/user/project:with/special\\chars";
    const result = projectSessionRoot(agentDir, cwd);
    expect(result).toContain("project-with-special-chars");
    expect(result).not.toContain(":");
    expect(result).not.toContain("\\");
  });

  it("projectSessionRoot handles root path", () => {
    const agentDir = "/home/user/.pi";
    const cwd = "/";
    const result = projectSessionRoot(agentDir, cwd);
    expect(result).toBe("/home/user/.pi/sessions/----");
  });

  it("projectSessionRoot handles relative paths", () => {
    const agentDir = "/home/user/.pi";
    const cwd = "./project";
    const result = projectSessionRoot(agentDir, cwd);
    expect(result).toContain("project");
  });

  it("findSession returns undefined for empty roots", () => {
    const result = findSession([], "any-id");
    expect(result).toBeUndefined();
  });

  it("findSession returns session when multiple roots have matching id", () => {
    const root2 = sessionRoot();
    const id = "019f2866-29df-705f-8ec9-0f30cc6b546e";
    writeTranscript(root, id, [
      JSON.stringify({ type: "session", version: 3, id, timestamp: "2026-01-01T00:00:00.000Z", cwd: root }),
    ]);
    writeTranscript(root2, "other-id", [
      JSON.stringify({ type: "session", version: 3, id: "other-id", timestamp: "2026-01-01T00:00:00.000Z", cwd: root2 }),
    ]);
    try {
      const found = findSession([root, root2], id);
      expect(found?.id).toBe(id);
    } finally {
      try { rmSync(root2, { recursive: true, force: true }); } catch {}
    }
  });



  it("listSessions returns empty array for non-existent root", () => {
    const result = listSessions(["/non/existent/path"]);
    expect(result).toEqual([]);
  });

  it("listSessions sorts by timestamp descending", () => {
    const id1 = "019f2866-29df-705f-8ec9-0f30cc6b5461";
    const id2 = "019f2866-29df-705f-8ec9-0f30cc6b5462";
    writeTranscript(root, id1, [
      JSON.stringify({ type: "session", version: 3, id: id1, timestamp: "2026-01-01T00:00:00.000Z", cwd: root }),
    ]);
    writeTranscript(root, id2, [
      JSON.stringify({ type: "session", version: 3, id: id2, timestamp: "2026-01-02T00:00:00.000Z", cwd: root }),
    ]);
    const listed = listSessions([root]);
    expect(listed[0]?.id).toBe(id2); // newer first
    expect(listed[1]?.id).toBe(id1);
  });

  it("findSession prefers exact id match over prefix", () => {
    const id1 = "019f2866-29df-705f-8ec9-0f30cc6b5463";
    const id2 = "019f2866-29df-705f-8ec9-0f30cc6b5463-extra";
    writeTranscript(root, id1, [
      JSON.stringify({ type: "session", version: 3, id: id1, timestamp: "2026-01-01T00:00:00.000Z", cwd: root }),
    ]);
    writeTranscript(root, id2, [
      JSON.stringify({ type: "session", version: 3, id: id2, timestamp: "2026-01-01T00:00:00.000Z", cwd: root }),
    ]);
    const found = findSession([root], id1);
    expect(found?.id).toBe(id1);
  });
});


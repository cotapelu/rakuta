/**
 * CLI Session-Resolution Tests
 *
 * `resolveSessionFile` is the last uncovered surface in `cli/dependencies.ts`
 * (45.83%), and it is the seam where `--session` turns a user's argument into a
 * file path. Nothing about it fails loudly: a wrong resolution silently resumes
 * the *wrong* session, or `undefined` silently starts a fresh one, both of which
 * look exactly like the command working.
 *
 * It is private, so it is driven through the only public door that uses it —
 * `runAgent` with `{ session: ... }`, capturing the `sessionFile` the runtime is
 * handed.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sessionFileSeen = vi.hoisted(() => ({ value: undefined as string | undefined }));

/** Capture the createRuntime options instead of importing the real SDK. */
vi.mock("../main.js", () => ({
  createRuntime: vi.fn(async (options: { sessionFile?: string }) => {
    sessionFileSeen.value = options.sessionFile;
    return { runtime: true };
  }),
}));

/** A fake SDK: print mode is never reached because stdout is not a TTY. */
vi.mock("@earendil-works/pi-coding-agent", () => ({
  InteractiveMode: class {
    constructor(_runtime: unknown, _options: unknown) {}
    async run() { return 0; }
  },
  runPrintMode: vi.fn(async () => 10),
}));

const { runAgent } = await import("../cli/dependencies.js");

let dir: string;

beforeEach(() => {
  sessionFileSeen.value = undefined;
  dir = mkdtempSync(join(tmpdir(), "cli-session-"));
  mkdirSync(join(dir, "a.jsonl"), { recursive: true });
  writeFileSync(join(dir, "b.jsonl"), "{}\n", "utf8");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const run = (session?: string) => runAgent({ session } as any, undefined);

describe("what a session argument may be", () => {
  it("resolves no session file when no session is given", async () => {
    await run(undefined);
    expect(sessionFileSeen.value).toBeUndefined();
  });

  it("resolves an absolute path", async () => {
    await run(dir);
    expect(sessionFileSeen.value).toBe(dir);
  });

  it("treats a relative path as a real path, not an id", async () => {
    // A slash means the user typed a path, so it is never an id.
    await run("relative/dir");
    expect(sessionFileSeen.value).toBeUndefined();
  });

  it("resolves a path that does not exist to undefined", async () => {
    await run("/definitely/not/here");
    expect(sessionFileSeen.value).toBeUndefined();
  });

  it("accepts a '.jsonl' path", async () => {
    const file = join(dir, "direct.jsonl");
    writeFileSync(file, "{}\n", "utf8");
    await run(file);
    expect(sessionFileSeen.value).toBe(file);
  });

  it("treats a non-jsonl extension as a path, not an id", async () => {
    await run("some-other-thing");
    expect(sessionFileSeen.value).toBeUndefined();
  });

  it("resolves a plain id by looking in the session roots", async () => {
    const id = "abc12345-1234-1234-1234-123456789abc";
    const root = defaultSessionRoot();
    mkdirSync(root, { recursive: true });
    const file = join(root, `${id}.jsonl`);
    // The transcript's first line is its header, and it must declare
    // `type: "session"` or the file is not a session at all.
    writeFileSync(file, JSON.stringify({ type: "session", id, title: "T" }) + "\n", "utf8");
    try {
      await run(id);
      expect(sessionFileSeen.value).toBe(file);
    } finally {
      rmSync(file, { force: true });
    }
  });
});

import { defaultSessionRoot } from "../cli/dependencies.js";

describe("the empty session root", () => {
  it("resolves an unknown id to undefined", async () => {
    // No session matches anywhere, so the CLI starts a fresh session rather
    // than resuming something the user did not mean.
    await run("no-such-session-id");
    expect(sessionFileSeen.value).toBeUndefined();
  });

  it("resolves a blank session to undefined", async () => {
    await run("");
    expect(sessionFileSeen.value).toBeUndefined();
  });

  it("resolves a whitespace-only session to undefined", async () => {
    await run("   ");
    expect(sessionFileSeen.value).toBeUndefined();
  });
});
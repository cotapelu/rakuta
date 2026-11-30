/**
 * Command-Injection Tests for `computer-use`
 *
 * Every executor here shells out. `ls`, `find` and `grep` take their argument as
 * an argv element, so a metacharacter is just a literal. `read` builds a shell
 * command string, and it used to interpolate the model-supplied path into it
 * with no quoting — `cat '${path}'`, with a path of
 * `a'; rm -rf /; echo 'b` produced three independent commands. The vendor copy
 * escaped the quote; this copy did not.
 */

import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { executeFind, executeRead } from "../extensions/tools/sub-tools/computer-use.js";

/** A ctx whose `exec` records the command and runs real bash, so an injection would actually fire. */
function recordingCwd(cwd: string) {
  const calls: Array<{ command: string; args: string[] }> = [];
  return {
    calls,
    ctx: {
      exec: async (command: string, args: string[], _opts?: unknown) => {
        calls.push({ command, args });
        const { spawnSync } = await import("node:child_process");
        const result = spawnSync(command, args, {
          cwd,
          encoding: "utf8",
          shell: false,
        });
        return {
          stdout: result.stdout ?? "",
          stderr: result.stderr ?? "",
          code: result.status ?? 1,
          killed: result.signal !== null,
        };
      },
    },
  };
}

describe("executeRead — the injection the unescaped path allowed", () => {
  it("does not execute a command embedded in the path", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cu-inj-"));
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "a.txt"), "line1\nline2\n", "utf8");
      const marker = join(dir, "owned");

      const { ctx, calls } = recordingCwd(dir);
      await executeRead(
        { path: `a.txt'; touch '${marker}'; echo '` },
        dir,
        undefined,
        ctx,
      );

      // The command string is a single `cat` whose argument is one fully-quoted
      // string, so the embedded quotes are escaped and the payload stays inside
      // the argument. `args[0]` is bash's `-c`, so the script is `args[1]`.
      expect(calls[0].command).toBe("bash");
      expect(calls[0].args[0]).toBe("-c");
      const command = calls[0].args[1];
      expect(command.startsWith("cat '")).toBe(true);
      expect(command).toContain("'\\''");

      // The escaped quote is a POSIX-legal "end quote, literal quote, reopen
      // quote" run, so bash reads the payload as ONE argument. The reliable
      // proof is that the injected command did not execute.
      const fs = await import("node:fs");
      expect(fs.existsSync(marker)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("still reads the requested file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cu-ok-"));
    try {
      writeFileSync(join(dir, "a.txt"), "alpha\nbeta\n", "utf8");
      const { ctx } = recordingCwd(dir);
      const result = await executeRead({ path: "a.txt" }, dir, undefined, ctx);
      expect(result.isError).toBe(false);
      expect(result.content[0].text).toContain("alpha");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("applies a numeric offset and limit", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cu-range-"));
    try {
      writeFileSync(join(dir, "a.txt"), "1\n2\n3\n", "utf8");
      const { ctx, calls } = recordingCwd(dir);
      // `tail -n +2` starts at line 2, `head -n 2` takes two lines.
      const result = await executeRead({ path: "a.txt", offset: 2, limit: 2 }, dir, undefined, ctx);
      expect(result.isError).toBe(false);
      expect(result.content[0].text.trim().split("\n")).toEqual(["2", "3"]);
      expect(calls[0].args.join(" ")).toContain("tail -n +2");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("drops an offset that is not a positive integer instead of shelling it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cu-offset-"));
    try {
      writeFileSync(join(dir, "a.txt"), "x\n", "utf8");
      const { ctx, calls } = recordingCwd(dir);
      const result = await executeRead(
        { path: "a.txt", offset: "1; touch /tmp/cu-offset-pwned" },
        dir,
        undefined,
        ctx,
      );
      expect(result.isError).toBe(false);
      // The injected string never reaches the command.
      expect(calls[0].args.join(" ")).not.toContain("touch");
      expect(calls[0].args.join(" ")).not.toContain("tail");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("executeFind — pattern validation", () => {
  it("accepts a plain glob pattern", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cu-find-ok-"));
    try {
      writeFileSync(join(dir, "a.ts"), "", "utf8");
      const { ctx } = recordingCwd(dir);
      const result = await executeFind({ pattern: "*.ts" }, dir, undefined, ctx);
      expect(result.isError).toBe(false);
      expect(result.content[0].text).toContain("a.ts");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses a pattern carrying shell metacharacters", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cu-find-bad-"));
    try {
      const { ctx, calls } = recordingCwd(dir);
      for (const pattern of ["*.ts; rm -rf /", "$(whoami)", "`id`", "a|b", "a&b", "a>b"]) {
        const result = await executeFind({ pattern }, dir, undefined, ctx);
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain("invalid pattern");
      }
      // No command was ever spawned for the rejected patterns.
      expect(calls).toHaveLength(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses an empty pattern", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cu-find-empty-"));
    try {
      const { ctx } = recordingCwd(dir);
      const result = await executeFind({ pattern: "" }, dir, undefined, ctx);
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("invalid pattern");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
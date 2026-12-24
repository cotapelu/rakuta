/**
 * Security & Concurrency Gap-Closure Tests
 *
 * Three vendor ports where the src copy was missing a safety mechanism, not a
 * feature. All three fail in the direction that cannot be observed from the happy
 * path:
 *
 * 1. **`resolveSecurePath` without symlink resolution** — a symlink inside the
 *    working directory that points outside it still passed a lexical
 *    `startsWith(cwd)` check, so `link/passwd` read `/etc/passwd`. Fixed by
 *    comparing `realpathSync` results, and by using `sep` instead of a
 *    hardcoded `/` (which also silently broke on Windows).
 * 2. **`Mutex` with no timeout** — a holder that never released wedged the mutex
 *    for the life of the process, and with it every agent sharing the workspace.
 *    Fixed with a lock-timeout and a force-release timer.
 * 3. **Auto-compaction with no cooldown or re-entrancy guard** — an agent that
 *    stays above 85% for twenty turns compacts twenty times, each compaction a
 *    full transcript rewrite plus a model call.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { resolveSecurePath, resolveSecurePaths } from "../extensions/tools/utils/path-security.js";
import { Mutex } from "../extensions/utils/mutex.js";

// ---------------------------------------------------------------------------
// resolveSecurePath
// ---------------------------------------------------------------------------

describe("resolveSecurePath — lexical containment", () => {
  let cwd: string;
  let outside: string;

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "sec-cwd-"));
    outside = mkdtempSync(join(tmpdir(), "sec-out-"));
    writeFileSync(join(cwd, "inside.ts"), "export const x = 1;", "utf8");
    writeFileSync(join(outside, "secret.ts"), "SECRET", "utf8");
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });

  it("accepts a file inside the working directory", () => {
    expect(resolveSecurePath(cwd, "inside.ts")).toBe(join(cwd, "inside.ts"));
    expect(resolveSecurePath(cwd, "./inside.ts")).toBe(join(cwd, "inside.ts"));
  });

  it("refuses a parent-directory escape", () => {
    expect(() => resolveSecurePath(cwd, "../secret.ts")).toThrow(/outside working directory|parent directory/);
    expect(() => resolveSecurePath(cwd, "../../etc/passwd")).toThrow();
  });

  it("refuses an absolute path outside the working directory", () => {
    expect(() => resolveSecurePath(cwd, outside)).toThrow(/outside working directory/);
  });

  it("refuses an empty or non-string path", () => {
    expect(() => resolveSecurePath(cwd, "")).toThrow(/must be a non-empty string/);
    expect(() => resolveSecurePath(cwd, null as unknown as string)).toThrow(/must be a non-empty string/);
    expect(() => resolveSecurePath(cwd, 42 as unknown as string)).toThrow(/must be a non-empty string/);
  });

  it("allows a nested path that stays inside", () => {
    mkdirSync(join(cwd, "src"), { recursive: true });
    writeFileSync(join(cwd, "src", "a.ts"), "x", "utf8");
    expect(resolveSecurePath(cwd, "src/a.ts")).toBe(join(cwd, "src", "a.ts"));
  });
});

describe("resolveSecurePath — symlink traversal", () => {
  let cwd: string;
  let outside: string;

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "link-cwd-"));
    outside = mkdtempSync(join(tmpdir(), "link-out-"));
    writeFileSync(join(outside, "secret.ts"), "SECRET", "utf8");
    // A symlink inside the working directory that points outside it. The
    // lexical path still starts with the cwd, so the containment check must be
    // made against the canonicalised path.
    symlinkSync(outside, join(cwd, "escape"));
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });

  it("refuses a read that escapes through a symlinked directory", () => {
    expect(() => resolveSecurePath(cwd, "escape/secret.ts")).toThrow(/outside working directory/);
  });

  it("refuses the symlink itself, which resolves outside", () => {
    expect(() => resolveSecurePath(cwd, "escape")).toThrow(/outside working directory/);
  });

  it("refuses a write to a new file under a symlinked directory", () => {
    // Even though the file does not exist yet, the parent is canonicalised.
    expect(() => resolveSecurePath(cwd, "escape/new-file.ts")).toThrow(/outside working directory/);
  });

  it("still accepts a real directory next to the symlink", () => {
    mkdirSync(join(cwd, "real"), { recursive: true });
    writeFileSync(join(cwd, "real", "ok.ts"), "x", "utf8");
    expect(resolveSecurePath(cwd, "real/ok.ts")).toBe(join(cwd, "real", "ok.ts"));
  });

  it("covers a symlinked working directory itself", () => {
    // If the cwd IS a symlink, the real cwd is the target; a file inside it is
    // still inside, and the comparison uses the canonicalised cwd.
    const linked = mkdtempSync(join(tmpdir(), "link-target-"));
    writeFileSync(join(linked, "inner.ts"), "x", "utf8");
    try {
      const pointer = mkdtempSync(join(tmpdir(), "link-pointer-"));
      rmSync(pointer, { recursive: true, force: true });
      symlinkSync(linked, pointer);
      const resolved = resolveSecurePath(pointer, "inner.ts");
      expect(resolved).toBe(join(pointer, "inner.ts"));
    } finally {
      rmSync(linked, { recursive: true, force: true });
    }
  });
});

describe("resolveSecurePaths", () => {
  it("resolves a list, and fails the whole call on one bad path", () => {
    const cwd = mkdtempSync(join(tmpdir(), "multi-"));
    writeFileSync(join(cwd, "a.ts"), "x", "utf8");
    writeFileSync(join(cwd, "b.ts"), "y", "utf8");
    try {
      expect(resolveSecurePaths(cwd, ["a.ts", "b.ts"])).toEqual([
        join(cwd, "a.ts"),
        join(cwd, "b.ts"),
      ]);
      expect(() => resolveSecurePaths(cwd, ["a.ts", "../escape.ts"])).toThrow();
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// Mutex
// ---------------------------------------------------------------------------

describe("Mutex — serialisation", () => {
  it("grants an unlocked mutex immediately", async () => {
    const mutex = new Mutex();
    const release = await mutex.lock();
    expect(typeof release).toBe("function");
    release();
  });

  it("serialises concurrent holders", async () => {
    const mutex = new Mutex();
    const order: number[] = [];
    const first = await mutex.lock();
    const pending = (async () => {
      const second = await mutex.lock();
      order.push(2);
      second();
    })();
    order.push(1);
    first();
    await pending;
    expect(order).toEqual([1, 2]);
  });

  it("hands the queue to the next waiter on release", async () => {
    const mutex = new Mutex();
    const release = await mutex.lock();
    let released = false;
    const waiting = (async () => {
      const next = await mutex.lock();
      released = true;
      next();
    })();
    await Promise.resolve();
    expect(released).toBe(false);
    release();
    await waiting;
    expect(released).toBe(true);
  });

  it("is reusable after a full acquire/release cycle", async () => {
    const mutex = new Mutex();
    for (let i = 0; i < 3; i += 1) {
      const release = await mutex.lock();
      release();
    }
    const release = await mutex.lock();
    release();
  });
});

describe("Mutex — the timeout that prevents a permanent wedge", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("rejects a waiter that waits longer than the timeout", async () => {
    const mutex = new Mutex();
    const held = await mutex.lock();

    const waiting = mutex.lock(1000).then(
      () => "granted",
      (error: Error) => `rejected: ${error.message}`
    );
    await vi.advanceTimersByTimeAsync(1500);
    expect(await waiting).toBe("rejected: Mutex lock timeout");
    held();
  });

  it("still grants a waiter that arrives inside the timeout", async () => {
    const mutex = new Mutex();
    const held = await mutex.lock();
    const waiting = mutex.lock(1000);

    await vi.advanceTimersByTimeAsync(200);
    held();

    const release = await waiting;
    release();
  });

  it("force-releases the lock when a holder never releases it", async () => {
    // Without this, a holder that throws outside its finally would wedge the
    // mutex for the process lifetime, and with it every agent sharing the
    // workspace.
    const mutex = new Mutex();
    const held = await mutex.lock(1000);

    // A waiter already queued before the force-release fires gets the lock.
    const next = mutex.lock();
    await vi.advanceTimersByTimeAsync(1500);

    const release = await next;
    expect(typeof release).toBe("function");
    release();
    // The original holder's release is still a sane no-op, not a crash.
    expect(held()).toBeUndefined();
  });

  it("drops a timed-out waiter from the queue so it is not granted later", async () => {
    const mutex = new Mutex();
    const held = await mutex.lock();

    const timedOut = mutex.lock(500).then(
      () => "granted",
      (error: Error) => error.message
    );
    await vi.advanceTimersByTimeAsync(600);
    expect(await timedOut).toBe("Mutex lock timeout");

    // A third waiter that arrived in time must be the one that gets it next.
    const granted = mutex.lock(5000);
    held();
    const release = await granted;
    release();
  });
});

// ---------------------------------------------------------------------------
// Auto-compaction
// ---------------------------------------------------------------------------

describe("auto-compaction at 85%", () => {
  /** Build the factory with a real fs-observable ctx, driven by a fake clock. */
  async function load() {
    vi.resetModules();
    const mod = await import("../extensions/hooks/auto-compact-85.js");
    return mod.default;
  }

  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.resetModules(); });

  it("compacts once when usage crosses the threshold", async () => {
    const factory = await load();
    let compacted = 0;
    const api: any = { on: (_e: string, fn: any) => fn({}, { getContextUsage: () => ({ percent: 90 }), compact: () => { compacted += 1 } }) };
    factory(api);
    expect(compacted).toBe(1);
  });

  it("does NOT compact again on the next turn inside the cooldown", async () => {
    const factory = await load();
    let compacted = 0;
    const ctx: any = { getContextUsage: () => ({ percent: 90 }), compact: () => { compacted += 1 } };
    const handlers: any[] = [];
    const api: any = { on: (_e: string, fn: any) => handlers.push(fn) };
    factory(api);

    // Twenty turns, all above the threshold, all inside five minutes.
    for (let i = 0; i < 20; i += 1) {
      handlers.forEach((fn) => fn({}, ctx));
      await vi.advanceTimersByTimeAsync(1000);
    }
    // Without a cooldown that would be twenty full transcript rewrites.
    expect(compacted).toBe(1);
  });

  it("compacts again once the cooldown has elapsed", async () => {
    const factory = await load();
    let compacted = 0;
    const ctx: any = { getContextUsage: () => ({ percent: 90 }), compact: () => { compacted += 1 } };
    const handlers: any[] = [];
    const api: any = { on: (_e: string, fn: any) => handlers.push(fn) };
    factory(api);

    handlers.forEach((fn) => fn({}, ctx));
    expect(compacted).toBe(1);
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000 + 1000);
    handlers.forEach((fn) => fn({}, ctx));
    expect(compacted).toBe(2);
  });

  it("does not compact below the threshold", async () => {
    const factory = await load();
    let compacted = 0;
    const api: any = { on: (_e: string, fn: any) => fn({}, { getContextUsage: () => ({ percent: 50 }), compact: () => { compacted += 1 } }) };
    factory(api);
    expect(compacted).toBe(0);
  });

  it("treats a missing usage reading as no compaction", async () => {
    const factory = await load();
    let compacted = 0;
    const api: any = { on: (_e: string, fn: any) => fn({}, { getContextUsage: () => undefined, compact: () => { compacted += 1 } }) };
    factory(api);
    expect(compacted).toBe(0);
  });

  it("returns undefined for extension discovery (extension factories are void)", async () => {
    const factory = await load();
    expect(factory({ on: () => {} } as any)).toBeUndefined();
  });
});
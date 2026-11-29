/**
 * Transport Stream Machinery Tests
 *
 * `transport.ts` was at 42% lines / 27.58% functions: the four pure classifiers
 * were tested in `ofm-transport.test.ts`, but the machinery that actually moves
 * a stream was not. That machinery is where the two worst failures live:
 *
 * - **A wedged turn that never ends.** The idle watchdog's deadline is reset
 *   only by a chunk carrying a `data:` line, so a gateway pinging keepalive
 *   comments cannot hold a token-less turn open forever.
 * - **A watchdog that reports success.** The watchdog must reject *before* it
 *   cancels the reader: `cancel()` resolves the pending `reader.read()` with
 *   `{done:true}`, and `Promise.race` would then settle the timeout as a normal
 *   end of stream — the error never reaching the turn. That ordering is the
 *   whole point of the code and it is pinned first here.
 *
 * `readHead`/`replayStream`/`readRemainder` are the sniff-then-replay path that
 * keeps a *mislabelled* SSE response streaming instead of buffering it to its
 * end before the first token, which is pinned next.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  readHead,
  readRemainder,
  replayStream,
  SNIFF_BYTES,
  transportCause,
  withIdleTimeout,
} from "../extensions/providers/ofm-provider/transport.js";

const encode = (text: string) => new TextEncoder().encode(text);

/** A stream that emits `chunks` (a delay apart) and then closes. */
function emitting(chunks: string[], gapMs = 0) {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (index >= chunks.length) { controller.close(); return; }
      if (gapMs > 0) await new Promise((r) => setTimeout(r, gapMs));
      controller.enqueue(encode(chunks[index]));
      index += 1;
    },
  });
}

/** Read a stream to its end, returning the decoded text. */
async function textOf(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let out = "";
  for (;;) {
    const row = await reader.read();
    if (row.done === true) break;
    out += decoder.decode(row.value, { stream: true });
  }
  return out + decoder.decode();
}


describe("withIdleTimeout — the watchdog's pass-through", () => {
  it("returns the same stream when the watchdog is off", async () => {
    const body = emitting(["a"]);
    // ms <= 0 disables it, so the caller can pass the stream straight through.
    expect(withIdleTimeout(body, 0)).toBe(body);
    expect(withIdleTimeout(body, -1)).toBe(body);
  });

  it("returns null and untouched when there is no body", () => {
    expect(withIdleTimeout(null, 1000)).toBeNull();
    expect(withIdleTimeout(undefined, 1000)).toBeUndefined();
  });

  it("passes a normal stream through unchanged", async () => {
    const guarded = withIdleTimeout(emitting(["data: one\n\n", "data: two\n\n"]), 1000)!;
    await expect(textOf(guarded)).resolves.toBe("data: one\n\ndata: two\n\n");
  });
});

describe("withIdleTimeout — the watchdog reporting success", () => {
  it("ERRORS a stream that sends nothing, rather than ending it", async () => {
    // Pinned first, because this is the finding the code comments warn about:
    // a normal end-of-stream where an idle timeout was meant is a silent
    // wedged turn reported as success.
    const stalled = new ReadableStream<Uint8Array>({ start() {} });
    const guarded = withIdleTimeout(stalled, 60)!;
    const read = guarded.getReader().read();
    const settled = read.then(
      () => "resolved",
      (error: any) => `rejected: ${error.message}`
    );
    expect(await settled).toMatch(/rejected: upstream stream went idle/);
  });

  it("resets the deadline on a data frame, so a slow stream survives", async () => {
    // Real timers with small values: each data frame arrives well inside the
    // 60ms window, so the deadline is pushed forward every time. If the reset
    // were broken, the stream would error at the first window.
    const frames = Array.from({ length: 5 }, (_, i) => `data: ${i}\n\n`);
    const guarded = withIdleTimeout(emitting(frames, 20), 60)!;
    const text = await textOf(guarded);
    expect(text).toContain("data: 0");
    expect(text).toContain("data: 4");
  });

  it("does NOT let a keepalive comment hold a wedged turn open", async () => {
    // The same cadence, but comment lines only: nothing resets the deadline, so
    // the turn is cut. This is the distinction the whole watchdog exists for.
    const pings = Array.from({ length: 8 }, () => ": ping\n");
    const guarded = withIdleTimeout(emitting(pings, 20), 60)!;
    await expect(textOf(guarded)).rejects.toThrow(/went idle/);
  });
});

describe("readHead", () => {
  it("reads the head and leaves the reader for the rest", async () => {
    const head = await readHead(emitting(["{json}]", "more"]));
    expect(head.text).toContain("{json}]");
    expect(head.chunks.length).toBeGreaterThan(0);
    expect(head.reader).toBeTruthy();
  });

  it("stops as soon as the head says SSE, so a live stream is not buffered", async () => {
    // The whole point: a mislabelled SSE response must stream, not buffer.
    const head = await readHead(emitting(["data: {\"a\":1}\n\n", "data: more\n\n", "data: more\n\n"]));
    expect(head.done).toBe(false);
    // The head holds only what was needed to classify, not the whole body.
    expect(head.text).toContain("data:");
    expect(head.chunks.length).toBeLessThan(3);
  });

  it("reports done when the body ended inside the head", async () => {
    const head = await readHead(emitting(["complete"]));
    expect(head.done).toBe(true);
  });

  it("honours an already-aborted signal", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(readHead(emitting(["x"]), SNIFF_BYTES, { signal: controller.signal })).rejects.toThrow(/aborted/i);
  });

  it("errors rather than hanging when the head deadline passes", async () => {
    const stalled = new ReadableStream<Uint8Array>({ start() {} });
    await expect(readHead(stalled, SNIFF_BYTES, { timeoutMs: 30 })).rejects.toThrow(/no bytes before its head deadline/);
  });

  it("stops at the byte limit", async () => {
    const head = await readHead(emitting(["a".repeat(50), "b".repeat(50), "c".repeat(50)]), 60);
    const size = head.chunks.reduce((sum, c) => sum + c.byteLength, 0);
    expect(size).toBeLessThanOrEqual(60 + 50);
  });
});

describe("replayStream", () => {
  it("stitches the buffered head in front of the still-live reader", async () => {
    const head = await readHead(emitting(["head-one\n", "rest-a\n", "rest-b\n"]), 5);
    const replayed = replayStream(head);
    const text = await textOf(replayed);
    expect(text).toContain("head-one");
    expect(text).toContain("rest-a");
    expect(text).toContain("rest-b");
  });

  it("closes a stream whose head already reached the end", async () => {
    const head = await readHead(emitting(["only"]));
    expect(head.done).toBe(true);
    expect(await textOf(replayStream(head))).toBe("only");
  });

  it("propagates a cancel to the reader that follows the head", async () => {
    let cancelled = false;
    const head = {
      chunks: [encode("head\n")],
      done: false,
      decoder: new TextDecoder(),
      reader: { read: async () => new Promise(() => {}), cancel: async () => { cancelled = true } },
    };
    const replayed = replayStream(head);
    await replayed.cancel("consumer went away");
    expect(cancelled).toBe(true);
  });
});

describe("readRemainder", () => {
  it("finishes a body whose head was only part of it", async () => {
    const head = await readHead(emitting(["part-one", "part-two", "part-three"]), 8);
    const text = await readRemainder(head);
    expect(text).toContain("part-one");
    expect(text).toContain("part-three");
  });

  it("returns just the head when the body already ended", async () => {
    const head = await readHead(emitting(["whole"]));
    expect(await readRemainder(head)).toBe("whole");
  });

  it("continues the head decoder, so a character split over the boundary still decodes", async () => {
    // A multi-byte character split across two chunks must not become a replacement char.
    const bytes = new TextEncoder().encode("héllo wörld");
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 1));
        controller.enqueue(bytes.slice(1));
        controller.close();
      },
    });
    const head = await readHead(body, 4);
    expect(await readRemainder(head)).toBe("héllo wörld");
  });
});

describe("transportCause", () => {
  it("walks the cause chain to the socket fact", async () => {
    const error = Object.assign(new Error("fetch failed"), {
      cause: Object.assign(new Error("connect ECONNREFUSED 1.2.3.4:443"), { code: "ECONNREFUSED" }),
    });
    expect(transportCause(error)).toContain("ECONNREFUSED");
  });

  it("walks several links deep", () => {
    const error = { cause: { cause: { code: "ENOTFOUND", message: "getaddrinfo ENOTFOUND opencode.ai" } } };
    expect(transportCause(error)).toContain("ENOTFOUND");
  });

  it("returns an empty string when the chain names nothing", () => {
    expect(transportCause(new Error("fetch failed"))).toBe("");
    expect(transportCause({})).toBe("");
    expect(transportCause(null)).toBe("");
  });

  it("does not repeat the same fact twice", () => {
    const error = {
      cause: { message: "ECONNRESET", code: "ECONNRESET" },
    };
    // The dedupe is on the fact string, so one message + code pair yields one.
    expect(transportCause(error)).toBe(" — ECONNRESET");
  });

  it("combines a message and a code it does not already contain", () => {
    const error = { cause: { message: "socket hang up", code: "ECONNRESET" } };
    expect(transportCause(error)).toBe(" — socket hang up (ECONNRESET)");
  });
});
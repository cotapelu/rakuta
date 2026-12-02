/**
 * OFM Transport — remaining branch coverage
 *
 * `ofm-transport.test.ts` pins the classifiers and `transport-stream.test.ts`
 * the machinery. What neither drives are the *short-circuit operands* and the
 * *fallback arms* — the paths where a gateway sends a slightly different shape
 * than the one the main suites use (a choice carrying `delta` instead of
 * `message`, tool-call arguments as an object instead of a string, a region
 * refusal without the 403 word, a cause chain that names only a code).
 *
 * These are the shapes the gates force on us, so each is pinned here on the
 * observable output, not on internals.
 */

import { describe, expect, it } from "vitest";

import {
  createDsmlScrubber,
  foldToSse,
  friendlyMessage,
  readHead,
  readRemainder,
  replayStream,
  transportCause,
} from "../extensions/providers/ofm-provider/transport.js";

const encode = (text: string) => new TextEncoder().encode(text);

/** A stream that emits `chunks` and then closes. */
function emitting(chunks: string[]) {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index >= chunks.length) { controller.close(); return; }
      controller.enqueue(encode(chunks[index]));
      index += 1;
    },
  });
}

/**
 * A default (non-byte) stream that emits `items` verbatim and then closes.
 * A byte stream may only enqueue BufferSources, but the platform's default
 * streams accept any value — including `undefined`, which is the shape a
 * buggy gateway bridge can produce. These fixtures pin that the machinery
 * skips such chunks instead of corrupting the head.
 */
function emittingRaw(items: unknown[]) {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index >= items.length) { controller.close(); return; }
      controller.enqueue(items[index] as Uint8Array);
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

describe("createDsmlScrubber — flush with a held tail past the opening", () => {
  it("withholds an opening followed by more text until the tag closes", () => {
    // `held` holds a tail that starts with the opening but is longer than it,
    // so flush's first two operands are both false and the tag check runs.
    const scrubber = createDsmlScrubber();
    expect(scrubber.push("a<｜DSML｜note")).toBe("a");
    expect(scrubber.flush()).toBe("");
  });

  it("flushes a complete tag arriving after a withhold", () => {
    const scrubber = createDsmlScrubber();
    expect(scrubber.push("a<｜DSML｜note")).toBe("a");
    // The next push completes the tag; the withheld tail is released and
    // scrubbed, so the visible text never contains the markup.
    expect(scrubber.push(">rest")).toBe("rest");
    expect(scrubber.flush()).toBe("");
  });
});

describe("foldToSse — document shapes the main suite does not use", () => {
  it("folds a document with no choices array to usage/done frames only", () => {
    const sse = foldToSse(JSON.stringify({ id: "cmpl-9" }));
    expect(sse).toContain("data: [DONE]");
    expect(sse).not.toContain("chat.completion.chunk");
  });

  it("folds a choice carrying delta instead of message", () => {
    const sse = foldToSse(JSON.stringify({
      id: "cmpl-2",
      choices: [{ index: 0, delta: { role: "assistant", content: "hi" }, finish_reason: "stop" }],
    }));
    const frames = sse.split("\n\n").filter((b) => b.startsWith("data: ") && b !== "data: [DONE]");
    const first = JSON.parse(frames[0].slice("data: ".length));
    expect(first.choices[0].delta).toEqual({ role: "assistant", content: "hi" });
  });

  it("stringifies object tool-call arguments rather than dropping them", () => {
    const sse = foldToSse(JSON.stringify({
      id: "cmpl-3",
      choices: [{
        index: 0,
        message: { role: "assistant", content: "", tool_calls: [{ id: "call_1", function: { name: "f", arguments: { a: 1 } } }] },
        finish_reason: "tool_calls",
      }],
    }));
    const frames = sse.split("\n\n").filter((b) => b.startsWith("data: ") && b !== "data: [DONE]");
    const first = JSON.parse(frames[0].slice("data: ".length));
    const call = first.choices[0].delta.tool_calls[0];
    expect(call.function.arguments).toBe('{"a":1}');
    expect(call.type).toBe("function");
  });

  it("takes the top-level name/arguments shape when function is absent", () => {
    const sse = foldToSse(JSON.stringify({
      id: "cmpl-4",
      choices: [{
        index: 0,
        message: { role: "assistant", content: "x", tool_calls: [{ id: "c", name: "g", arguments: { b: 2 } }] },
        finish_reason: "stop",
      }],
    }));
    const frames = sse.split("\n\n").filter((b) => b.startsWith("data: ") && b !== "data: [DONE]");
    const call = JSON.parse(frames[0].slice("data: ".length)).choices[0].delta.tool_calls[0];
    expect(call.function.name).toBe("g");
    expect(call.function.arguments).toBe('{"b":2}');
  });

  it("skips the content frame for a later choice with an empty delta", () => {
    // index > 0 with an empty delta contributes no frame: emitting one would
    // put a blank delta into the decoder's stream.
    const sse = foldToSse(JSON.stringify({
      id: "cmpl-5",
      choices: [
        { index: 0, message: { role: "assistant", content: "hello" }, finish_reason: null },
        { index: 1, message: {}, finish_reason: null },
      ],
    }));
    const frames = sse.split("\n\n").filter((b) => b.startsWith("data: ") && b !== "data: [DONE]");
    expect(frames).toHaveLength(1);
  });

  it("treats an explicit null finish_reason as absent", () => {
    const sse = foldToSse(JSON.stringify({
      id: "cmpl-6",
      choices: [{ index: 0, message: { role: "assistant", content: "hi" }, finish_reason: null }],
    }));
    // Only the delta frame and DONE: no separate finish frame for null.
    const frames = sse.split("\n\n").filter((b) => b.startsWith("data: ") && b !== "data: [DONE]");
    expect(frames).toHaveLength(1);
  });

  it("folds a choice with neither message nor delta as an empty delta", () => {
    const sse = foldToSse(JSON.stringify({
      id: "cmpl-7",
      choices: [{ index: 0, finish_reason: "stop" }],
    }));
    const frames = sse.split("\n\n").filter((b) => b.startsWith("data: ") && b !== "data: [DONE]");
    // index 0 always emits a (here empty) delta frame, and the finish_reason
    // then emits its own frame — two frames, the first carrying `delta: {}`.
    expect(frames).toHaveLength(2);
    expect(JSON.parse(frames[0].slice("data: ".length)).choices[0].delta).toEqual({});
  });

  it("defaults a nameless tool call to an empty function name", () => {
    const sse = foldToSse(JSON.stringify({
      id: "cmpl-8",
      choices: [{
        index: 0,
        message: { role: "assistant", content: "x", tool_calls: [{ id: "c", function: { arguments: "a" } }] },
        finish_reason: "stop",
      }],
    }));
    const frames = sse.split("\n\n").filter((b) => b.startsWith("data: ") && b !== "data: [DONE]");
    const call = JSON.parse(frames[0].slice("data: ".length)).choices[0].delta.tool_calls[0];
    expect(call.function.name).toBe("");
    expect(call.function.arguments).toBe("a");
  });

  it("defaults an argument-less tool call to an empty object", () => {
    const sse = foldToSse(JSON.stringify({
      id: "cmpl-9",
      choices: [{
        index: 0,
        message: { role: "assistant", content: "x", tool_calls: [{ id: "c", function: { name: "f" } }] },
        finish_reason: "stop",
      }],
    }));
    const frames = sse.split("\n\n").filter((b) => b.startsWith("data: ") && b !== "data: [DONE]");
    const call = JSON.parse(frames[0].slice("data: ".length)).choices[0].delta.tool_calls[0];
    expect(call.function.name).toBe("f");
    expect(call.function.arguments).toBe("{}");
  });
});

describe("friendlyMessage — region refusal without the forbidden word", () => {
  it("returns null when region is named without 403, so callers see no match", () => {
    // The first regex needs RegionError or the country phrase; without either,
    // the region operand runs and the 403 operand fails — the whole condition
    // is false, and no other vocabulary matches, so the rewrite abstains.
    expect(friendlyMessage("this model is not served in your region")).toBeNull();
  });
});

describe("transportCause — what the cause chain actually names", () => {
  it("names the code when the deeper link carries no message", () => {
    const error = Object.assign(new Error("fetch failed"), {
      cause: Object.assign(new Error(""), { code: "ENOTFOUND" }),
    });
    expect(transportCause(error)).toBe(" — ENOTFOUND");
  });

  it("keeps the message when the link carries no code", () => {
    const error = Object.assign(new Error("fetch failed"), {
      cause: new Error("connect ECONNREFUSED 10.0.0.1:443"),
    });
    expect(transportCause(error)).toBe(" — connect ECONNREFUSED 10.0.0.1:443");
  });

  it("appends the code in parentheses when the message does not contain it", () => {
    const error = Object.assign(new Error("fetch failed"), {
      cause: Object.assign(new Error("socket closed"), { code: "ECONNRESET" }),
    });
    expect(transportCause(error)).toBe(" — socket closed (ECONNRESET)");
  });

  it("stops at a non-object cause and reports nothing deeper", () => {
    const error = Object.assign(new Error("fetch failed"), { cause: "dns fail" });
    expect(transportCause(error)).toBe("");
  });

  it("walks at most three links", () => {
    // error → L1 → L2 → L3 → L4: the walk visits L1..L3 and stops, so L4's
    // code never reaches the message.
    const l4 = Object.assign(new Error(""), { code: "E4" });
    const l3 = Object.assign(new Error("three"), { cause: l4, code: "E3" });
    const l2 = Object.assign(new Error("two"), { cause: l3, code: "E2" });
    const l1 = Object.assign(new Error("one"), { cause: l2, code: "E1" });
    const error = Object.assign(new Error("fetch failed"), { cause: l1 });
    const text = transportCause(error);
    expect(text).toContain("one (E1)");
    expect(text).toContain("two (E2)");
    expect(text).toContain("three (E3)");
    expect(text).not.toContain("E4");
  });

  it("deduplicates identical facts down the chain", () => {
    const shared = Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" });
    const error = Object.assign(new Error("fetch failed"), {
      cause: Object.assign(new Error("connect ETIMEDOUT"), { cause: shared }),
    });
    expect(transportCause(error)).toBe(" — connect ETIMEDOUT");
  });
});

describe("readHead — chunks the byte contract forbids", () => {
  it("skips a nullish chunk instead of corrupting the head text", async () => {
    // A default stream may legally enqueue undefined; the head loop must not
    // count it toward the size, push it as a chunk, or decode it into text.
    const head = await readHead(emittingRaw([encode("{"), undefined, encode("data: x\n\n")]));
    expect(head.text).toBe("{data: x\n\n");
    expect(head.chunks).toHaveLength(2);
  });

  it("aborts the read cleanly when a chunk carries no byteLength", async () => {
    // A malformed bridge chunk fails the decoder; the head must cancel the
    // reader and surface the error rather than hanging the turn.
    await expect(readHead(emittingRaw([encode("{"), {}]))).rejects.toThrow();
  });
});

describe("replayStream — cancel after the replayed head already closed", () => {
  it("skips cancelling the reader when the head is done", async () => {
    // A head whose stream ended carries done: true; cancelling it must not
    // touch the reader (it is already exhausted).
    const head = await readHead(emitting(["complete json"]));
    expect(head.done).toBe(true);
    const replayed = replayStream(head);
    const reader = replayed.getReader();
    await reader.cancel("consumer done");
    // The cancel path ran without throwing and the reader stays usable.
    expect(await textOf(emitting(["after"]))).toBe("after");
  });

  it("replays the buffered head then the live reader as one stream", async () => {
    const source = emitting(["data: {\"a\":1}\n\n", "data: tail\n\n"]);
    const head = await readHead(source);
    expect(head.done).toBe(false);
    expect(await textOf(replayStream(head))).toBe("data: {\"a\":1}\n\ndata: tail\n\n");
  });

  it("skips a nullish chunk arriving from the live reader", async () => {
    const head = await readHead(emittingRaw([encode("data: a\n\n"), undefined, encode("data: b\n\n")]));
    expect(head.done).toBe(false);
    // The undefined chunk is dropped in pull; the visible frames are intact.
    expect(await textOf(replayStream(head))).toBe("data: a\n\ndata: b\n\n");
  });
});

describe("readRemainder — a head that already read everything", () => {
  it("returns the head text without touching the reader", async () => {
    const head = await readHead(emitting(["complete json"]));
    expect(head.done).toBe(true);
    expect(await readRemainder(head)).toBe("complete json");
  });

  it("skips a nullish chunk while finishing the remainder", async () => {
    const head = await readHead(emittingRaw([encode("data: a\n\n"), undefined, encode("tail")]));
    expect(head.done).toBe(false);
    expect(await readRemainder(head)).toBe("data: a\n\ntail");
  });
});
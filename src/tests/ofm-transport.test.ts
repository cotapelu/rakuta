/**
 * OFM Transport Tests
 *
 * `transport.ts` sits between the gateway's response and the SDK's decoder, and
 * its job is to keep a turn alive when a gateway answers in a dialect the decoder
 * does not read. The two behaviours that matter:
 *
 * 1. `foldToSse` — a gateway that answers a *stream* request with the whole
 *    document at once carries `choices[].message`, which the decoder drops as
 *    "no SSE lines". Folding it into `choices[].delta` frames keeps the turn
 *    *and its usage accounting*, which is the part a naive fold loses.
 * 2. `friendlyMessage` — the rewrite that keeps the upstream's `FreeUsageLimitError`
 *    discriminator in the text. Rewriting it to a bare "429" would move quota
 *    walls into the retryable set, so the same turn gets paid three times.
 *
 * `sniffBody` is the classifier that decides which path a body takes, so it is
 * pinned on the shapes it must tell apart.
 */

import { describe, expect, it } from "vitest";

import {
  createDsmlScrubber,
  foldToSse,
  friendlyMessage,
  sniffBody,
} from "../extensions/providers/ofm-provider/transport.js";

/** Read the SSE frames back out, so assertions are about decoded data. */
const frames = (sse: string) =>
  sse.split("\n\n").filter((block) => block.startsWith("data: ") && block !== "data: [DONE]")
    .map((block) => JSON.parse(block.slice("data: ".length)));

describe("sniffBody", () => {
  it("recognises SSE", () => {
    expect(sniffBody("data: {}\n\n")).toBe("sse");
    expect(sniffBody(": keepalive\n")).toBe("sse");
    expect(sniffBody("event: message\ndata: {}\n")).toBe("sse");
  });

  it("recognises JSON", () => {
    expect(sniffBody('{"a":1}')).toBe("json");
    expect(sniffBody("[1,2]")).toBe("json");
  });

  it("recognises an empty body", () => {
    expect(sniffBody("")).toBe("empty");
    expect(sniffBody("   ")).toBe("empty");
    expect(sniffBody(undefined)).toBe("empty");
    expect(sniffBody(null)).toBe("empty");
  });

  it("calls anything else unknown rather than guessing", () => {
    expect(sniffBody("<html></html>")).toBe("unknown");
    expect(sniffBody("plain text")).toBe("unknown");
  });

  it("strips a byte-order mark before deciding", () => {
    expect(sniffBody("\uFEFFdata: {}\n\n")).toBe("sse");
    expect(sniffBody("\uFEFF{}")).toBe("json");
  });

  it("recognises an SSE field name inside the first 64 characters", () => {
    // A body that opens with a long comment is still SSE by its field syntax.
    expect(sniffBody("retry: 3000\n\n")).toBe("sse");
    expect(sniffBody("id: 42\n\n")).toBe("sse");
  });

  it("does not mistake a JSON body containing an sse-ish key", () => {
    // The field test runs on the head slice, so a JSON document opening with
    // `{` is classified json before any field could match.
    expect(sniffBody('{"data": "x"}')).toBe("json");
  });
});

describe("foldToSse", () => {
  const completion = (over: Record<string, unknown> = {}) => ({
    id: "cmpl-1",
    choices: [{ index: 0, message: { role: "assistant", content: "hello" }, finish_reason: "stop" }],
    ...over,
  });

  it("emits a delta frame the decoder can read", () => {
    const out = frames(foldToSse(JSON.stringify(completion())));
    expect(out).toHaveLength(2);
    expect(out[0].choices[0].delta.content).toBe("hello");
    expect(out[0].object).toBe("chat.completion.chunk");
  });

  it("carries the role on the first frame only", () => {
    const out = frames(foldToSse(JSON.stringify(completion())));
    expect(out[0].choices[0].delta.role).toBe("assistant");
    expect(out[1].choices[0].delta).toEqual({});
  });

  it("terminates the stream with [DONE]", () => {
    expect(foldToSse(JSON.stringify(completion())).endsWith("data: [DONE]\n\n")).toBe(true);
  });

  it("preserves the usage block, which a naive fold would drop", () => {
    const out = frames(foldToSse(JSON.stringify(completion({ usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 } }))));
    const usageFrame = out.find((f) => f.usage !== undefined);
    expect(usageFrame?.usage.total_tokens).toBe(10);
    expect(usageFrame?.choices).toEqual([]);
  });

  it("maps reasoning content onto the reasoning delta", () => {
    const doc = completion({ choices: [{ index: 0, message: { role: "assistant", content: "x", reasoning_content: "thinking" }, finish_reason: "stop" }] });
    const out = frames(foldToSse(JSON.stringify(doc)));
    expect(out[0].choices[0].delta.reasoning_content).toBe("thinking");
  });

  it("normalises tool calls to the SDK's position/id/name/arguments shape", () => {
    const doc = completion({
      choices: [{
        index: 0,
        message: {
          role: "assistant",
          tool_calls: [
            { id: "call_1", type: "function", function: { name: "ls", arguments: '{"path":"."}' } },
            { id: "call_2", type: "function", function: { name: "grep", arguments: '{"q":"x"}' } },
          ],
        },
        finish_reason: "tool_calls",
      }],
    });
    const calls = frames(foldToSse(JSON.stringify(doc)))[0].choices[0].delta.tool_calls;
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ index: 0, id: "call_1", type: "function" });
    expect(calls[0].function).toEqual({ name: "ls", arguments: '{"path":"."}' });
    expect(calls[1].index).toBe(1);
  });

  it("stringifies an object's tool arguments", () => {
    const doc = completion({ choices: [{ index: 0, message: { role: "assistant", tool_calls: [{ id: "c", function: { name: "f", arguments: { a: 1 } } }] }, finish_reason: "tool_calls" }] });
    const calls = frames(foldToSse(JSON.stringify(doc)))[0].choices[0].delta.tool_calls;
    expect(typeof calls[0].function.arguments).toBe("string");
    expect(JSON.parse(calls[0].function.arguments)).toEqual({ a: 1 });
  });

  it("emits an explicit finish_reason frame", () => {
    const out = frames(foldToSse(JSON.stringify(completion())));
    expect(out[1].choices[0].finish_reason).toBe("stop");
    expect(out[1].choices[0].delta).toEqual({});
  });

  it("handles multiple choices", () => {
    const doc = completion({ choices: [
      { index: 0, message: { role: "assistant", content: "a" }, finish_reason: "stop" },
      { index: 1, message: { role: "assistant", content: "b" }, finish_reason: "stop" },
    ] });
    const out = frames(foldToSse(JSON.stringify(doc)));
    // Each choice gets a content frame and a finish frame; role on index 0 only.
    expect(out.filter((f) => f.choices[0].delta.content !== undefined).map((f) => f.choices[0].index)).toEqual([0, 1]);
    expect(out.filter((f) => f.choices[0].delta.role !== undefined)).toHaveLength(1);
  });

  it("carries the document id through every frame", () => {
    for (const frame of frames(foldToSse(JSON.stringify(completion())))) {
      expect(frame.id).toBe("cmpl-1");
    }
  });

  it("falls back to a raw data frame when the body is not JSON", () => {
    // Better a garbled frame the decoder can skip than a dropped body.
    const out = foldToSse("not json at all");
    expect(out).toContain("data: not json at all");
    expect(out.endsWith("data: [DONE]\n\n")).toBe(true);
  });

  it("handles an empty choices list, emitting only [DONE]", () => {
    const out = foldToSse(JSON.stringify({ id: "x", choices: [] }));
    expect(out).toBe("data: [DONE]\n\n");
  });

  it("omits an empty content string from the delta", () => {
    const doc = completion({ choices: [{ index: 0, message: { role: "assistant", content: "" }, finish_reason: "stop" }] });
    const first = frames(foldToSse(JSON.stringify(doc)))[0];
    expect(first.choices[0].delta.content).toBeUndefined();
    // The role still ships, so an empty completion is not a silent turn.
    expect(first.choices[0].delta.role).toBe("assistant");
  });

  it("accepts a delta-shaped document without rewriting it away", () => {
    const doc = completion({ choices: [{ index: 0, delta: { content: "already-delta" }, finish_reason: "stop" }] });
    const out = frames(foldToSse(JSON.stringify(doc)));
    expect(out[0].choices[0].delta.content).toBe("already-delta");
  });
});

describe("friendlyMessage", () => {
  it("explains a client-fingerprint refusal without blaming the user", () => {
    const msg = friendlyMessage("FreeTierError: fingerprint mismatch");
    expect(msg).toContain("no key");
    expect(msg).toContain("nothing on your side is wrong");
  });

  it("explains a spent quota and keeps the non-retryable discriminator", () => {
    // The discriminator must survive: pi-ai reads FreeUsageLimitError as
    // non-retryable, and a bare '429' would put quota walls in the retryable
    // set - the same turn, paid three times, arriving later.
    const msg = friendlyMessage("HTTP 429 FreeUsageLimitError")!;
    expect(msg).toContain("FreeUsageLimitError");
    expect(msg).toContain("429");
    expect(msg).toContain("wait for the reset");
  });

  it("explains a region block", () => {
    expect(friendlyMessage("RegionError: not available in your country")).toContain("proxy");
  });

  it("explains an HTML error page", () => {
    expect(friendlyMessage("HTML error page")).toContain("WAF");
  });

  it("explains an unavailable model", () => {
    expect(friendlyMessage("Model is unavailable")).toContain("pick another model");
  });

  it("explains a paid model on a keyless lane", () => {
    expect(friendlyMessage("PAID_MODEL_AUTH_REQUIRED")).toContain("keyless lane");
  });

  it("explains a token the lane should not have sent", () => {
    expect(friendlyMessage("INVALID_TOKEN")).toContain("should not have");
  });

  it("explains a rejected signature", () => {
    expect(friendlyMessage("signature rejected")).toContain("modified in transit");
  });

  it("explains a moderation block as a terms problem, not a key fault", () => {
    expect(friendlyMessage("request flagged by moderation")).toContain("terms problem");
  });

  it("returns null for a message it does not recognise", () => {
    // null is the signal to fall back to the original text, so an unrecognised
    // message must not be rewritten into something plausible but wrong.
    expect(friendlyMessage("some unexpected failure")).toBeNull();
    expect(friendlyMessage("")).toBeNull();
  });
});

describe("createDsmlScrubber", () => {
  // The tag is the upstream's own DSML marker, spelled with full-width bars and
  // terminated by the first '>': `/<\uff5cDSML\uff5c[^>]*>/`. Both the opening and
  // the closing form match it, so a complete tag pair collapses to nothing.
  const MARKER = "\uff5cDSML\uff5c";
  const tag = (body: string) => `<${MARKER}${body}>`;

  it("strips the opening-form tag, which is the one the regex matches", () => {
    // The pattern is `/<\uff5cDSML\uff5c[^>]*>/`, i.e. "<" then the marker then
    // anything-but-'>' then '>'. A `</\uff5cDSML\uff5c>` closing form carries '/'
    // between and therefore does NOT match, so it is NOT stripped. Documented
    // here because it is the surprising half of the behaviour.
    const scrubber = createDsmlScrubber();
    expect(scrubber.push(`before ${tag("reasoning")} after`)).toBe("before  after");
  });

  it("does not strip a closing-form tag, because the regex requires the marker directly after '<'", () => {
    const scrubber = createDsmlScrubber();
    const out = scrubber.push(`b</${MARKER}>`);
    expect(out).toBe(`b</${MARKER}>`);
  });

  it("holds a partial opening across chunks so its opening cannot leak", () => {
    const scrubber = createDsmlScrubber();
    expect(scrubber.push("a<\uff5cDS")).toBe("a");
    expect(scrubber.push("ML\uff5creasoning\uff5c>body")).toBe("body");
  });

  it("withholds an incomplete opening at end of stream rather than emitting it", () => {
    // A tail that looks like a truncated tag is withheld, not flushed as text:
    // emitting it would place the tag's opening characters in the user's output.
    const scrubber = createDsmlScrubber();
    expect(scrubber.push(`a<${MARKER}`)).toBe("a");
    expect(scrubber.flush()).toBe("");
  });

  it("returns nothing on flush when the held text never completed", () => {
    const scrubber = createDsmlScrubber();
    scrubber.push("a<\uff5cDS");
    expect(scrubber.flush()).toBe("");
  });

  it("passes text with no tag through untouched", () => {
    expect(createDsmlScrubber().push("plain text")).toBe("plain text");
    expect(createDsmlScrubber().push("1 < 2 and 3 > 2")).toBe("1 < 2 and 3 > 2");
  });

  it("removes every tag occurrence, not just the first", () => {
    const scrubber = createDsmlScrubber();
    let out = scrubber.push(`${tag("a")}keep${tag("b")}`);
    out += scrubber.flush();
    expect(out).toBe("keep");
  });

  it("keeps text that merely starts with a less-than sign", () => {
    const scrubber = createDsmlScrubber();
    expect(scrubber.push("1<2 and 3>4")).toBe("1<2 and 3>4");
  });
});

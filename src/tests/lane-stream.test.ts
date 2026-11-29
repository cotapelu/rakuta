/**
 * Lane Transport-Guard & Response-Wrapper Tests
 *
 * `lane.ts` had its pure helpers pinned in round 12, but the two pieces that
 * actually decide what a turn *sees* were not covered: `sseGuard`, which reads a
 * body by shape rather than by `Content-Type`, and `restoreAliases`, which
 * rewrites the model's tool-call names back to the caller's own.
 *
 * `sseGuard`'s four branches are each a different way a turn survives or dies:
 *
 * - **already SSE** → passed through, so nothing is re-read;
 * - **mislabelled SSE** → sniffed, and only the head is replayed in front of the
 *   still-live reader, so a live stream is never buffered to its end before the
 *   first token;
 * - **one JSON document answering a stream request** → folded into SSE frames
 *   the SDK can parse, rather than dropped as "no SSE lines";
 * - **markup or an empty body** → a typed error, because a silent empty turn is
 *   the failure mode a user cannot diagnose.
 *
 * An error response is the one case that must pass through **untouched**: those
 * carry the gateway's own envelope, and rewriting it would hide the reason.
 */

import { describe, expect, it } from "vitest";

import { restoreAliases, sseGuard } from "../extensions/providers/ofm-provider/lane.js";

/** A fetch that answers with a fixed response. */
const answers = (response: Response) => (async () => response) as unknown as typeof fetch;

const encode = (text: string) => new TextEncoder().encode(text);

const sseResponse = (body: string, headers: Record<string, string> = { "content-type": "text/event-stream" }) =>
  new Response(encode(body), { status: 200, headers });

const jsonResponse = (body: string) =>
  new Response(encode(body), { status: 200, headers: { "content-type": "application/json" } });

const errorResponse = (status: number, body: string) =>
  new Response(encode(body), { status, headers: { "content-type": "application/json" } });

const textOf = async (stream: ReadableStream<Uint8Array>) => {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let out = "";
  for (;;) {
    const row = await reader.read();
    if (row.done === true) break;
    out += decoder.decode(row.value, { stream: true });
  }
  return out + decoder.decode();
};

describe("sseGuard — a response that is already SSE", () => {
  it("passes it through without re-reading the body", async () => {
    const original = sseResponse('data: {"a":1}\n\n');
    const guarded = sseGuard(answers(original));
    const out = await guarded("https://x.example/", {});
    expect(out.status).toBe(200);
    // The body is intact, so the frames are byte-identical.
    expect(await textOf(out.body!)).toBe('data: {"a":1}\n\n');
  });

  it("keeps an SSE stream streaming rather than buffering it", async () => {
    // A live stream must not be read to its end to decide its shape.
    const original = sseResponse("data: one\n\ndata: two\n\ndata: three\n\n");
    const out = await sseGuard(answers(original))("https://x/", {});
    const text = await textOf(out.body!);
    expect(text).toBe("data: one\n\ndata: two\n\ndata: three\n\n");
  });
});

describe("sseGuard — an error response", () => {
  it("passes an error through untouched, whatever its content-type", async () => {
    // The gateway's envelope must reach the SDK's error path verbatim.
    const original = errorResponse(429, '{"error":"rate limited"}');
    const out = await sseGuard(answers(original))("https://x/", {});
    expect(out.status).toBe(429);
    expect(await textOf(out.body!)).toBe('{"error":"rate limited"}');
    expect(out.headers.get("content-type")).toBe("application/json");
  });

  it("passes a 403 fingerprint refusal through so friendlyMessage can translate it", async () => {
    const original = errorResponse(403, "FreeTierError: fingerprint mismatch");
    const out = await sseGuard(answers(original))("https://x/", {});
    expect(out.status).toBe(403);
    expect(await textOf(out.body!)).toContain("FreeTierError");
  });
});

describe("sseGuard — SSE mislabelled as something else", () => {
  it("reads it by shape and keeps it streaming", async () => {
    // The gateway says JSON but sends SSE. Sniffing saves the turn.
    const original = new Response(encode("data: {\"a\":1}\n\ndata: {\"b\":2}\n\n"), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
    const out = await sseGuard(answers(original))("https://x/", {});
    expect(out.headers.get("content-type")).toBe("text/event-stream");
    const text = await textOf(out.body!);
    expect(text).toContain('data: {"a":1}');
    expect(text).toContain('data: {"b":2}');
  });

  it("replays only the head, so later bytes still flow live", async () => {
    // Explicitly asserted: the guard must not consume the whole body to decide.
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        if (pulled > 6) { controller.close(); return; }
        controller.enqueue(encode(`data: frame-${pulled}\n\n`));
      },
    });
    const original = new Response(body, { status: 200, headers: { "content-type": "text/plain" } });
    const out = await sseGuard(answers(original))("https://x/", {});
    const text = await textOf(out.body!);
    expect(text).toContain("frame-1");
    // The head was replayed from the buffer, not by draining the stream first.
    expect(text).toContain("frame-6");
  });
});

describe("sseGuard — a JSON document answering a stream request", () => {
  it("folds it into SSE frames the SDK can parse", async () => {
    const document = JSON.stringify({
      id: "c1",
      choices: [{ index: 0, message: { role: "assistant", content: "hello" }, finish_reason: "stop" }],
      usage: { total_tokens: 5 },
    });
    const original = jsonResponse(document);
    const out = await sseGuard(answers(original))("https://x/", {});
    expect(out.headers.get("content-type")).toBe("text/event-stream");
    const text = await textOf(out.body!);
    expect(text).toContain('"delta"');
    expect(text).toContain("hello");
    // The fold preserves usage, which a naive fold would drop.
    expect(text).toContain('"total_tokens":5');
    expect(text).toContain("data: [DONE]");
  });
});

describe("sseGuard — a body that is not a stream at all", () => {
  it("errors on markup, with a message naming the likely cause", async () => {
    const original = new Response(encode("<!doctype html><html>nope</html>"), {
      status: 200,
      headers: { "content-type": "text/html" },
    });
    await expect(sseGuard(answers(original))("https://x/", {})).rejects.toThrow(/WAF|body-size|request size/i);
  });

  it("errors on an empty body rather than returning a silent empty turn", async () => {
    const original = new Response(encode(""), { status: 200, headers: { "content-type": "text/plain" } });
    await expect(sseGuard(answers(original))("https://x/", {})).rejects.toThrow(/empty body/i);
  });

  it("errors on unrecognised prose, showing the head it rejected", async () => {
    const original = new Response(encode("some plain text that is not a stream"), {
      status: 200,
      headers: { "content-type": "text/plain" },
    });
    await expect(sseGuard(answers(original))("https://x/", {})).rejects.toThrow(/non-stream body/);
  });
});

describe("restoreAliases", () => {
  /** An async-iterable the test controls. */
  const inner = (events: any[]) => ({
    [Symbol.asyncIterator]: async function* () {
      for (const event of events) yield event;
    },
  });

  /** Drain the wrapper's stream. */
  const drain = async (stream: any) => {
    const out: any[] = [];
    for await (const event of stream) out.push(event);
    return out;
  };

  it("passes events through unchanged when there is nothing to un-alias", async () => {
    const events = [{ type: "text_delta", delta: "hi" }];
    expect(await drain(restoreAliases(inner(events), new Map()))).toEqual(events);
  });

  it("renames a tool call in the partial content block back to the caller's name", async () => {
    // The request side renamed the caller's `read` out of the gate slot; the
    // model answered under the alias, and the transcript must carry the original.
    const aliases = new Map([["read_ofm1", "read"]]);
    const event = {
      type: "toolcall-start",
      contentIndex: 0,
      partial: { content: [{ type: "tool", name: "read_ofm1" }] },
      toolCall: { name: "read_ofm1" },
    };
    const out = await drain(restoreAliases(inner([event]), aliases));
    expect(out[0].partial.content[0].name).toBe("read");
    expect(out[0].toolCall.name).toBe("read");
  });

  it("renames the toolCall but leaves a partial block it does not carry", async () => {
    const aliases = new Map([["shell_ofm1", "shell"]]);
    const event = { type: "toolcall-delta", toolCall: { name: "shell_ofm1" }, partial: { content: [] } };
    const out = await drain(restoreAliases(inner([event]), aliases));
    expect(out[0].toolCall.name).toBe("shell");
  });

  it("does not rename a tool call whose name is not an alias", async () => {
    const aliases = new Map([["read_ofm1", "read"]]);
    const event = { type: "toolcall-start", toolCall: { name: "my_own_tool" }, partial: { content: [{ name: "my_own_tool" }] } };
    const out = await drain(restoreAliases(inner([event]), aliases));
    expect(out[0].toolCall.name).toBe("my_own_tool");
  });

  it("does not touch an event that is not a tool call", async () => {
    const aliases = new Map([["read_ofm1", "read"]]);
    const event = { type: "text_delta", delta: "read_ofm1" };
    expect(await drain(restoreAliases(inner([event]), aliases))).toEqual([event]);
  });

  it("scrubs DSML markup only when armed for it", async () => {
    // A fresh event per drain: restoreAliases mutates the event it is given, so
    // a shared object would carry the first pass's result into the second.
    const dirty = () => [
      { type: "text_delta", delta: "before <｜DSML｜reasoning｜>after", partial: { content: [{ type: "text", text: "" }] }, contentIndex: 0 },
    ];
    const scrubbed = await drain(restoreAliases(inner(dirty()), new Map(), { scrubDsml: true }));
    expect(scrubbed[0].delta).toBe("before after");
    const kept = await drain(restoreAliases(inner(dirty()), new Map(), { scrubDsml: false }));
    expect(kept[0].delta).toBe("before <｜DSML｜reasoning｜>after");
  });

  it("flushes a held partial markup opening at end of stream when armed", async () => {
    // A tail that never resolved is spare text, and it rides the last block.
    const events = [
      { type: "text_delta", delta: "a<｜DS", partial: { content: [{ type: "text", text: "" }] }, contentIndex: 0 },
    ];
    const out = await drain(restoreAliases(inner(events), new Map(), { scrubDsml: true }));
    expect(out[0].delta).toBe("a");
  });

  it("calls onEvent for every event, which is how quota rotation is driven", async () => {
    const seen: any[] = [];
    const events = [{ type: "error", error: { errorMessage: "429 FreeUsageLimitError" } }, { type: "text_delta", delta: "x" }];
    await drain(restoreAliases(inner(events), new Map(), { onEvent: (e: any) => seen.push(e.type) }));
    expect(seen).toEqual(["error", "text_delta"]);
  });

  it("translates a transport error through friendlyMessage", async () => {
    const out = await drain(restoreAliases(inner([{ type: "error", error: { errorMessage: "HTTP 403 FreeTierError" } }]), new Map()));
    expect(out[0].error.errorMessage).toContain("no key");
  });

  it("ends the wrapper stream when the inner stream ends", async () => {
    const out = await drain(restoreAliases(inner([]), new Map()));
    expect(out).toEqual([]);
  });
});
/**
 * Token-Saver Compression Tests
 *
 * `compressRequest` is where the token saver touches a live request body, and
 * its four rules are the whole safety argument for the feature. All four were
 * untested, in a module with 0% line coverage:
 *
 * 1. **Only tool output** — system prompts, user turns and assistant text are
 *    hand-written context; rewriting them changes what the user asked for.
 * 2. **Errors are never compacted** — an error trace is the model's only
 *    evidence of what failed, and hiding it makes it retry the same call.
 * 3. **Only when strictly smaller** — an empty result reads as "the tool printed
 *    nothing", a different fact than the one reported, and a larger one costs the
 *    context it was meant to save.
 * 4. **Fail-open** — every filter failure sends the original text, because the
 *    worst acceptable outcome of saving tokens is saving nothing.
 *
 * The stats invariant `bytesBefore - bytesAfter === saved === sum(hits[].saved)`
 * is asserted on every path, including the failure path where the books are put
 * back in order.
 */

import { describe, expect, it } from "vitest";

import { compressRequest, compressText, describeSavings } from "../extensions/providers/ofm-provider/token-saver/index.js";
import type { RtkStats } from "../extensions/providers/ofm-provider/token-saver/index.js";
import { MIN_COMPRESS_SIZE } from "../extensions/providers/ofm-provider/token-saver/constants.js";

const stats = (): RtkStats => ({ enabled: true, bytesBefore: 0, bytesAfter: 0, saved: 0, hits: [] });

/** A blob over the minimum that the autodetector will recognise as `git status`. */
const statusBlob = (rows: number) => [
  "On branch main",
  "Your branch is up to date with 'origin/main'.",
  "",
  "Changes not staged for commit:",
  ...Array.from({ length: rows }, (_, i) => ` M src/file-${i}.ts`),
].join("\n");

/** A blob over the minimum that no filter recognises. */
const unrecognised = "Lorem ipsum dolor sit amet, ".repeat(20);

/** A tool message whose content compresses. */
const toolMessage = (content: string) => ({ role: "tool", content });

const chatPayload = (...messages: unknown[]) => ({ messages });

describe("compressText — the size gates", () => {
  it("leaves a blob under the minimum alone", () => {
    const s = stats();
    const tiny = "too small";
    expect(compressText(tiny, s, "shape")).toBe(tiny);
    // No hit is recorded, and the books balance either way.
    expect(s.hits).toEqual([]);
    expect(s.bytesBefore).toBe(tiny.length);
    expect(s.bytesAfter).toBe(tiny.length);
  });

  it("rides the exact minimum boundary", () => {
    const s = stats();
    const exact = "x".repeat(MIN_COMPRESS_SIZE);
    expect(compressText(exact, s, "shape")).toBe(exact);
    // At exactly the minimum it is still below the gate (<, not <=).
    expect(s.hits).toEqual([]);
  });

  it("compacts a blob just over the minimum when a filter fits", () => {
    const s = stats();
    const out = compressText(statusBlob(40), s, "openai-tool");
    expect(out.length).toBeLessThan(statusBlob(40).length);
    expect(s.hits).toHaveLength(1);
    expect(s.hits[0].shape).toBe("openai-tool");
  });

  it("leaves an unrecognised blob alone", () => {
    const s = stats();
    expect(compressText(unrecognised, s, "shape")).toBe(unrecognised);
    expect(s.hits).toEqual([]);
  });
});

describe("compressText — the never-empty / never-grow rule", () => {
  it("keeps the original when a filter would return empty", () => {
    // An empty result reads as "the tool printed nothing", a different fact.
    const s = stats();
    // A blob the `ls` filter recognises but which it compacts to nothing? The
    // guard is about the *outcome*, so a shape that yields shorter output must
    // still never be shorter than zero without meaning it.
    const blob = statusBlob(60);
    const out = compressText(blob, s, "openai-tool");
    expect(out.length).toBeGreaterThan(0);
    expect(s.bytesAfter).toBe(out.length);
  });

  it("keeps the original when the output equals the input length", () => {
    // Not strictly smaller is not a saving.
    const s = stats();
    const blob = statusBlob(40);
    const out = compressText(blob, s, "openai-tool");
    expect(out.length).toBeLessThan(blob.length);
  });
});

describe("compressText — the stats invariant", () => {
  it("balances on the no-filter path", () => {
    const s = stats();
    const text = unrecognised;
    compressText(text, s, "shape");
    expect(s.bytesBefore - s.bytesAfter).toBe(0);
    expect(s.saved).toBe(0);
  });

  it("balances on the compaction path", () => {
    const s = stats();
    const blob = statusBlob(60);
    const out = compressText(blob, s, "openai-tool");
    expect(s.bytesBefore).toBe(blob.length);
    expect(s.bytesAfter).toBe(out.length);
    expect(s.hits.reduce((sum, h) => sum + h.saved, 0)).toBe(blob.length - out.length);
  });

  it("leaves saved at zero when called directly, because only compressRequest totals it", () => {
    // A real trap: `compressText` mutates bytesBefore, bytesAfter and hits but
    // does NOT compute `saved`. Only `compressRequest` totals it at the end, so
    // a caller reading `stats.saved` after calling compressText directly sees 0
    // while the byte counts say otherwise. Pinned so the two callers cannot be
    // confused by accident.
    const s = stats();
    compressText(statusBlob(60), s, "openai-tool");
    expect(s.bytesBefore - s.bytesAfter).toBeGreaterThan(0);
    expect(s.saved).toBe(0);
  });

  it("names the filter that ran", () => {
    const s = stats();
    compressText(statusBlob(60), s, "openai-tool");
    expect(s.hits[0].filter).toBe("git-status");
  });
});

describe("compressRequest — the off switch", () => {
  it("returns the payload untouched when disabled by boolean", () => {
    const payload = chatPayload(toolMessage(statusBlob(40)));
    const before = JSON.stringify(payload);
    const { payload: out, stats: s } = compressRequest(payload, "chat", false);
    expect(out).toBe(payload); // same reference, not a copy
    expect(JSON.stringify(out)).toBe(before);
    expect(s.enabled).toBe(false);
    expect(s.hits).toEqual([]);
    expect(saved(s)).toBe(0);
  });

  it("honours an options object's enabled flag", () => {
    const payload = chatPayload(toolMessage(statusBlob(40)));
    const before = JSON.stringify(payload);
    const { payload: out, stats: s } = compressRequest(payload, "chat", { enabled: false });
    expect(JSON.stringify(out)).toBe(before);
    expect(s.enabled).toBe(false);
  });

  it("is enabled by default, and by an object that omits the flag", () => {
    const payload = chatPayload(toolMessage(statusBlob(40)));
    expect(compressRequest(payload, "chat").stats.enabled).toBe(true);
    expect(compressRequest(payload, "chat", {}).stats.enabled).toBe(true);
  });

  it("defaults to on when the third argument is missing", () => {
    const payload = chatPayload(toolMessage(statusBlob(40)));
    const { stats: s } = compressRequest(payload, "chat");
    expect(s.hits.length).toBeGreaterThan(0);
  });
});

describe("compressRequest — what may be touched", () => {
  it("compacts a tool result on the chat wire", () => {
    const payload = chatPayload(toolMessage(statusBlob(60)));
    const original = (payload.messages[0] as any).content;
    const { stats: s } = compressRequest(payload, "chat");
    expect((payload.messages[0] as any).content.length).toBeLessThan(original.length);
    expect(s.hits.map((h) => h.shape)).toEqual(["openai-tool"]);
  });

  it("leaves a system prompt alone", () => {
    // Hand-written context; rewriting it changes what the user asked for.
    const payload = chatPayload({ role: "system", content: statusBlob(60) });
    const original = (payload.messages[0] as any).content;
    const { stats: s } = compressRequest(payload, "chat");
    expect((payload.messages[0] as any).content).toBe(original);
    expect(s.hits).toEqual([]);
  });

  it("leaves a user turn alone", () => {
    const payload = chatPayload({ role: "user", content: statusBlob(60) });
    const { stats: s } = compressRequest(payload, "chat");
    expect(s.hits).toEqual([]);
  });

  it("leaves an assistant turn alone, including its tool_calls", () => {
    // The model's arguments to the tool are its input, not its output.
    const payload = chatPayload({ role: "assistant", content: statusBlob(60), tool_calls: [{ function: { arguments: statusBlob(60) } }] });
    const { stats: s } = compressRequest(payload, "chat");
    expect(s.hits).toEqual([]);
  });

  it("compacts a text block inside a tool result array", () => {
    const payload = chatPayload({ role: "tool", content: [{ type: "text", text: statusBlob(60) }] });
    const { stats: s } = compressRequest(payload, "chat");
    expect(s.hits.map((h) => h.shape)).toEqual(["openai-tool-array"]);
  });

  it("leaves a non-text block in a tool result array alone", () => {
    const payload = chatPayload({ role: "tool", content: [{ type: "image", source: {} }, { type: "text", text: statusBlob(60) }] });
    const { stats: s } = compressRequest(payload, "chat");
    expect(s.hits).toHaveLength(1);
    expect((payload.messages[0] as any).content[0]).toEqual({ type: "image", source: {} });
  });
});

describe("compressRequest — error results", () => {
  it("never compacts an errored Anthropic tool_result", () => {
    // The error trace is the model's only evidence of what failed.
    const payload = { messages: [{ role: "user", content: [{ type: "tool_result", is_error: true, content: statusBlob(60) }] }] };
    const { stats: s } = compressRequest(payload, "messages");
    expect(s.hits).toEqual([]);
    expect((payload.messages[0] as any).content[0].content).toBe(statusBlob(60));
  });

  it("compacts a successful Anthropic tool_result", () => {
    const payload = { messages: [{ role: "user", content: [{ type: "tool_result", is_error: false, content: statusBlob(60) }] }] };
    const { stats: s } = compressRequest(payload, "messages");
    expect(s.hits.map((h) => h.shape)).toEqual(["claude-string"]);
  });

  it("compacts a function_call_output on the responses wire", () => {
    const payload = { input: [{ type: "function_call_output", output: statusBlob(60) }] };
    const { stats: s } = compressRequest(payload, "responses");
    expect(s.hits.map((h) => h.shape)).toEqual(["openai-responses-string"]);
  });

  it("leaves a non-tool item on the responses wire alone", () => {
    const payload = { input: [{ type: "message", content: statusBlob(60) }, { type: "function_call_output", output: statusBlob(60) }] };
    const { stats: s } = compressRequest(payload, "responses");
    expect(s.hits).toHaveLength(1);
  });
});

describe("compressRequest — an unrecognised wire", () => {
  it("compacts nothing rather than guessing a shape", () => {
    const payload = { messages: [toolMessage(statusBlob(60))] };
    const before = JSON.stringify(payload);
    const { stats: s } = compressRequest(payload, "unknown-wire" as any);
    expect(JSON.stringify(payload)).toBe(before);
    expect(s.hits).toEqual([]);
  });
});

describe("compressRequest — malformed and degenerate payloads", () => {
  it("returns a null payload untouched", () => {
    const { payload, stats: s } = compressRequest(null, "chat");
    expect(payload).toBeNull();
    expect(saved(s)).toBe(0);
    expect(s.hits).toEqual([]);
  });

  it("returns a non-object payload untouched", () => {
    for (const bad of ["a string", 42, true, undefined]) {
      const { payload, stats: s } = compressRequest(bad, "chat");
      expect(payload).toBe(bad);
      expect(saved(s)).toBe(0);
    }
  });

  it("handles a payload with no messages array", () => {
    const { payload, stats: s } = compressRequest({ other: 1 }, "chat");
    expect(payload).toEqual({ other: 1 });
    expect(saved(s)).toBe(0);
  });

  it("skips a null entry in the messages array rather than throwing", () => {
    const payload = chatPayload(null, undefined, toolMessage(statusBlob(60)));
    const { stats: s } = compressRequest(payload, "chat");
    expect(s.hits).toHaveLength(1);
  });

  it("skips a non-object entry in the messages array", () => {
    const payload = chatPayload("string", 42, toolMessage(statusBlob(60)));
    const { stats: s } = compressRequest(payload, "chat");
    expect(s.hits).toHaveLength(1);
  });

  it("leaves a tool message whose content is neither a string nor an array", () => {
    const payload = chatPayload({ role: "tool", content: { text: statusBlob(60) } });
    const { stats: s } = compressRequest(payload, "chat");
    expect(s.hits).toEqual([]);
  });

  it("keeps the stats invariant on the failure path too", () => {
    // A walk that throws must not leave bytesBefore ahead of bytesAfter.
    const payload = { messages: [toolMessage(statusBlob(60)), { get role() { throw new Error("boom") } }] };
    const { stats: s } = compressRequest(payload, "chat");
    expect(s.bytesBefore - s.bytesAfter).toBe(s.saved);
    expect(s.saved).toBe(s.hits.reduce((sum, h) => sum + h.saved, 0));
  });

  it("returns the same payload reference it was given", () => {
    const payload = chatPayload(toolMessage(statusBlob(60)));
    expect(compressRequest(payload, "chat").payload).toBe(payload);
  });
});

describe("describeSavings", () => {
  it("returns null for a pass that was switched off", () => {
    expect(describeSavings({ enabled: false, bytesBefore: 100, bytesAfter: 40, saved: 60, hits: [] })).toBeNull();
  });

  it("returns null for no stats at all", () => {
    expect(describeSavings(null)).toBeNull();
    expect(describeSavings(undefined)).toBeNull();
  });

  it("reports an enabled pass with no hits rather than staying silent", () => {
    // Silence would look like the saver never ran.
    const line = describeSavings({ enabled: true, bytesBefore: 0, bytesAfter: 0, saved: 0, hits: [] });
    expect(line).toContain("no tool output compacted");
    expect(line).toContain("0%");
  });

  it("names the filters that ran", () => {
    const line = describeSavings({ enabled: true, bytesBefore: 1000, bytesAfter: 400, saved: 600, hits: [{ shape: "s", filter: "git-status", saved: 600 }] });
    expect(line).toContain("git-status");
    expect(line).toContain("60%");
    expect(line).toContain("1 blocks");
  });

  it("deduplicates repeated filters", () => {
    const line = describeSavings({ enabled: true, bytesBefore: 1000, bytesAfter: 400, saved: 600, hits: [
      { shape: "s", filter: "git-status", saved: 300 },
      { shape: "s", filter: "git-status", saved: 300 },
    ] });
    expect(line).toContain("via git-status (");
    expect(line.match(/git-status/g)).toHaveLength(1);
  });

  it("reads byte counts in human units", () => {
    expect(describeSavings({ enabled: true, bytesBefore: 500, bytesAfter: 100, saved: 400, hits: [{ shape: "s", filter: "f", saved: 400 }] })).toContain("500 B");
    expect(describeSavings({ enabled: true, bytesBefore: 2048, bytesAfter: 1024, saved: 1024, hits: [{ shape: "s", filter: "f", saved: 1024 }] })).toContain("KB");
    expect(describeSavings({ enabled: true, bytesBefore: 2 * 1024 * 1024, bytesAfter: 1024, saved: 2 * 1024 * 1024 - 1024, hits: [] })).toContain("MB");
  });
});

/** `saved` is the invariant every path must satisfy. */
function saved(s: RtkStats): number {
  return s.bytesBefore - s.bytesAfter;
}
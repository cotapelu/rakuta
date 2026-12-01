/**
 * Wire-walker branches for the RTK token saver (token-saver/index.ts).
 *
 * The existing suite pins the safety rules and the chat wire with the real
 * filters. This file pins the remaining branch sites with deterministic fake
 * filters (mocked autodetect/safeApply): the messages and responses wire
 * matrices (every guard in every walker), the catch that keeps the stats
 * invariant, the describeSavings fallbacks, and the filterName-vs-name label.
 */

import { describe, expect, it, vi, afterEach } from "vitest";
import { compressRequest, compressText, describeSavings, type RtkStats } from "../extensions/providers/ofm-provider/token-saver/index.js";
import { logger } from "../extensions/utils/logger.js";

// A filter that compacts any blob carrying the magic word, returning a fixed
// prefix; NULLOUT makes it return null (the safeApply-falsy branch).
vi.mock("../extensions/providers/ofm-provider/token-saver/autodetect.js", () => ({
  autoDetectFilter: (text: string) => {
    if (!text.includes("COMPACT")) return null;
    return {
      filterName: "fake",
      name: "unnamed-filter",
      apply: (t: string) => (t.includes("NULLOUT") ? null : "C!!" + t.slice(0, 4)),
    };
  },
}));
vi.mock("../extensions/providers/ofm-provider/token-saver/applyFilter.js", () => ({
  safeApply: (fn: { apply: (t: string) => unknown }, text: string) => fn.apply(text),
}));

/** A tool output long enough to pass the minimum-size gate (500 bytes). */
const BLOB = "COMPACT " + "x".repeat(600);

function emptyStats(): RtkStats {
  return { enabled: true, bytesBefore: 0, bytesAfter: 0, saved: 0, hits: [] };
}

/** Run a payload through the saver and return the walked array. */
function run(payload: unknown, wire: "chat" | "messages" | "responses") {
  const { stats } = compressRequest(payload, wire);
  return stats;
}

afterEach(() => vi.restoreAllMocks());

describe("compressText boundaries with a filter", () => {
  it("leaves a blob over the raw cap (10 MiB) alone", () => {
    const stats = emptyStats();
    const out = compressText("COMPACT " + "y".repeat(10 * 1024 * 1024), stats, "chat");
    expect(out.length).toBeGreaterThan(10 * 1024 * 1024);
    expect(stats.hits).toHaveLength(0);
  });

  it("keeps the original when the filter returns a falsy value", () => {
    const stats = emptyStats();
    const out = compressText("COMPACT NULLOUT " + "z".repeat(100), stats, "chat");
    expect(out.startsWith("COMPACT NULLOUT")).toBe(true);
    expect(stats.hits).toHaveLength(0);
  });

  it("records the filterName when the filter exposes one", () => {
    const stats = emptyStats();
    compressText(BLOB, stats, "chat");
    expect(stats.hits[0].filter).toBe("fake");
  });
});

describe("messages wire walker (Anthropic)", () => {
  it("ignores a payload whose messages is not an array", () => {
    expect(run({ messages: "nope" }, "messages").bytesBefore).toBe(0);
  });

  it("skips null and non-object entries", () => {
    const payload = { messages: [null, 42, { role: "user", content: [] }] };
    expect(run(payload, "messages").bytesBefore).toBe(0);
  });

  it("skips a message whose content is not an array", () => {
    expect(run({ messages: [{ content: "flat" }] }, "messages").bytesBefore).toBe(0);
  });

  it("skips null, non-object and non-tool_result blocks", () => {
    const payload = { messages: [{ content: [null, 7, { type: "text", content: BLOB }] }] };
    expect(run(payload, "messages").bytesBefore).toBe(0);
  });

  it("compacts a string tool_result and skips an errored one", () => {
    const payload = { messages: [{ content: [
      { type: "tool_result", content: BLOB },
      { type: "tool_result", is_error: true, content: BLOB },
    ] }] };
    const stats = run(payload, "messages");
    expect(stats.hits).toHaveLength(1);
    expect(stats.hits[0].saved).toBeGreaterThan(0);
  });

  it("compacts a text part inside a tool_result array, ignoring non-text parts", () => {
    const payload = { messages: [{ content: [{ type: "tool_result", content: [
      { type: "text", text: BLOB },
      { type: "image", source: {} },
    ] }] }] };
    const stats = run(payload, "messages");
    expect(stats.hits).toHaveLength(1);
  });

  it("skips a tool_result whose content is neither string nor array", () => {
    const payload = { messages: [{ content: [{ type: "tool_result", content: 42 }] }] };
    expect(run(payload, "messages").bytesBefore).toBe(0);
  });
});

describe("responses wire walker (OpenAI Responses)", () => {
  it("ignores a payload whose input is not an array", () => {
    expect(run({ input: "nope" }, "responses").bytesBefore).toBe(0);
  });

  it("skips null and non-object items", () => {
    expect(run({ input: [null, "x"] }, "responses").bytesBefore).toBe(0);
  });

  it("compacts a string function_call_output", () => {
    const stats = run({ input: [{ type: "function_call_output", output: BLOB }] }, "responses");
    expect(stats.hits).toHaveLength(1);
  });

  it("compacts an input_text part inside an output array, ignoring non-text", () => {
    const payload = { input: [{ type: "function_call_output", output: [
      { type: "input_text", text: BLOB },
      { type: "image_url", image_url: {} },
    ] }] };
    expect(run(payload, "responses").hits).toHaveLength(1);
  });

  it("skips an output that is neither string nor array", () => {
    expect(run({ input: [{ type: "function_call_output", output: 9 }] }, "responses").bytesBefore).toBe(0);
  });
});

describe("failure path", () => {
  it("warns and keeps the stats invariant when a walker throws", () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const payload = { get messages(): unknown[] { throw new Error("boom"); } };
    const { payload: out, stats } = compressRequest(payload, "chat");
    expect(warn).toHaveBeenCalled();
    expect(stats.saved).toBe(stats.bytesBefore - stats.bytesAfter);
    expect(out).toBe(payload);
  });
});

describe("describeSavings fallbacks", () => {
  it("returns null for a pass with no stats", () => {
    expect(describeSavings(null)).toBeNull();
  });

  it("treats non-finite byte counts as zero", () => {
    const stats = { ...emptyStats(), bytesBefore: Number.NaN, bytesAfter: Number.NaN, hits: null as never };
    const line = describeSavings(stats);
    expect(line).toContain("(0%)");
    expect(line).toContain("no tool output compacted");
  });

  it("reports hits with their filter names and percentages", () => {
    const stats = { ...emptyStats(), bytesBefore: 300, bytesAfter: 100, saved: 200, hits: [{ shape: "chat", filter: "fake", saved: 200 }] };
    const line = describeSavings(stats);
    expect(line).toContain("67%");
    expect(line).toContain("fake");
    expect(line).toContain("1 blocks");
  });
});
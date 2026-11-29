/**
 * Kilo Payload Normalisation Tests
 *
 * `normalizeKiloPayload` was in a module listed as "HTTP-shaped, needs a mocked
 * fetch" — and it is a **pure** transform, which is exactly the mistake the
 * vendor-merge rounds made twice already. It is the one place the lane's
 * parameter vocabulary is rewritten, and both directions of it are safety
 * properties:
 *
 * - **What it deletes**: `store`, `stream_options`, `prompt_cache_key`,
 *   `prompt_cache_retention` are in no Kilo listing row's parameter set, and the
 *   gateway is listed as OpenAI-compatible but is not OpenAI-complete — a strict
 *   validation on its side would `400` the turn. A field left behind is a turn
 *   that fails on a gateway that is otherwise up.
 * - **What it renames**: pi-ai sends `reasoning_effort`; the gateway's rows
 *   declare OpenRouter's `reasoning` object, where the off rung is
 *   `{enabled:false}` rather than an absent field. Sending the wrong spelling
 *   silently drops the thinking level.
 */

import { describe, expect, it } from "vitest";

import { normalizeKiloPayload } from "../extensions/providers/ofm-provider/kilo.js";

/** A model that declares reasoning support, as the gateway's rows do. */
const reasoningModel = { reasoning: true } as any;
/** A model that does not. */
const plainModel = { reasoning: false } as any;

describe("the field deletions the gateway would reject", () => {
  it("drops the OpenAI fields no Kilo row declares", () => {
    const out = normalizeKiloPayload({
      store: true,
      stream_options: { include_usage: true },
      prompt_cache_key: "abc",
      prompt_cache_retention: "24h",
      model: "kilo-auto-free",
    }, plainModel);
    expect(out).not.toHaveProperty("store");
    expect(out).not.toHaveProperty("stream_options");
    expect(out).not.toHaveProperty("prompt_cache_key");
    expect(out).not.toHaveProperty("prompt_cache_retention");
  });

  it("keeps everything else it was given", () => {
    const out = normalizeKiloPayload({ model: "m", temperature: 0.5, messages: [], max_tokens: 100, store: true }, plainModel);
    expect(out.model).toBe("m");
    expect(out.temperature).toBe(0.5);
    expect(out.messages).toEqual([]);
    expect(out.max_tokens).toBe(100);
  });

  it("deletes them even when the model cannot reason", () => {
    // The deletions are about the gateway's strict validation, not about
    // reasoning support, so they apply on every row.
    const out = normalizeKiloPayload({ store: true, reasoning_effort: "high" }, plainModel);
    expect(out).not.toHaveProperty("store");
  });
});

describe("the reasoning rename", () => {
  it("sends the gateway's reasoning object when the model supports it", () => {
    const out = normalizeKiloPayload({ reasoning_effort: "high" }, reasoningModel);
    expect(out).not.toHaveProperty("reasoning_effort");
    expect(out.reasoning).toEqual({ effort: "high" });
  });

  it("asks for reasoning output to be included alongside the effort", () => {
    // Without this the model thinks but the thinking never reaches the caller.
    const out = normalizeKiloPayload({ reasoning_effort: "medium" }, reasoningModel);
    expect(out.include_reasoning).toBe(true);
  });

  it("translates the 'off' sentinel to the gateway's enabled:false form", () => {
    // pi sends 'off', which comes from the model's thinkingLevelMap. The gateway
    // understands off as {enabled:false}, NOT as an absent field.
    const out = normalizeKiloPayload({ reasoning_effort: "off" }, reasoningModel);
    expect(out.reasoning).toEqual({ enabled: false });
    expect(out).not.toHaveProperty("include_reasoning");
  });

  it("does not send a reasoning object when the model cannot reason", () => {
    const out = normalizeKiloPayload({ reasoning_effort: "high" }, plainModel);
    expect(out).not.toHaveProperty("reasoning_effort");
    expect(out).not.toHaveProperty("reasoning");
  });

  it("ignores an absent reasoning_effort on a reasoning model", () => {
    const out = normalizeKiloPayload({ model: "m" }, reasoningModel);
    expect(out).not.toHaveProperty("reasoning");
    expect(out).not.toHaveProperty("include_reasoning");
  });

  it("ignores an empty-string reasoning_effort rather than sending a blank effort", () => {
    const out = normalizeKiloPayload({ reasoning_effort: "" }, reasoningModel);
    expect(out).not.toHaveProperty("reasoning");
  });

  it("always removes reasoning_effort from the wire, reasoning model or not", () => {
    // The field is OpenAI's spelling; leaving it on the gateway's wire is the
    // bug this function exists to prevent, whatever the model supports.
    for (const effort of ["off", "low", "high", "", "nonsense"]) {
      for (const model of [reasoningModel, plainModel]) {
        expect(normalizeKiloPayload({ reasoning_effort: effort }, model)).not.toHaveProperty("reasoning_effort");
      }
    }
  });
});

describe("the mutation contract", () => {
  it("mutates and returns the same object, as the pipeline expects", () => {
    const params = { model: "m", store: true };
    expect(normalizeKiloPayload(params, plainModel)).toBe(params);
  });

  it("tolerates a payload with nothing in it", () => {
    expect(normalizeKiloPayload({}, plainModel)).toEqual({});
    expect(normalizeKiloPayload({}, reasoningModel)).toEqual({});
  });

  it("handles a model with no declared reasoning support and no effort", () => {
    expect(normalizeKiloPayload({}, {} as any)).toEqual({});
  });
});

describe("a realistic payload", () => {
  it("normalises a whole chat body in one pass", () => {
    const out = normalizeKiloPayload({
      model: "kilo-auto-free",
      messages: [{ role: "user", content: "hi" }],
      reasoning_effort: "high",
      temperature: 0.7,
      max_tokens: 4096,
      store: false,
      stream_options: null,
      prompt_cache_key: "k",
      prompt_cache_retention: "24h",
      stream: true,
    }, reasoningModel);
    expect(out).toEqual({
      model: "kilo-auto-free",
      messages: [{ role: "user", content: "hi" }],
      reasoning: { effort: "high" },
      include_reasoning: true,
      temperature: 0.7,
      max_tokens: 4096,
      stream: true,
    });
  });
});
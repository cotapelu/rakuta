/**
 * `providers/nvidia-provider.ts` — the supplement on top of the pi-ai built-in
 * NVIDIA provider.
 *
 * The built-in (providers/all.js) owns the provider's identity, base URL, auth
 * and its 11 chat models; this extension only merges newer chat models from
 * NVIDIA's public listing during pi's refresh phase. These tests pin the three
 * things that can silently go wrong:
 *
 *   1. registration is network-free and instant (a startup-blocking fetch here
 *      would delay every run);
 *   2. only chat-capable families are merged — the same listing carries
 *      embeddings, safety classifiers and calibration tools;
 *   3. a failed (or offline) refresh keeps the last roster instead of shrinking
 *      it or throwing into pi's refresh phase.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  NVIDIA_MODELS_URL,
  isChatModelId,
  registerNvidiaProvider,
  rowToModel,
} from "../extensions/providers/nvidia-provider.js";

/** A captured `pi.registerProvider` call. */
interface Captured {
  name: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  config: any;
}

function captureApi(): { api: ExtensionAPI; registered: Captured[] } {
  const registered: Captured[] = [];
  const api = {
    registerProvider: (name: string, config: unknown) => {
      registered.push({ name, config });
    },
  };
  return { api: api as unknown as ExtensionAPI, registered };
}

/** The refresh context pi hands to `ProviderConfig.refreshModels`. */
function refreshContext(allowNetwork: boolean) {
  return {
    allowNetwork,
    signal: new AbortController().signal,
    publish: async () => true,
  };
}

/** Mock the listing endpoint with the given rows (or a rejection). */
function mockListing(rows: unknown[] | Error) {
  return vi.spyOn(globalThis, "fetch").mockImplementation((async (
    input: string | URL | Request,
  ) => {
    const url = typeof input === "string" ? input : input.toString();
    if (!url.startsWith(NVIDIA_MODELS_URL)) throw new Error(`unexpected fetch: ${url}`);
    if (rows instanceof Error) throw rows;
    return { ok: true, status: 200, json: async () => ({ object: "list", data: rows }) };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }) as any);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("isChatModelId", () => {
  it("accepts the chat families the built-in catalog ships", () => {
    for (const id of [
      "google/gemma-3-12b-it",
      "minimaxai/minimax-m3.1-flash",
      "mistralai/mistral-large-4-1t-a52b",
      "moonshotai/kimi-k3.1-pro",
      "nvidia/cosmos-reason2-8b",
      "nvidia/nemotron-3-ultra-550b-a55b",
      "nvidia/nemotron-3.5-bolt-e4b",
      "poolside/laguna-xs-2.1",
      "stepfun-ai/step-5-preview",
      "thinkingmachines/inkling-2-small",
      "z-ai/glm-5.3-flash",
    ]) {
      expect(isChatModelId(id), id).toBe(true);
    }
  });

  it("rejects the embedding, classifier and utility models the listing also carries", () => {
    for (const id of [
      "nvidia/embed-qa-4",
      "nvidia/nemotron-3.5-embed-1b",
      "nvidia/nemotron-3.5-embed-8b",
      "nvidia/nv-embedqa-mistral-7b-v2",
      "nvidia/llama-3.2-nv-embedqa-1b-v1",
      "nvidia/llama-3.2-nemoretriever-1b-vlm-embed-v1",
      "snowflake/arctic-embed-l",
      "nvidia/nvclip",
      "nvidia/ai-synthetic-video-detector",
      "nvidia/llama-3.1-nemoguard-8b-topic-control",
      "nvidia/llama-3.1-nemotron-safety-guard-8b-v3",
      "nvidia/nemotron-3.5-content-safety",
      "fastino/gliner2-pii",
      "perplexity-ai/pplx-decider-v1.3",
      "nvidia/ising-calibration-1.5-31b",
      "bigcode/starcoder2-15b",
    ]) {
      expect(isChatModelId(id), id).toBe(false);
    }
  });
});

describe("rowToModel", () => {
  it("maps a documented vision + thinking row onto the built-in model shape", () => {
    const model = rowToModel({
      id: "moonshotai/kimi-k3.1-pro",
      context_window: 1048576,
      model_type: "vlm",
      supports_thinking: true,
      supports_structured_output: true,
      supports_tools: true,
    });

    expect(model.id).toBe("moonshotai/kimi-k3.1-pro");
    expect(model.name).toBe("Kimi K3.1 Pro");
    expect(model.api).toBe("openai-completions");
    expect(model.provider).toBe("nvidia");
    expect(model.input).toEqual(["text", "image"]);
    expect(model.reasoning).toBe(true);
    expect(model.contextWindow).toBe(1048576);
    expect(model.headers).toEqual({ "NVCF-POLL-SECONDS": "3600" });
  });

  it("falls back to pi's own defaults for limits the listing does not report", () => {
    const model = rowToModel({ id: "nvidia/nemotron-3.5-bolt-e4b" });

    expect(model.name).toBe("Nemotron 3.5 Bolt E4b");
    expect(model.input).toEqual(["text"]);
    expect(model.reasoning).toBe(false);
    expect(model.contextWindow).toBe(128000);
    expect(model.maxTokens).toBe(16384);
  });
});

describe("registerNvidiaProvider", () => {
  it("registers the lib's own roster instantly, without touching the network", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { api, registered } = captureApi();

    await registerNvidiaProvider(api);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(registered).toHaveLength(1);
    expect(registered[0].name).toBe("nvidia");
    // The lib's built-in roster, untouched: identity and auth stay the lib's.
    expect(registered[0].config.apiKey).toBeUndefined();
    expect(registered[0].config.baseUrl).toBeUndefined();
    expect(registered[0].config.name).toBeUndefined();
    // The lib's per-model header, declared once at provider level so a model
    // fetched later carries it too (extension models lose `headers` when the
    // roster is composed).
    expect(registered[0].config.headers).toEqual({ "NVCF-POLL-SECONDS": "3600" });
    expect(registered[0].config.models.length).toBeGreaterThan(0);
    expect(registered[0].config.models.map((m: { id: string }) => m.id)).toContain(
      "nvidia/nemotron-3-ultra-550b-a55b",
    );
  });

  it("skips the listing when pi refreshes offline", async () => {
    const fetchSpy = mockListing([]);
    const { api, registered } = captureApi();
    await registerNvidiaProvider(api);

    const models = await registered[0].config.refreshModels(refreshContext(false));

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(models).toEqual(registered[0].config.models);
  });

  it("merges new chat models and leaves embeddings and known ids alone", async () => {
    // Use models NOT in the built-in roster (the built-in roster already has
    // moonshotai/kimi-k3.1-pro and nvidia/nemotron-3.5-bolt-e4b).
    mockListing([
      { id: "nvidia/nemotron-3-ultra-550b-a55b" }, // already in the built-in roster
      { id: "google/gemma-3-27b-it", context_window: 1048576, model_type: "vlm", supports_thinking: true },
      { id: "minimaxai/minimax-m3.1-pro", context_window: 1048576 },
      { id: "nvidia/embed-qa-4" }, // not a chat model — must not reach the roster
      { id: "nvidia/llama-3.1-nemotron-safety-guard-8b-v3" }, // classifier — must not either
    ]);
    const { api, registered } = captureApi();
    await registerNvidiaProvider(api);
    const before: string[] = registered[0].config.models.map((m: { id: string }) => m.id);

    const models = await registered[0].config.refreshModels(refreshContext(true));
    const ids: string[] = models.map((m: { id: string }) => m.id);

    expect(ids).toContain("google/gemma-3-27b-it");
    expect(ids).toContain("minimaxai/minimax-m3.1-pro");
    expect(ids).not.toContain("nvidia/embed-qa-4");
    expect(ids).not.toContain("nvidia/llama-3.1-nemotron-safety-guard-8b-v3");
    // Every built-in id survives exactly once.
    for (const id of before) {
      expect(ids.filter((candidate) => candidate === id)).toHaveLength(1);
    }
    expect(ids.length).toBe(before.length + 2);
  });

  it("keeps the last roster when the listing fails", async () => {
    mockListing(new Error("getaddrinfo ENOTFOUND integrate.api.nvidia.com"));
    const { api, registered } = captureApi();
    await registerNvidiaProvider(api);
    const before = registered[0].config.models;

    const models = await registered[0].config.refreshModels(refreshContext(true));

    expect(models).toEqual(before);
  });
});
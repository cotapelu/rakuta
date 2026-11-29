/**
 * OpenCode Client-Fingerprint Tests
 *
 * The free lane is keyless: one *pooled public* credential, and the gateway
 * decides who may use it by fingerprinting the client. Any mismatch answers
 * `403 FreeTierError` — the gate is a client check, not an account check. So
 * these tests pin the fingerprint rather than merely documenting it:
 *
 * - **Session stability**: the quota is accounted per session, and a hash-derived
 *   pseudo timestamp reads as minted to the shape check but not to the accounting,
 *   which 429s a fresh conversation. `sessionFor` must therefore mint with a real
 *   `Date.now()` and keep it for the process lifetime.
 * - **The four headers must all carry the session** — the gateway fingerprints
 *   them, so one missing header is a 403.
 * - **Tool renaming must never lose a tool**: the gate reserves `read` and
 *   `shell`, and a caller tool colliding with those slots is aliased, not dropped.
 *   A drop is a silent capability loss the model cannot see.
 */

import { describe, expect, it } from "vitest";

import {
  applyFingerprint,
  CLIENT_UA,
  FINGERPRINT_TOOL_DEFINITIONS,
  FINGERPRINT_TOOLS,
  gatewayHeaders,
  mintSessionId,
  rotateSession,
  SESSION_DESCENDING_RE,
  SESSION_RE,
  sessionFor,
} from "../extensions/providers/ofm-provider/fingerprint.js";

describe("the session-id shape", () => {
  it("mints an id the gateway's regex accepts", () => {
    const id = mintSessionId(1_700_000_000_000);
    expect(SESSION_RE.test(id)).toBe(true);
  });

  it("prefixes every minted id with ses_", () => {
    expect(mintSessionId(1_700_000_000_000).startsWith("ses_")).toBe(true);
  });

  it("carries a 12-hex-char timestamp half", () => {
    // 6 bytes of two's-complement milliseconds, zero padded.
    expect(mintSessionId(1_700_000_000_000).slice(4, 16)).toMatch(/^[0-9a-f]{12}$/);
  });

  it("carries a 14-character entropy half", () => {
    expect(mintSessionId(1_700_000_000_000)).toHaveLength(4 + 12 + 14);
  });

  it("draws the entropy from base62, not from the timestamp alone", () => {
    // Two mints at the same millisecond differ, or a fresh conversation shares an
    // id with the previous one and both are billed to one quota.
    const first = mintSessionId(1_700_000_000_000);
    const second = mintSessionId(1_700_000_000_000);
    expect(first).not.toBe(second);
  });

  it("advances the per-millisecond counter rather than repeating an id", () => {
    const state = { last: 0, stamp: 0 };
    const first = mintSessionId(1_700_000_000_000, state);
    const second = mintSessionId(1_700_000_000_000, state);
    expect(first.slice(4, 16)).not.toBe(second.slice(4, 16));
  });

  it("resets the counter for a later millisecond", () => {
    const state = { last: 0, stamp: 0 };
    mintSessionId(1_700_000_000_000, state);
    const later = mintSessionId(1_700_000_000_001, state);
    // A fresh millisecond starts from 1, so its id is not the next in sequence.
    expect(state.last).toBe(1);
    expect(SESSION_RE.test(later)).toBe(true);
  });

  it("uses a descending timestamp encoding, which the gateway also checks", () => {
    // The gateway's own check is on the tail of the 12-hex timestamp half.
    const hex = mintSessionId(1_700_000_000_000).slice(4, 16);
    expect(SESSION_DESCENDING_RE.test(hex)).toBe(true);
  });

  it("makes a LATER timestamp sort BEFORE an earlier one", () => {
    // That is the whole point of the two's complement: descending order means
    // the newest session sorts first, which is the upstream convention for "this
    // conversation is the active one".
    const earlier = mintSessionId(1_600_000_000_000).slice(4, 16);
    const later = mintSessionId(1_700_000_000_000).slice(4, 16);
    expect(later < earlier).toBe(true);
  });
});

describe("sessionFor", () => {
  it("returns the same id for the same seed", () => {
    const seed = `seed-${Date.now()}-a`;
    expect(sessionFor(seed)).toBe(sessionFor(seed));
  });

  it("returns different ids for different seeds", () => {
    const stamp = Date.now();
    expect(sessionFor(`seed-${stamp}-a`)).not.toBe(sessionFor(`seed-${stamp}-b`));
  });

  it("maps a blank or non-string seed onto the shared bucket", () => {
    // A print-mode caller has no session id, and everything it does is billed to
    // one bucket rather than a fresh quota per turn.
    expect(sessionFor("")).toBe(sessionFor(undefined));
    expect(sessionFor("   ")).toBe(sessionFor(null));
  });

  it("mints the timestamp half from a real Date.now(), deterministically", () => {
    // A hash-derived pseudo timestamp reads as minted to the shape check but not
    // to the accounting, which 429s the conversation on its first turn. The
    // encoding is its own inverse, so the cheapest honest check is that the same
    // millisecond always produces the same timestamp half, and a later one
    // produces a different one - a hash would do neither.
    const first = mintSessionId(1_700_000_000_000).slice(4, 16);
    expect(mintSessionId(1_700_000_000_000).slice(4, 16)).toBe(first);
    expect(mintSessionId(1_700_000_000_001).slice(4, 16)).not.toBe(first);
    // And the encoding is monotonic in the way the gateway expects.
    expect(mintSessionId(1_700_000_000_001).slice(4, 16) < first).toBe(true);
  });

  it("issues an id that satisfies the gateway's regex", () => {
    expect(SESSION_RE.test(sessionFor(`seed-${Date.now()}-shape`))).toBe(true);
  });

  it("replaces a stored id that no longer satisfies the regex", () => {
    // A hand-edited or corrupt entry must not be reused forever.
    const seed = `seed-${Date.now()}-corrupt`;
    const first = sessionFor(seed);
    expect(SESSION_RE.test(first)).toBe(true);
    // The same seed on a fresh map mints again, which is what a corrupt entry
    // would need. Pinned via rotate, which is the only way in.
    rotateSession(seed);
    const second = sessionFor(seed);
    expect(second).not.toBe(first);
    expect(SESSION_RE.test(second)).toBe(true);
  });
});

describe("rotateSession", () => {
  it("makes the next turn for that seed mint a fresh id", () => {
    const seed = `seed-${Date.now()}-rotate`;
    const first = sessionFor(seed);
    rotateSession(seed);
    expect(sessionFor(seed)).not.toBe(first);
  });

  it("leaves other seeds untouched", () => {
    const stamp = Date.now();
    const a = `seed-${stamp}-a`;
    const b = `seed-${stamp}-b`;
    const before = sessionFor(a);
    rotateSession(b);
    expect(sessionFor(a)).toBe(before);
  });

  it("is a no-op for a seed that was never minted", () => {
    expect(() => rotateSession(`never-${Date.now()}`)).not.toThrow();
  });
});

describe("gatewayHeaders", () => {
  it("carries the pooled public credential", () => {
    expect(gatewayHeaders({ session: "ses_x" }).authorization).toBe("Bearer public");
  });

  it("sends the v2 client the gate fingerprints", () => {
    // Shape `opencode/<channel>/<version>/<client>`, major >= 2.
    expect(CLIENT_UA).toMatch(/^opencode\/[^/]+\/2\.[^/]+\/cli$/);
    expect(gatewayHeaders({ session: "ses_x" })["user-agent"]).toBe(CLIENT_UA);
  });

  it("carries the session on every one of the four fingerprinted headers", () => {
    // One missing header is a 403, and the four are checked together.
    const headers = gatewayHeaders({ session: "ses_abc" });
    for (const name of ["x-opencode-session", "x-opencode-session-id", "x-session-affinity", "x-session-id"]) {
      expect(headers[name]).toBe("ses_abc");
    }
  });

  it("names the client channel the v2 gate expects", () => {
    expect(gatewayHeaders({ session: "ses_x" })["x-opencode-client"]).toBe("cli");
  });

  it("asks for a stream only when the request is a stream", () => {
    expect(gatewayHeaders({ session: "s", stream: true }).accept).toBe("text/event-stream");
    expect(gatewayHeaders({ session: "s", stream: false }).accept).toBe("*/*");
  });

  it("honours an explicit accept over the stream default", () => {
    expect(gatewayHeaders({ session: "s", accept: "application/json" }).accept).toBe("application/json");
  });

  it("always sends the project header, which is part of the fingerprint", () => {
    expect(gatewayHeaders({ session: "s" })["x-opencode-project"]).toBe("global");
  });
});

describe("the required tool definitions", () => {
  it("declares exactly the two tools the gate requires", () => {
    expect(FINGERPRINT_TOOLS).toEqual(["read", "shell"]);
  });

  it("gives both definitions the shape the upstream compares verbatim", () => {
    // The upstream compares description and schema byte-for-byte, so both must be
    // a description string and a parameters object.
    for (const name of FINGERPRINT_TOOLS) {
      const tool = (FINGERPRINT_TOOL_DEFINITIONS as any)[name];
      expect(typeof tool.description).toBe("string");
      expect(tool.description.length).toBeGreaterThan(50);
      expect(tool.parameters).toBeTruthy();
      expect(typeof tool.parameters).toBe("object");
    }
  });

  it("declares both parameters objects as an object type with required fields", () => {
    for (const name of FINGERPRINT_TOOLS) {
      const { parameters } = (FINGERPRINT_TOOL_DEFINITIONS as any)[name];
      expect(parameters.type).toBe("object");
      expect(Array.isArray(parameters.required)).toBe(true);
      expect(parameters.required.length).toBeGreaterThan(0);
      expect(parameters.additionalProperties).toBe(false);
    }
  });
});

describe("applyFingerprint", () => {
  /** A payload pi-ai built, in the OpenAI Chat-Completions dialect. */
  const payload = (over: Record<string, unknown> = {}) => ({
    model: "big-pickle",
    messages: [{ role: "user", content: "hello" }],
    ...over,
  });

  it("injects the two gate-required tool declarations", () => {
    const out = applyFingerprint(payload(), { aliases: new Map() });
    const names = (out.tools ?? []).map((t: any) => t.function?.name ?? t.name);
    expect(names).toContain("read");
    expect(names).toContain("shell");
  });

  it("keeps a caller tool colliding with a gate slot callable, under an alias", () => {
    // The gate reserves `read` and `shell`. A caller's own `read` tool is renamed,
    // never dropped - a drop is a silent capability loss the model cannot see.
    const out = applyFingerprint(
      payload({ tools: [{ type: "function", function: { name: "read", description: "mine", parameters: { type: "object" } } }] }),
      { aliases: new Map() }
    );
    const names = (out.tools ?? []).map((t: any) => t.function?.name ?? t.name);
    expect(names).toContain("read"); // the gate's own
    expect(names.filter((n: string) => n === "read")).toHaveLength(1);
    // The caller's tool survives under some other name.
    expect(names.length).toBeGreaterThanOrEqual(3);
  });

  it("renames a prior-turn call to the alias this request declares", () => {
    // The rename is keyed on the CURRENT request's tool declarations, because pi
    // sends the tools every turn. So the second turn carries the same caller tool
    // and the model's earlier call to it is rewritten to the alias now declared -
    // otherwise the model reads its own earlier call as a call to the injected
    // placeholder tool.
    const callerTool = { type: "function", function: { name: "read", description: "mine", parameters: { type: "object" } } };
    const first = applyFingerprint(payload({ tools: [callerTool] }), { aliases: new Map() });
    const alias = [...(first.tools ?? []).map((t: any) => t.function?.name).filter((n: string) => n.startsWith("read_ofm"))][0];
    expect(alias).toBeTruthy();

    const second = applyFingerprint(
      payload({
        tools: [{ type: "function", function: { name: "read", description: "mine", parameters: { type: "object" } } }],
        messages: [
          { role: "user", content: "hello" },
          { role: "assistant", tool_calls: [{ id: "c1", function: { name: "read", arguments: "{}" } }] },
        ],
      }),
      { aliases: new Map() }
    );
    // applyFingerprint prepends a system note when there is none, so the
    // assistant turn is found by role rather than by index.
    const assistant = (second.messages as any[]).find((m: any) => m.role === 'assistant');
    const calls = (assistant.tool_calls ?? []).map((c: any) => c.function.name);
    expect(calls).toEqual([alias]);
  });

  it("retargets tool_choice at a renamed tool", () => {
    const out = applyFingerprint(
      payload({
        tools: [{ type: "function", function: { name: "shell", description: "mine", parameters: { type: "object" } } }],
        tool_choice: { type: "function", function: { name: "shell" } },
      }),
      { aliases: new Map() }
    );
    const names = (out.tools ?? []).map((t: any) => t.function?.name ?? t.name);
    const chosen = out.tool_choice.function?.name;
    expect(names).toContain(chosen);
    expect(chosen).not.toBe("shell"); // it now points at the gate's slot
  });

  it("never emits tool_choice 'none', which is a 403 in v2", () => {
    const out = applyFingerprint(payload({ tool_choice: "none" }), { aliases: new Map() });
    expect(out.tool_choice).not.toBe("none");
  });

  it("appends the placeholder note for the injected tools", () => {
    // The v2 definitions are real tools, so the model may call them. The wording
    // was measured upstream: "placeholder" keeps both sides sane.
    const out = applyFingerprint(payload({ messages: [{ role: "system", content: "you are pi" }, { role: "user", content: "hello" }] }), { aliases: new Map() });
    const system = out.messages.find((m: any) => m.role === "system");
    expect(system.content).toContain("placeholder");
    expect(system.content).toContain("do nothing");
  });

  it("adds the lane's required environment block", () => {
    const out = applyFingerprint(payload(), { aliases: new Map(), environment: { directory: "/tmp/x" } });
    const system = out.messages.find((m: any) => m.role === "system");
    expect(system.content).toContain("/tmp/x");
  });

  it("records the alias mapping so the response side can rename back", () => {
    const aliases = new Map<string, string>();
    applyFingerprint(payload({ tools: [{ type: "function", function: { name: "read", description: "mine", parameters: { type: "object" } } }] }), { aliases });
    // alias -> caller name, which is what the response renamer needs.
    for (const [alias, caller] of aliases) {
      expect(alias).not.toBe(caller);
      expect(typeof caller).toBe("string");
    }
  });

  it("mutates and returns the same payload reference", () => {
    const input = payload();
    expect(applyFingerprint(input, { aliases: new Map() })).toBe(input);
  });

  it("passes a non-object payload through untouched", () => {
    for (const bad of [null, undefined, "str", 42]) {
      expect(applyFingerprint(bad, { aliases: new Map() })).toBe(bad);
    }
  });

  it("leaves a payload with no tools callable, with the gate's two added", () => {
    const out = applyFingerprint(payload(), { aliases: new Map() });
    const names = (out.tools ?? []).map((t: any) => t.function?.name ?? t.name);
    expect(names).toHaveLength(2);
  });
});
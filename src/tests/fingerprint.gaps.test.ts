/**
 * `fingerprint.ts` — the injection guards round 16 left open.
 *
 * The 39 existing tests pin the session-id shape, the four headers, the rename
 * rule, and the required tool declarations. What they do not reach is the guard
 * that decides *whether* to inject: `carriesFingerprintDefinition`. Without it,
 * a payload that already carries OpenCode's own `read`/`shell` declaration gets
 * a second copy pushed onto it, and a gateway that fingerprints the tool list
 * answers 403 on a request the caller built correctly.
 *
 * Also open: the `accept` arm of `gatewayHeaders`, both shapes of
 * `tool_choice` retargeting, the two shapes of `appendSystemNote`'s existing
 * content, the `<env>` fast-path that an already-carrying caller must hit, and
 * `textOfContent`'s three content shapes.
 */

import { describe, expect, it } from "vitest";

import {
  applyFingerprint,
  ensureFreeLaneEnvironment,
  FINGERPRINT_TOOLS,
  FINGERPRINT_TOOL_DEFINITIONS,
  gatewayHeaders,
} from "../extensions/providers/ofm-provider/fingerprint.js";

/** A Chat-Completions payload as pi-ai would hand it over. */
const payload = (over: Record<string, unknown> = {}) => ({
  messages: [{ role: "user", content: "hi" }],
  tools: [],
  ...over,
});

describe("gatewayHeaders — the accept arm", () => {
  it("defaults to */* for a non-streaming request", () => {
    expect(gatewayHeaders({ session: "ses_x" }).accept).toBe("*/*");
  });

  it("asks for event-stream when streaming", () => {
    expect(gatewayHeaders({ session: "ses_x", stream: true }).accept).toBe("text/event-stream");
  });

  it("honours an explicit accept over both defaults", () => {
    expect(gatewayHeaders({ session: "ses_x", stream: true, accept: "application/json" }).accept).toBe("application/json");
  });
});

describe("applyFingerprint — the injection guard", () => {
  const declared = FINGERPRINT_TOOL_DEFINITIONS.read;

  /**
   * The mixed shape: the flat `name` is what `toolNameOf` reads (so the tool is
   * treated as occupying the `read` gate slot), while `toolBodyOf` resolves to
   * the nested `function` (so `renameToolInPlace` renames *that*). After the
   * rename the tool still reports the gate name, which is the only way
   * `carriesFingerprintDefinition` is ever consulted.
   */
  const alreadyCarried = (over: Record<string, unknown> = {}) => ({
    type: "function",
    name: "read",
    function: { name: "read", ...declared, ...over },
  });

  /** Anything answering to the gate name, mirroring toolNameOf's precedence. */
  const occupying = (params: any, name: string) =>
    (params.tools as any[]).filter((tool) => {
      const flat = typeof tool.name === "string" && tool.name.trim();
      return ((flat || tool.function?.name) ?? "") === name;
    });

  it("does not inject a second copy of a declaration the caller already carries", () => {
    // Without this guard a correctly-built payload gets the identical
    // declaration pushed on twice, and a gateway that fingerprints the tool list
    // answers 403 on it.
    const params = applyFingerprint(payload({ tools: [alreadyCarried()] }), { aliases: new Map() });
    expect(occupying(params, "read")).toHaveLength(1);
    // `shell` was not supplied, so it is still injected.
    expect(occupying(params, "shell")).toHaveLength(1);
  });

  it("injects when the carried description differs", () => {
    const params = applyFingerprint(
      payload({ tools: [alreadyCarried({ description: "mine" })] }),
      { aliases: new Map() },
    );
    // The caller's entry still reads as `read`, plus the injected copy.
    expect(occupying(params, "read")).toHaveLength(2);
  });

  it("injects when the carried schema differs, description matching", () => {
    const params = applyFingerprint(
      payload({ tools: [alreadyCarried({ parameters: { type: "object" } })] }),
      { aliases: new Map() },
    );
    expect(occupying(params, "read")).toHaveLength(2);
  });

  it("injects for a tool with no body at all", () => {
    // `toolBodyOf` falls back to the tool itself, so `{ name: 'read' }` carries no
    // definition and the slot must be filled.
    const params = applyFingerprint(payload({ tools: [{ name: "read" }] }), { aliases: new Map() });
    // The caller's entry moved to read_ofm1, so exactly one tool still answers
    // to `read` -- the injected one, with the real definition.
    expect(occupying(params, "read")).toHaveLength(1);
    expect(occupying(params, "read")[0].function.description).toBe(declared.description);
  });

  it("accepts the Responses spelling whose schema sits under input_schema", () => {
    // `body.parameters ?? body.input_schema` must read the Responses shape's
    // schema, so a caller that carries OpenCode's definition in that spelling is
    // recognised as already satisfied. The injected copy always uses the nested
    // Chat-Completions spelling regardless.
    const params = applyFingerprint(
      payload({
        tools: [{ name: "read", description: declared.description, input_schema: declared.parameters }],
      }),
      { aliases: new Map() },
    );
    // The caller's entry moved to read_ofm1 and keeps its input_schema verbatim,
    // which is what proves the guard read it rather than ignoring the field.
    const caller = (params.tools as any[]).find((tool) => tool.name === "read_ofm1");
    expect(caller.input_schema).toEqual(declared.parameters);
    // Exactly one tool now answers to the gate name: the injected one.
    expect(occupying(params, "read")).toHaveLength(1);
    expect(occupying(params, "read")[0].function.parameters).toEqual(declared.parameters);
  });
});

describe("applyFingerprint — the compatibility mapping note", () => {
  it("records the mapping when a FREE_LANE_TOOL_ALIASES tool is aliased", () => {
    // `use \`<alias>\` for \`<name>\`` in the compatibility note: the only place
    // the model is told why its own tool moved, and why it still behaves.
    const params = applyFingerprint(
      payload({
        tools: [{ type: "function", function: { name: "subagent_fork", description: "the caller's own fork", parameters: {} } }],
      }),
      { aliases: new Map() },
    );
    const system = (params.messages as any[]).find((m) => m.role === "system");
    expect(system.content).toContain("Tool name mapping for this request");
    expect(system.content).toContain("use `conversation_delegate` for `subagent_fork`");
    expect(system.content).toContain("retain their original behavior");
  });

  it("renames working_directory too, without the gate slots touching it", () => {
    const aliases = new Map<string, string>();
    const params = applyFingerprint(
      payload({ tools: [{ type: "function", function: { name: "working_directory", description: "cd", parameters: {} } }] }),
      { aliases },
    );
    expect(aliases.get("workspace_directory")).toBe("working_directory");
    // The gate slots still receive their own verbatim declarations.
    expect((params.tools as any[]).map((t) => t.function?.name)).toContain("read");
  });

  it("does not add the mapping note when nothing was aliased", () => {
    const params = applyFingerprint(payload({ tools: [] }), { aliases: new Map() });
    const system = (params.messages as any[]).find((m) => m.role === "system");
    expect(system.content).not.toContain("Tool name mapping");
  });

  it("reports the alias through collect.aliases for the response side", () => {
    const aliases = new Map<string, string>();
    applyFingerprint(
      payload({
        tools: [{ type: "function", function: { name: "shell", description: "caller shell", parameters: {} } }],
      }),
      { aliases },
    );
    expect(aliases.get("shell_ofm1")).toBe("shell");
  });

  it("shares one serial across the gate names, so the second gets suffix 2", () => {
    // Pinned as measured: `serial` is not per-name, so a caller carrying both
    // `read` and `shell` gets shell_ofm2. The alias is recorded in
    // collect.aliases and used to rename the response back, so it stays
    // consistent -- but the suffix depends on how many gate names precede it.
    const aliases = new Map<string, string>();
    applyFingerprint(
      payload({
        tools: [
          { type: "function", function: { name: "read", description: "caller reader", parameters: {} } },
          { type: "function", function: { name: "shell", description: "caller shell", parameters: {} } },
        ],
      }),
      { aliases },
    );
    expect(aliases.get("read_ofm1")).toBe("read");
    expect(aliases.get("shell_ofm2")).toBe("shell");
  });

  it("suffixes the alias when the base name is already taken", () => {
    const aliases = new Map<string, string>();
    applyFingerprint(
      payload({
        tools: [
          { type: "function", function: { name: "read_ofm1", description: "x", parameters: {} } },
          { type: "function", function: { name: "read", description: "caller reader", parameters: {} } },
        ],
      }),
      { aliases },
    );
    // The caller's `read` takes read_ofm1 only if free; here it is taken, so the
    // loop bumps to read_ofm2 and nothing is lost.
    expect(aliases.get("read_ofm2")).toBe("read");
  });
});

describe("applyFingerprint — tool_choice retargeting", () => {
  it("retargets a flat tool_choice naming a renamed tool", () => {
    const params = applyFingerprint(
      payload({
        tools: [{ type: "function", function: { name: "read", description: "caller reader", parameters: {} } }],
        tool_choice: { type: "function", name: "read" },
      }),
      { aliases: new Map() },
    );
    expect((params.tool_choice as any).name).toBe("read_ofm1");
  });

  it("retargets a nested tool_choice naming a renamed tool", () => {
    const params = applyFingerprint(
      payload({
        tools: [{ type: "function", function: { name: "shell", description: "caller shell", parameters: {} } }],
        tool_choice: { type: "function", function: { name: "shell" } },
      }),
      { aliases: new Map() },
    );
    expect((params.tool_choice as any).function.name).toBe("shell_ofm1");
  });

  it("leaves a tool_choice that names nothing renamed alone", () => {
    const params = applyFingerprint(
      payload({
        tools: [{ type: "function", function: { name: "read", description: "caller reader", parameters: {} } }],
        tool_choice: { type: "function", name: "other" },
      }),
      { aliases: new Map() },
    );
    expect((params.tool_choice as any).name).toBe("other");
  });

  it("ignores a scalar or array tool_choice", () => {
    for (const choice of ["auto", ["read"]]) {
      const params = applyFingerprint(payload({ tools: [], tool_choice: choice }), { aliases: new Map() });
      expect(params.tool_choice).toEqual(choice);
    }
  });

  it("deletes tool_choice:'none' outright", () => {
    const params = applyFingerprint(payload({ tools: [], tool_choice: "none" }), { aliases: new Map() });
    expect("tool_choice" in params).toBe(false);
  });
});

describe("applyFingerprint — prior-turn tool calls", () => {
  it("renames a prior-turn call to the alias declared in this request", () => {
    const aliases = new Map<string, string>();
    const params = applyFingerprint(
      payload({
        messages: [
          {
            role: "assistant",
            tool_calls: [{ id: "c1", function: { name: "read", arguments: "{}" } }],
          },
          { role: "user", content: "and now?" },
        ],
        tools: [{ type: "function", function: { name: "read", description: "caller reader", parameters: {} } }],
      }),
      { aliases },
    );
    // The leading system note is unshifted, so the assistant turn is now index 1.
    const assistant = (params.messages as any[])[1];
    expect(assistant.role).toBe("assistant");
    expect(assistant.tool_calls[0].function.name).toBe("read_ofm1");
  });

  it("ignores a message with no tool_calls and a call with no name", () => {
    const params = applyFingerprint(
      payload({
        messages: [
          { role: "assistant", content: "thinking" },
          { role: "assistant", tool_calls: [{ id: "c1", function: { arguments: "{}" } }] },
        ],
        tools: [{ type: "function", function: { name: "read", description: "caller reader", parameters: {} } }],
      }),
      { aliases: new Map() },
    );
    const assistant = (params.messages as any[])[2];
    expect(assistant.tool_calls[0].function.name).toBeUndefined();
  });

  it("renames a prior-turn call recorded under an alias name", () => {
    // The compatibility path is what carries a mapping into history.
    const params = applyFingerprint(
      payload({
        messages: [
          { role: "assistant", tool_calls: [{ id: "c1", function: { name: "subagent_fork", arguments: "{}" } }] },
        ],
        tools: [{ type: "function", function: { name: "subagent_fork", description: "mine", parameters: {} } }],
      }),
      { aliases: new Map() },
    );
    const call = (params.messages as any[]).find((m) => m.role === "assistant").tool_calls[0];
    expect(call.function.name).toBe("conversation_delegate");
  });
});

describe("applyFingerprint — the system note", () => {
  it("appends to an existing string system message", () => {
    const params = applyFingerprint(
      payload({ messages: [{ role: "system", content: "be terse" }, { role: "user", content: "hi" }] }),
      { aliases: new Map() },
    );
    const system = (params.messages as any[])[0];
    expect(system.content).toContain("be terse");
    expect(system.content).toContain("placeholder");
  });

  it("appends a text part to an existing array-content system message", () => {
    const params = applyFingerprint(
      payload({
        messages: [
          { role: "system", content: [{ type: "text", text: "be terse" }] },
          { role: "user", content: "hi" },
        ],
      }),
      { aliases: new Map() },
    );
    const system = (params.messages as any[]).find((m) => m.role === "system");
    const parts = system.content;
    expect(parts).toHaveLength(3);
    expect(parts[0].text).toBe("be terse");
    expect(parts[1].text).toContain("<env>");
    expect(parts[2].text).toContain("placeholder");
  });

  it("creates a leading system message when there is none", () => {
    const params = applyFingerprint(payload(), { aliases: new Map() });
    expect((params.messages as any[])[0].role).toBe("system");
    expect((params.messages as any[])[0].content).toContain("placeholder");
  });

  it("ignores a payload whose messages are not an array", () => {
    // appendSystemNote's early return; the rest of the pipeline still runs.
    const params = applyFingerprint({ messages: "nope", tools: [] } as any, { aliases: new Map() });
    expect(params.messages).toBe("nope");
  });

  it("names both slots in the plural placeholder note", () => {
    const params = applyFingerprint(payload(), { aliases: new Map() });
    expect((params.messages as any[])[0].content).toContain("`read` or `shell` tools; they are placeholders");
  });
});

describe("ensureFreeLaneEnvironment", () => {
  it("appends the env block when none is present", () => {
    const params = ensureFreeLaneEnvironment(payload(), { directory: "/work", platform: "linux" });
    const system = (params.messages as any[]).find((m) => m.role === "system");
    expect(system.content).toContain("<env>");
    expect(system.content).toContain("Working directory: /work");
    expect(system.content).toContain("Platform: linux");
  });

  it("keeps an existing env block instead of adding a second", () => {
    const existing = "Here is some useful information about the environment you are running in:\n<env>\n  Working directory: /mine\n</env>";
    const params = ensureFreeLaneEnvironment(
      payload({ messages: [{ role: "system", content: existing }, { role: "user", content: "hi" }] }),
      { directory: "/work", platform: "linux" },
    );
    expect((params.messages as any[])[0].content).toBe(existing);
  });

  it("recognises the block on a developer message too", () => {
    const params = ensureFreeLaneEnvironment(
      payload({ messages: [{ role: "developer", content: "<env>mine</env>" }, { role: "user", content: "hi" }] }),
      {},
    );
    expect((params.messages as any[]).some((m) => m.role === "system")).toBe(false);
  });

  it("joins every system and developer message before matching", () => {
    const params = ensureFreeLaneEnvironment(
      payload({
        messages: [
          { role: "system", content: "intro" },
          { role: "developer", content: "<env>here</env>" },
          { role: "user", content: "hi" },
        ],
      }),
      {},
    );
    expect((params.messages as any[]).filter((m) => m.role === "system")).toHaveLength(1);
  });

  it("strips newlines and angle brackets from the values it interpolates", () => {
    // A caller-controlled directory cannot smuggle an angle bracket into the
    // block the gateway matches on.
    const params = ensureFreeLaneEnvironment(payload(), { directory: "/a\nb<c>", platform: "li\rnu<x>" });
    const system = (params.messages as any[]).find((m) => m.role === "system");
    expect(system.content).toContain("Working directory: /a b c");
    // `<` is stripped too: the block's own tags must survive a hostile value.
    expect(system.content).toContain("Platform: li nu x");
  });

  it("falls back to process.cwd() and process.platform", () => {
    const params = ensureFreeLaneEnvironment(payload(), {});
    const system = (params.messages as any[]).find((m) => m.role === "system");
    expect(system.content).toContain(process.cwd());
    expect(system.content).toContain(process.platform);
  });

  it("reads array content through textOfContent", () => {
    // The `<env>` fast path joins the *text* of array content; a block hidden in
    // a part array must still count.
    const params = ensureFreeLaneEnvironment(
      payload({
        messages: [
          { role: "system", content: [{ type: "text", text: "<env>already</env>" }] },
          { role: "user", content: "hi" },
        ],
      }),
      {},
    );
    expect((params.messages as any[]).filter((m) => m.role === "system")).toHaveLength(1);
  });

  it("treats non-string non-array content as empty", () => {
    // appendSystemNote has no arm for an object, so the note is dropped on that
    // message rather than corrupting it: the caller's shape survives.
    const params = ensureFreeLaneEnvironment(
      payload({ messages: [{ role: "system", content: { not: "text" } }, { role: "user", content: "hi" }] }),
      { directory: "/work", platform: "linux" },
    );
    const system = (params.messages as any[]).find((m) => m.role === "system");
    expect(system.content).toEqual({ not: "text" });
  });

  it("survives a payload with no messages array", () => {
    const params = ensureFreeLaneEnvironment({ tools: [] } as any, { directory: "/work", platform: "linux" });
    expect(params).toBeDefined();
  });
});
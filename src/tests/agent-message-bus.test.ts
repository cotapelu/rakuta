/**
 * Agent Message Bus Tests
 *
 * `agent-message-bus.ts` was at 77.77% — the channel every child agent in a team
 * reads and writes. It is the *shared* state of the whole multi-agent surface,
 * which is exactly the category this project's concurrency guidance says to
 * analyse: **shared variables**, and whether a caller can reach through a
 * returned handle to mutate what they were handed.
 *
 * Three behaviours are pinned, and each is a silent failure rather than a crash:
 *
 * 1. **`limit` is a truthy check, not a numeric guard.** `limit: 0` is falsy, so
 *    it means *no limit* rather than *zero messages*. That is counter-intuitive
 *    in exactly the direction that loses messages.
 * 2. **`getMessages` returns the live array, not a copy.** A caller that mutates
 *    the result mutates the channel. Pinned deliberately, because whether it is
 *    a bug or a boundary is a property worth stating rather than discovering.
 * 3. **`sendMessage` broadcasts as `parent`.** The recipient argument is accepted
 *    and dropped, so a caller who believes it addressed one agent has in fact
 *    told the channel.
 */

import { describe, expect, it } from "vitest";

import { AgentMessageBus } from "../extensions/team/agent-message-bus.js";

type Message = { from: string; content: string; timestamp: number };

describe("publish", () => {
  it("appends a message with its sender and a timestamp", () => {
    const bus = new AgentMessageBus();
    const before = Date.now();
    bus.publish("ch", "parent", "hello");
    const after = Date.now();

    const [msg] = bus.getMessages("ch");
    expect(msg.from).toBe("parent");
    expect(msg.content).toBe("hello");
    expect(msg.timestamp).toBeGreaterThanOrEqual(before);
    expect(msg.timestamp).toBeLessThanOrEqual(after);
  });

  it("appends in order, oldest first", () => {
    const bus = new AgentMessageBus();
    bus.publish("ch", "a", "one");
    bus.publish("ch", "b", "two");
    expect(bus.getMessages("ch").map((m) => m.content)).toEqual(["one", "two"]);
  });

  it("creates the channel on first publish", () => {
    const bus = new AgentMessageBus();
    expect(bus.getMessages("new")).toEqual([]);
    bus.publish("new", "a", "x");
    expect(bus.getMessages("new")).toHaveLength(1);
  });

  it("keeps channels independent", () => {
    const bus = new AgentMessageBus();
    bus.publish("one", "a", "x");
    bus.publish("two", "b", "y");
    expect(bus.getMessages("one")).toHaveLength(1);
    expect(bus.getMessages("two")).toHaveLength(1);
    expect(bus.getMessages("two")[0].content).toBe("y");
  });
});

describe("sendMessage", () => {
  it("broadcasts to the channel as parent, dropping the recipient", () => {
    // The recipient is accepted and unused, so a caller who believes it
    // addressed one agent has in fact told the whole channel.
    const bus = new AgentMessageBus();
    bus.sendMessage("ch", "hi there", "agent-3");
    const [msg] = bus.getMessages("ch");
    expect(msg.from).toBe("parent");
    expect(msg.content).toBe("hi there");
  });

  it("works with no recipient at all", () => {
    const bus = new AgentMessageBus();
    bus.sendMessage("ch", "hi");
    expect(bus.getMessages("ch")[0].content).toBe("hi");
  });
});

describe("getMessages — the limit", () => {
  it("returns everything when no limit is given", () => {
    const bus = new AgentMessageBus();
    for (const n of [1, 2, 3]) bus.publish("ch", "a", `m${n}`);
    expect(bus.getMessages("ch")).toHaveLength(3);
  });

  it("returns the last N when a limit is given", () => {
    const bus = new AgentMessageBus();
    for (const n of [1, 2, 3, 4, 5]) bus.publish("ch", "a", `m${n}`);
    expect(bus.getMessages("ch", 2).map((m) => m.content)).toEqual(["m4", "m5"]);
  });

  it("returns the last N when the limit equals the count", () => {
    const bus = new AgentMessageBus();
    bus.publish("ch", "a", "only");
    expect(bus.getMessages("ch", 1)).toHaveLength(1);
  });

  it("treats a limit of zero as NO limit, not as zero messages", () => {
    // `limit ? ... : ...` is a truthy check, so 0 is falsy and means "all".
    // Pinned because it is counter-intuitive in the direction that loses messages.
    const bus = new AgentMessageBus();
    for (const n of [1, 2, 3]) bus.publish("ch", "a", `m${n}`);
    expect(bus.getMessages("ch", 0)).toHaveLength(3);
  });

  it("treats an undefined limit as no limit", () => {
    const bus = new AgentMessageBus();
    bus.publish("ch", "a", "x");
    expect(bus.getMessages("ch", undefined)).toHaveLength(1);
  });

  it("returns empty for a channel that was never written", () => {
    const bus = new AgentMessageBus();
    expect(bus.getMessages("absolutely-absent")).toEqual([]);
  });
});

describe("getMessages — aliasing", () => {
  it("returns the LIVE array, so mutating it mutates the channel", () => {
    // Whether this is a bug or a documented boundary, it is a property worth
    // stating: a caller can reach through the returned handle.
    const bus = new AgentMessageBus();
    bus.publish("ch", "a", "one");
    const messages = bus.getMessages("ch");

    messages.push({ from: "attacker", content: "injected", timestamp: Date.now() });

    expect(bus.getMessages("ch")).toHaveLength(2);
    expect(bus.getMessages("ch")[1].from).toBe("attacker");
  });

  it("a limited slice is a copy, so mutating it does not widen the channel", () => {
    // `slice` is what the limit path returns, and a slice is a copy — the
    // opposite of the unlimited path above.
    const bus = new AgentMessageBus();
    bus.publish("ch", "a", "one");
    bus.publish("ch", "a", "two");
    const limited = bus.getMessages("ch", 1);

    limited.push({ from: "attacker", content: "injected", timestamp: Date.now() });

    expect(bus.getMessages("ch")).toHaveLength(2);
  });
});

describe("getState", () => {
  it("returns a copy, so a caller cannot mutate the bus through it", () => {
    const bus = new AgentMessageBus();
    bus.publish("ch", "a", "one");
    const state = bus.getState();

    state.delete("ch");
    state.set("fake", []);

    expect(bus.getMessages("ch")).toHaveLength(1);
    expect(bus.getState().has("fake")).toBe(false);
  });

  it("reports every channel and its messages", () => {
    const bus = new AgentMessageBus();
    bus.publish("one", "a", "x");
    bus.publish("two", "b", "y");
    const state = bus.getState();
    expect([...state.keys()].sort()).toEqual(["one", "two"]);
    expect(state.get("two")?.[0].content).toBe("y");
  });
});

describe("clear", () => {
  it("removes every channel", () => {
    const bus = new AgentMessageBus();
    bus.publish("a", "x", "1");
    bus.publish("b", "y", "2");
    bus.clear();
    expect(bus.getState().size).toBe(0);
    expect(bus.getMessages("a")).toEqual([]);
  });

  it("is safe to call on an empty bus", () => {
    const bus = new AgentMessageBus();
    expect(() => bus.clear()).not.toThrow();
    expect(bus.getState().size).toBe(0);
  });

  it("leaves the bus usable afterwards", () => {
    const bus = new AgentMessageBus();
    bus.publish("a", "x", "1");
    bus.clear();
    bus.publish("a", "x", "2");
    expect(bus.getMessages("a")).toHaveLength(1);
    expect(bus.getMessages("a")[0].content).toBe("2");
  });
});

describe("message shape", () => {
  it("carries exactly from, content and timestamp", () => {
    const bus = new AgentMessageBus();
    bus.publish("ch", "a", "b");
    const [msg] = bus.getMessages("ch");
    expect(Object.keys(msg).sort()).toEqual(["content", "from", "timestamp"]);
  });
});
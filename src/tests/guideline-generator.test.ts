/**
 * Dedicated suite for the capability guideline generator — a pure schema-to-
 * prompt compiler with no dedicated tests before this cycle (29 uncovered
 * branch sites: type/description fallbacks, example precedence, the schema
 * shape guards, and the string-example keyword patterns).
 */

import { describe, expect, it } from "vitest";
import {
  generateCapabilityGuidelines,
  extractMinimalParams,
  getExampleValue,
} from "../extensions/capability-system/guideline-generator.js";

/** A schema with every shape the generator understands. */
const RICH_SCHEMA = {
  type: "object",
  properties: {
    path: { type: "string", description: "File path to read" },
    mode: { type: "string", enum: ["fast", "slow"], description: "Mode" },
    recursive: { type: "boolean", description: "Enable recursion" },
    quiet: { type: "boolean" },
    tags: { type: "array", items: { type: "string" }, description: "Tags" },
    nested: { type: "object", properties: { deep: { type: "number" } } },
    hinted: { type: "string", description: "a file", example: "pinned.ts" },
    defaulted: { type: "number", default: 7 },
    untyped: { description: "no type here" },
    union: { type: ["string", "number"], description: "union type" },
  },
  required: ["path", "missing-from-props"],
};

describe("generateCapabilityGuidelines", () => {
  it("orders custom guidelines first and drops empty separator lines", () => {
    const out = generateCapabilityGuidelines("fs.read", RICH_SCHEMA, undefined, ["custom line"]);
    expect(out[0]).toBe("custom line");
    expect(out).toContain("Parameters:");
    expect(out.some((line) => line === "")).toBe(false);
  });

  it("emits the (No structured parameters) marker for a non-object schema", () => {
    const out = generateCapabilityGuidelines("fs.read", { type: "string" });
    expect(out).toContain("  (No structured parameters)");
    expect(out.some((line) => line.includes('Minimal: { "capability": "fs.read", "params": {} }'))).toBe(true);
  });

  it("falls back to 'any' and an empty description when a property omits them", () => {
    const out = generateCapabilityGuidelines("x.y", {
      type: "object",
      properties: { untyped: {} },
    });
    const line = out.find((l) => l.includes("untyped"))!;
    expect(line).toContain("(any)");
    expect(line).toContain("[Optional]");
  });

  it("appends an Example line only when a value can be derived", () => {
    const out = generateCapabilityGuidelines("x.y", {
      type: "object",
      properties: { hinted: { type: "string", description: "a file", example: "pinned.ts" } },
    });
    expect(out.some((l) => l.includes('Example: `"pinned.ts"`'))).toBe(true);
  });

  it("skips a required key that the properties do not declare", () => {
    const out = generateCapabilityGuidelines("x.y", {
      type: "object",
      properties: {},
      required: ["ghost"],
    });
    expect(out.some((l) => l.includes("Minimal"))).toBe(true);
    expect(out.some((l) => l.includes("ghost"))).toBe(false);
  });

  it("adds boolean, array and enum variations, capped at three", () => {
    const out = generateCapabilityGuidelines("x.y", {
      type: "object",
      properties: {
        a: { type: "boolean" },
        b: { type: "array", items: { type: "string" } },
        c: { type: "string", enum: ["one"] },
        d: { description: "no type" },
      },
    });
    const variations = out.filter((l) => l.startsWith("  • With"));
    // A boolean property contributes two lines (true and false), so the first
    // three variation lines are a=true, a=false, b=[] — the enum one is cut.
    expect(variations).toHaveLength(3);
    expect(variations[0]).toContain('"a": true');
    expect(variations[1]).toContain('"a": false');
    expect(variations[2]).toContain('"b": ["item1", "item2"]');
  });

  it("omits the Full example when the schema declares no properties", () => {
    const out = generateCapabilityGuidelines("x.y", { type: "object" });
    expect(out.some((l) => l.startsWith("  • Full:"))).toBe(false);
  });

  it("renders a returns section for object schemas and a generic line otherwise", () => {
    const withProps = generateCapabilityGuidelines("x.y", { type: "object", properties: {} }, {
      type: "object",
      properties: { count: { type: "number", description: "How many" } },
    });
    expect(withProps.some((l) => l.includes("`count` (number): How many"))).toBe(true);
    expect(withProps.some((l) => l.includes("Standard fields always present:"))).toBe(true);
    const generic = generateCapabilityGuidelines("x.y", { type: "object", properties: {} }, { type: "string" });
    expect(generic.some((l) => l.includes("Returns a result object"))).toBe(true);
  });

  it("falls back to 'any' and an empty description in the returns section", () => {
    const out = generateCapabilityGuidelines("x.y", { type: "object", properties: {} }, {
      type: "object",
      properties: { bare: {} },
    });
    expect(out.some((l) => l.includes("`bare` (any):"))).toBe(true);
  });
});

describe("getExampleValue", () => {
  it("prefers example, then default, then the type handler", () => {
    expect(getExampleValue({ type: "string", example: "ex", default: "d" })).toBe("ex");
    expect(getExampleValue({ type: "string", default: "d" })).toBe("d");
    expect(getExampleValue({ type: "number" })).toBe(0);
    expect(getExampleValue({ type: "boolean" })).toBe(false);
  });

  it("uses the parent description when the property has none", () => {
    expect(getExampleValue({ type: "string" }, "an email address")).toBe("user@example.com");
  });

  it("returns undefined for an object without properties and an example otherwise", () => {
    expect(getExampleValue({ type: "object" })).toBeUndefined();
    expect(getExampleValue({ type: "object", properties: { deep: { type: "number" } } })).toEqual({ deep: 0 });
  });

  it("returns undefined for an unknown type", () => {
    expect(getExampleValue({ type: "wat" })).toBeUndefined();
  });

  it("formats union types with a pipe and non-string types as JSON", () => {
    const out = generateCapabilityGuidelines("x.y", RICH_SCHEMA);
    expect(out.some((l) => l.includes("(string | number)"))).toBe(true);
  });

  it("wraps a single item in an array, or an empty array when items is absent", () => {
    expect(getExampleValue({ type: "array", items: { type: "string" } })).toEqual(["example"]);
    expect(getExampleValue({ type: "array" })).toEqual([]);
  });
});

describe("string example keyword patterns", () => {
  it("maps description keywords to domain-appropriate examples", () => {
    const cases: Array<[string, string]> = [
      ["File path to read", "src/example.test.ts"],
      ["The name of the thing", "example"],
      ["A url to fetch", "https://example.com"],
      ["An email address", "user@example.com"],
      ["Target directory", "./src"],
      ["Branch to diff", "main"],
      ["Commit to inspect", "HEAD"],
      ["Something unclassifiable", "example"],
    ];
    for (const [description, expected] of cases) {
      expect(getExampleValue({ type: "string", description })).toBe(expected);
    }
  });

  it("prefers the first enum entry and falls through when empty", () => {
    expect(getExampleValue({ type: "string", enum: ["first", "second"] })).toBe("first");
    expect(getExampleValue({ type: "string", enum: [], description: "a file" })).toBe("src/example.test.ts");
  });
});

describe("getExampleValue booleans", () => {
  it("reads the enable/watch/verbose and dry-run/quiet families", () => {
    expect(getExampleValue({ type: "boolean", description: "Enable watching" })).toBe(true);
    // Case-insensitive: "Watch mode" must read the same as "watch mode".
    expect(getExampleValue({ type: "boolean", description: "Watch mode" })).toBe(true);
    expect(getExampleValue({ type: "boolean", description: "Verbose output" })).toBe(true);
    expect(getExampleValue({ type: "boolean", description: "Do a dry run" })).toBe(false);
    expect(getExampleValue({ type: "boolean", description: "Quiet mode" })).toBe(false);
    expect(getExampleValue({ type: "boolean", description: "neutral" })).toBe(false);
  });
});

describe("extractMinimalParams", () => {
  it("returns {} for a non-object schema and only declared required keys", () => {
    expect(extractMinimalParams({ type: "string" })).toEqual({});
    expect(extractMinimalParams(RICH_SCHEMA)).toEqual({ path: "src/example.test.ts" });
  });
});
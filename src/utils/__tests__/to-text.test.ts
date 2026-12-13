import { describe, expect, it } from "vitest";
import { toText } from "../to-text.js";

describe("toText", () => {
  it("passes strings through unchanged", () => {
    expect(toText("provider/model")).toBe("provider/model");
    expect(toText("")).toBe("");
  });

  it("renders numbers, booleans and bigint as String() would", () => {
    expect(toText(42)).toBe("42");
    expect(toText(0)).toBe("0");
    expect(toText(true)).toBe("true");
    expect(toText(10n)).toBe("10");
  });

  it("returns empty string for null and undefined", () => {
    expect(toText(null)).toBe("");
    expect(toText(undefined)).toBe("");
  });

  it("serialises objects instead of printing [object Object]", () => {
    expect(toText({ a: 1 })).toBe('{"a":1}');
    expect(toText([1, "two"])).toBe('[1,"two"]');
  });
});
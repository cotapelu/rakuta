/**
 * Quality Budget Gate — measurement library tests (Gate 5 regression).
 *
 * Full.md §28.1: "rule mới cần positive control (plant violation bị bắt) trước
 * khi tin gate" — the gate that shells out to nothing and prints "0 violations"
 * is the exact false-assurance failure this file exists to prevent.
 *
 * The measurements here are pure functions over in-memory source text, so the
 * verdict is deterministic and environment-independent.
 */

import { describe, expect, it } from "vitest";
import {
  analyzeSource,
  violations,
  FUNCTION_LINE_LIMIT,
  COMPLEXITY_LIMIT,
  type FunctionMetric,
} from "../../scripts/quality-budget-lib.js";

function over(metric: (m: FunctionMetric) => boolean, source: string): FunctionMetric[] {
  return violations(analyzeSource("planted.ts", source)).filter(metric);
}

describe("quality budget measurement", () => {
  it("counts a function's line span inclusively", () => {
    const src = "function f() {\n  return 1;\n}\n";
    const [fn] = analyzeSource("a.ts", src);
    expect(fn.lines).toBe(3); // signature line through closing brace
    expect(fn.complexity).toBe(1);
    expect(fn.name).toBe("f");
  });

  it("does not flag a function at exactly the line limit", () => {
    const body = Array.from({ length: FUNCTION_LINE_LIMIT - 2 }, (_, i) => `  const x${i} = ${i};`).join("\n");
    const src = `function atLimit() {\n${body}\n}\n`;
    // Assert on violations() DIRECTLY: re-filtering with the same predicate
    // hides a boundary mutation in the gate itself (mutation-testing finding).
    expect(violations(analyzeSource("b.ts", src))).toEqual([]);
  });

  it("POSITIVE CONTROL: flags a function over the line limit", () => {
    const body = Array.from({ length: FUNCTION_LINE_LIMIT }, (_, i) => `  const x${i} = ${i};`).join("\n");
    const src = `function tooLong() {\n${body}\n}\n`;
    const found = over((m) => m.lines > FUNCTION_LINE_LIMIT, src);
    expect(found).toHaveLength(1);
    expect(found[0].name).toBe("tooLong");
  });

  it("POSITIVE CONTROL: flags complexity over the limit", () => {
    // 11 independent ifs = cyclomatic complexity 12.
    const branches = Array.from({ length: 11 }, (_, i) => `  if (x === ${i}) return ${i};`).join("\n");
    const src = `function tooBranchy(x: number) {\n${branches}\n  return -1;\n}\n`;
    const found = over((m) => m.complexity > COMPLEXITY_LIMIT, src);
    expect(found).toHaveLength(1);
    expect(found[0].complexity).toBeGreaterThan(COMPLEXITY_LIMIT);
  });

  it("does not flag complexity at exactly the limit", () => {
    const branches = Array.from({ length: COMPLEXITY_LIMIT - 1 }, (_, i) => `  if (x === ${i}) return ${i};`).join("\n");
    const src = `function atLimit(x: number) {\n${branches}\n  return -1;\n}\n`;
    // Direct assertion again: a >= mutation in violations() must fail here.
    expect(violations(analyzeSource("c.ts", src))).toEqual([]);
  });

  it("the ceilings themselves are the FULL-ORDER §3 values", () => {
    // Mutation-testing blind spot: mutating the constants alone changed no
    // relative assertion, because the tests were sized from the constants.
    expect(FUNCTION_LINE_LIMIT).toBe(25);
    expect(COMPLEXITY_LIMIT).toBe(10);
  });

  it("reports the 1-based start line of each function", () => {
    const src = "\n\nfunction f() { return 1; }\n";
    const [fn] = analyzeSource("g.ts", src);
    expect(fn.line).toBe(3);
  });

  it("names every function shape the gate must report", () => {
    const src = [
      "const arrow = () => 1;",                     // variable declaration
      "const obj = { prop: () => 2 };",             // property assignment
      "const picked = obj.prop || function legacy() { return 3; };", // binary expression parent
      "class C { field = () => 4; }",               // property declaration
      "const withName = function named() { return 5; };", // function expression name
    ].join("\n");
    const names = analyzeSource("h.ts", src).map((m) => m.name);
    expect(names).toContain("arrow");
    expect(names).toContain("prop");
    expect(names).toContain("legacy");
    expect(names).toContain("field");
    expect(names).toContain("named");
  });

  it("falls back to <anonymous@line> for an unnamed function expression", () => {
    const src = "(function () { return 1; });";
    const metrics = analyzeSource("i.ts", src);
    const anonymous = metrics.find((m) => m.name.startsWith('<anonymous@'))!;
    expect(anonymous.name).toBe('<anonymous@1>');
    expect(anonymous.line).toBe(1);
  });

  it("counts every decision-point kind, not just if/&&/||/??/ternary", () => {
    const src = [
      "function loops(xs: number[]) {",
      "  for (let i = 0; i < xs.length; i++) {}",
      "  for (const x of xs) {}",
      "  for (const k in xs) {}",
      "  let n = 0;",
      "  while (n < 3) { n++; }",
      "  do { n--; } while (n > 0);",
      "  try { throw new Error('x'); } catch { /* one */ }",
      "  switch (n) { case 1: break; case 2: break; }",
      "  return n;",
      "}",
    ].join("\n");
    const [fn] = analyzeSource("j.ts", src);
    // fn + for + for-of + for-in + while + do + catch + 2 case clauses
    expect(fn.complexity).toBe(9);
  });

  it("counts a getter/setter pair as two functions", () => {
    const src = [
      "class C {",
      "  get value() { return 1; }",
      "  set value(v: number) { void v; }",
      "}",
    ].join("\n");
    const names = analyzeSource("k.ts", src).map((m) => m.name);
    expect(names).toEqual(["value", "value"]);
  });

  it("counts && / || / ?? and ternary as decision points", () => {
    const src = [
      "function mixed(a: number, b: number) {",
      "  if (a > 0 && b > 0) return 1;",
      "  if (a > 0 || b > 0) return 2;",
      "  const c = a ?? b;",
      "  return c > 0 ? 3 : 4;",
      "}",
    ].join("\n");
    const [fn] = analyzeSource("d.ts", src);
    // fn + if + && + if + || + ?? + ternary
    expect(fn.complexity).toBe(7);
  });

  it("names arrow functions and methods for actionable output", () => {
    const src = [
      "const handler = () => 1;",
      "class C {",
      "  method() { return 2; }",
      "  get value() { return 3; }",
      "}",
    ].join("\n");
    const names = analyzeSource("e.ts", src).map((m) => m.name);
    expect(names).toContain("handler");
    expect(names).toContain("method");
    expect(names).toContain("value");
  });

  it("handles parse-edge input without crashing (gate must fail loud, not silently)", () => {
    // Broken source must not throw — measurement continues on other files and
    // returns whatever the tolerant AST parse can see.
    expect(() => analyzeSource("broken.ts", "function ( {")).not.toThrow();
  });

  it("measures nested functions independently", () => {
    const src = [
      "function outer() {",
      "  function inner() { return 1; }",
      "  return inner;",
      "}",
    ].join("\n");
    const metrics = analyzeSource("f.ts", src);
    expect(metrics.map((m) => m.name).sort()).toEqual(["inner", "outer"]);
  });
});
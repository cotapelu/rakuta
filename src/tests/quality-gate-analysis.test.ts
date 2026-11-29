/**
 * `codebase.quality_gate` Pure-Analysis Tests
 *
 * These four functions are the measurement half of the quality gate: they turn
 * source text into the numbers the gate scores. A wrong count here does not crash
 * — it silently reports a *better* project than it is, which is the one direction
 * a quality gate must never be wrong in. They had no tests.
 *
 * `countDecisions` and `hasErrorHandling`/`hasInputValidation` are the parts where
 * a false negative ("this looks fine") is the failure mode worth pinning, so each
 * test below includes a case that *must* be detected as well as one that must not.
 */

import { describe, expect, it } from "vitest";

import {
  collectFunctionStats,
  countDecisions,
  hasErrorHandling,
  hasInputValidation,
  parseAST,
} from "../extensions/capability-system/plugins/codebase/capabilities/quality-gate-analysis.js";
import type { FunctionStat } from "../extensions/capability-system/plugins/codebase/capabilities/quality-gate-analysis.js";

const parse = (code: string) => parseAST(code, "t.ts");

describe("parseAST", () => {
  it("parses TypeScript with modern syntax", () => {
    const ast = parse("const x: number = 1;\nexport default async function f() { return x }");
    expect(ast).toBeTruthy();
    expect(ast.type).toBe("Program");
  });

  it("accepts a generic and a decorator-free class", () => {
    expect(() => parse("class A<T> { m(x: T): T { return x } }")).not.toThrow();
  });

  it("accepts JSX", () => {
    expect(() => parse("const el = <div className='x'>hi</div>")).not.toThrow();
  });

  it("throws on unparseable input rather than returning a partial tree", () => {
    expect(() => parse("const = {{{")).toThrow();
  });
});

describe("countDecisions", () => {
  it("returns 0 for code with no branches", () => {
    // The gate adds 1 outside this function, so a bare function is complexity 1.
    expect(countDecisions(parse("const x = 1 + 2"))).toBe(0);
  });

  it("counts an if", () => {
    expect(countDecisions(parse("if (a) { f() }"))).toBe(1);
  });

  it("counts an if/else as one decision, not two", () => {
    expect(countDecisions(parse("if (a) { f() } else { g() }"))).toBe(1);
  });

  it("counts a ternary", () => {
    expect(countDecisions(parse("const x = a ? b : c"))).toBe(1);
  });

  it("counts a switch as its number of cases minus one", () => {
    // 4 cases => 3 decisions: the switch itself plus 2 extra branches.
    const code = "switch (x) { case 1: a(); break; case 2: b(); break; case 3: c(); break; default: d() }";
    expect(countDecisions(parse(code))).toBe(3);
  });

  it("counts a switch with one case as zero", () => {
    expect(countDecisions(parse("switch (x) { case 1: a(); break; }"))).toBe(0);
  });

  it("counts each loop form", () => {
    expect(countDecisions(parse("for (;;) { break }"))).toBe(1);
    expect(countDecisions(parse("while (a) { b() }"))).toBe(1);
    expect(countDecisions(parse("do { a() } while (b)"))).toBe(1);
  });

  it("counts a logical && and || but not other operators", () => {
    expect(countDecisions(parse("if (a && b) { c() }"))).toBe(2); // if + &&
    expect(countDecisions(parse("if (a || b) { c() }"))).toBe(2); // if + ||
    expect(countDecisions(parse("const x = a + b * c"))).toBe(0);
  });

  it("counts a catch clause", () => {
    expect(countDecisions(parse("try { a() } catch (e) { b() }"))).toBe(1);
  });

  it("counts nested decisions additively", () => {
    const code = "if (a) { if (b) { if (c) { d() } } }";
    expect(countDecisions(parse(code))).toBe(3);
  });

  it("counts decisions inside a function body when handed the function node", () => {
    const code = "function f(x) { if (x) return 1; for (;;) break; return 2 }";
    expect(countDecisions(parse(code))).toBe(2);
  });
});

describe("collectFunctionStats", () => {
  const of = (code: string): FunctionStat[] => collectFunctionStats(parse(code));

  it("names a function declaration", () => {
    const [fn] = of("function add(a, b) { return a + b }");
    expect(fn.name).toBe("add");
    expect(fn.startLine).toBe(1);
    expect(fn.complexity).toBe(1); // no decisions
  });

  it("names an arrow assigned to a variable", () => {
    const [fn] = of("const helper = (x) => x * 2");
    expect(fn.name).toBe("helper");
  });

  it("names a function assigned to a variable", () => {
    const [fn] = of("const run = function inner() { return 1 }");
    // node.id takes precedence, so the inner name wins.
    expect(fn.name).toBe("inner");
  });

  it("falls back to <anonymous> for an unbound function", () => {
    const [fn] = of("[1].map(function (x) { return x })");
    expect(fn.name).toBe("<anonymous>");
  });

  it("reports the start and end line of a multi-line function", () => {
    const [fn] = of("function f() {\n  const a = 1;\n  const b = 2;\n  return a + b;\n}");
    expect(fn.startLine).toBe(1);
    expect(fn.endLine).toBe(5);
  });

  it("scores complexity as 1 plus the decisions in the body", () => {
    const code = [
      "function f(x) {",
      "  if (x) return 1;",
      "  if (x > 2) return 2;",
      "  for (;;) break;",
      "  return 3;",
      "}",
    ].join("\n");
    const [fn] = of(code);
    expect(fn.complexity).toBe(4); // 3 decisions + the base 1
  });

  it("scores a branchy function above the complexity budget", () => {
    const code = [
      "function f(x) {",
      "  if (x) {",
      "    if (x > 1) {",
      "      if (x > 2) {",
      "        for (;;) { break }",
      "      }",
      "    }",
      "  }",
      "  return x",
      "}",
    ].join("\n");
    const [fn] = of(code);
    expect(fn.complexity).toBe(5); // 4 nested decisions + base 1
  });

  it("collects every function in a file, in source order", () => {
    const stats = of("function a() {}\nfunction b() {}\nconst c = () => {}");
    expect(stats.map((s) => s.name)).toEqual(["a", "b", "c"]);
  });

  it("returns an empty list for a file with no functions", () => {
    expect(of("const x = 1")).toEqual([]);
  });

  it("measures a nested function as its own entry", () => {
    const stats = of("function outer() { function inner() { if (x) return 1 } return 2 }");
    expect(stats.map((s) => s.name)).toEqual(["outer", "inner"]);
  });
});

describe("hasErrorHandling", () => {
  const ast = (code: string) => parse(code);

  it("detects a try/catch", () => {
    expect(hasErrorHandling(ast("try { f() } catch (e) { g() }"))).toBe(true);
  });

  it("detects a .catch() on a promise", () => {
    expect(hasErrorHandling(ast("fetch(url).catch(handle)"))).toBe(true);
  });

  it("detects a try/catch inside an async function", () => {
    expect(hasErrorHandling(ast("async function f() { try { await g() } catch (e) { log(e) } }"))).toBe(true);
  });

  it("returns false when there is nothing to catch", () => {
    expect(hasErrorHandling(ast("const x = 1"))).toBe(false);
  });

  it("returns false for a bare async function with no handling", () => {
    // This is the false negative the gate must not make: an async function that
    // can reject and never handles it.
    expect(hasErrorHandling(ast("async function f() { await g() }"))).toBe(false);
  });

  it("returns false for an unhandled promise chain", () => {
    expect(hasErrorHandling(ast("fetch(url).then(r => r.json())"))).toBe(false);
  });
});

describe("hasInputValidation", () => {
  const fn = (code: string) => {
    const ast = parse(code);
    let target: any = null;
    // walk is exercised directly here rather than importing it, so the test
    // states what it claims to measure.
    const visit = (node: any) => {
      if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression") target = target ?? node;
      for (const key in node) {
        const value = node[key];
        if (value && typeof value === "object") {
          if (Array.isArray(value)) value.forEach(visit);
          else visit(value);
        }
      }
    };
    visit(ast);
    return hasInputValidation(target);
  };

  it("treats a parameterless function as validated", () => {
    // No inputs, so nothing to validate — the gate cannot demand a check.
    expect(fn("function f() { return 1 }")).toBe(true);
  });

  it("returns false for a function that does nothing with its parameter", () => {
    // The false negative the gate must not make.
    expect(fn("function f(x) { return x }")).toBe(false);
  });

  it("returns false for a function with a default but no check", () => {
    expect(fn("function f(x = 1) { return x }")).toBe(false);
  });

  it("detects a typeof guard", () => {
    expect(fn("function f(x) { if (typeof x !== 'string') throw new Error('bad'); return x }")).toBe(true);
  });

  it("detects a comparison guard", () => {
    expect(fn("function f(n) { if (n < 0) throw new RangeError(); return n }")).toBe(true);
  });

  it("returns false for a non-function node", () => {
    expect(hasInputValidation(parse("const x = 1"))).toBe(false);
  });
});
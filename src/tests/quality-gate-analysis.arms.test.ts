/**
 * `quality-gate-analysis.ts` Branch-Arms Tests (cycle 177)
 *
 * The base test file (`quality-gate-analysis.test.ts`) pins the scoring
 * behaviour; this file closes the remaining branch arms, one per naming/
 * detection path that a real AST shape exercises:
 *
 * - `countDecisions`: the `??` operator reaches the LogicalExpression handler
 *   and must contribute 0 (only `&&`/`||` count).
 * - `collectFunctionStats`: function expressions bound by an AssignmentExpression
 *   (both Identifier and member-expression left sides) — the parent-walker
 *   naming fallbacks the base file never produced.
 * - `hasErrorHandling`: an async FunctionDeclaration with no body (TS overload
 *   signature shape), fed as a synthetic node because the parser rejects the
 *   `async` overload form.
 * - `hasInputValidation`: every arm of the validation-pattern scan — missing
 *   `params`, non-binary if-tests, member-expression operands, non-parameter
 *   names, and each validation-library shape (`zod.parse`, `yup.validate`,
 *   `Joi.check`, plain calls, and the legacy optional-call callee shape).
 *
 * The module's own header states the stakes: a false negative here reports a
 * *better* project than it is, so several cases assert `false` deliberately.
 */

import { describe, expect, it } from "vitest";

import {
  collectFunctionStats,
  countDecisions,
  hasErrorHandling,
  hasInputValidation,
  parseAST,
  walk,
} from "../extensions/capability-system/plugins/codebase/capabilities/quality-gate-analysis.js";

const parse = (code: string) => parseAST(code, "t.ts");

/** Pull the first function-shaped node out of a parsed program. */
const firstFunction = (code: string): any => {
  let target: any = null;
  walk(parse(code), (node: any) => {
    if (
      target === null &&
      (node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" ||
        node.type === "ArrowFunctionExpression")
    ) {
      target = node;
    }
  });
  return target;
};

describe("walk", () => {
  it("ignores null and non-object nodes without visiting them", () => {
    const seen: string[] = [];
    // Guard clause: primitives and nulls must not crash the walker.
    walk(null, (n: any) => seen.push(n.type));
    walk(42, (n: any) => seen.push(n.type));
    walk("text", (n: any) => seen.push(n.type));
    expect(seen).toEqual([]);
  });

  it("visits nodes nested inside arrays and plain objects", () => {
    const seen: string[] = [];
    walk({ type: "Program", body: [{ type: "A" }, { type: "B" }], extra: { type: "C" } }, (n: any) =>
      seen.push(n.type),
    );
    expect(seen).toEqual(["Program", "A", "B", "C"]);
  });
});

describe("countDecisions — logical operators", () => {
  it("counts ?? as zero decisions", () => {
    // `??` is a LogicalExpression but neither && nor ||: the handler must
    // evaluate the second comparison and return 0, not crash or count 1.
    expect(countDecisions(parse("const x = a ?? b"))).toBe(0);
  });

  it("counts a switch with no cases as zero", () => {
    // Math.max(0, 0 - 1) clamps the empty switch to zero decisions.
    expect(countDecisions(parse("switch (x) {}"))).toBe(0);
  });
});

describe("collectFunctionStats — AssignmentExpression parents", () => {
  it("names a function bound to a bare identifier assignment", () => {
    const [fn] = collectFunctionStats(parse("handler = function () { return 1 }"));
    expect(fn.name).toBe("handler");
  });

  it("falls back to <anonymous> when the assignment target is a member expression", () => {
    const [fn] = collectFunctionStats(parse("obj.handler = function () { return 1 }"));
    expect(fn.name).toBe("<anonymous>");
  });
});

describe("hasErrorHandling — body-less async declaration", () => {
  it("skips the catch scan when an async FunctionDeclaration has no body", () => {
    // A TS overload signature (`async function f(): Promise<void>;`) parses as
    // an async FunctionDeclaration with body: null. The parser rejects the
    // `async` overload form, so the node is built synthetically.
    const ast = {
      type: "Program",
      body: [{ type: "FunctionDeclaration", async: true, body: null }],
    };
    expect(hasErrorHandling(ast)).toBe(false);
  });
});

describe("hasInputValidation — parameter and if-test arms", () => {
  it("treats a node without a params array as parameterless", () => {
    // `node.params || []` — a synthetic node carrying no params key must take
    // the fallback and report "nothing to validate".
    const node = { type: "FunctionDeclaration", body: { type: "BlockStatement", body: [] } };
    expect(hasInputValidation(node)).toBe(true);
  });

  it("returns false when the if-test is not a BinaryExpression", () => {
    // `if (flag)` — a bare Identifier test never reaches the operand check.
    expect(hasInputValidation(firstFunction("function f(x) { if (flag) { return 1 } return x }"))).toBe(false);
  });

  it("returns false when the operand is a member expression (no .name, not UnaryExpression)", () => {
    // `a.b === 'string'`: left?.name is undefined, the UnaryExpression branch
    // does not apply, so leftName resolves to undefined.
    expect(hasInputValidation(firstFunction("function f(x) { if (a.b === 'string') { return 1 } return x }"))).toBe(false);
  });

  it("returns false when the checked name is not one of the parameters", () => {
    // leftName is truthy ('y') but matches no parameter — the some() guard
    // must reject it.
    expect(hasInputValidation(firstFunction("function f(x) { if (y === 'string') { return 1 } return x }"))).toBe(false);
  });
});

describe("hasInputValidation — validation-library call arms", () => {
  it("detects zod.parse", () => {
    expect(hasInputValidation(firstFunction("function f(x) { return zod.parse(x) }"))).toBe(true);
  });

  it("detects yup.validate", () => {
    expect(hasInputValidation(firstFunction("function f(x) { return yup.validate(x) }"))).toBe(true);
  });

  it("detects Joi.check", () => {
    expect(hasInputValidation(firstFunction("function f(x) { return Joi.check(x) }"))).toBe(true);
  });

  it("returns false for a bare parse() with no schema object", () => {
    // The callee name matches the list, but callee.object is missing — the
    // schema-object guard must reject it rather than trusting any parse().
    expect(hasInputValidation(firstFunction("function f(x) { return parse(x) }"))).toBe(false);
  });

  it("returns false for a call whose name is not in the validation list", () => {
    expect(hasInputValidation(firstFunction("function f(x) { return helper(x) }"))).toBe(false);
  });

  it("resolves the callee name through a member/property callee", () => {
    // Optional chains still surface as a MemberExpression callee: the name lives
    // on callee.property. It resolves to 'parse', but the schema object here is
    // `obj`, not a known validator, so the result must stay false.
    expect(hasInputValidation(firstFunction("function f(x) { return obj?.parse(x) }"))).toBe(false);
  });

  it("returns false when the callee exposes neither name nor property", () => {
    // `super(x)`: the callee is a Super node — the name-resolution fallback
    // must tolerate the missing property instead of throwing.
    expect(
      hasInputValidation(firstFunction("class A extends B { constructor(x) { super(x) } }")),
    ).toBe(false);
  });
});
/**
 * `ast_query.ts` — the export-declaration, container and matcher arms.
 *
 * Cycle 160's declaration-name suite did not move the aggregate: it hit
 * already-covered arms. This file targets the handler sites the aggregate
 * actually reports open — the export-name derivation (multi-declarator join,
 * destructured-empty, literal default), the parent-container climb
 * (MethodDefinition -> ClassBody -> class, class/function expressions, arrows),
 * and the matcher guards.
 */

import { describe, expect, it } from "vitest";
import * as path from "path";
import { writeTempFile } from "../extensions/capability-system/plugins/codebase/__tests__/temp-files.js";

const astQueryModule = await import("../extensions/capability-system/plugins/codebase/capabilities/ast_query.ts");

async function query(content: string, query: Record<string, unknown>, ext = "ts") {
  const file = await writeTempFile("hnd", content, { ext });
  const ctx = { cwd: path.dirname(file) } as { cwd: string };
  const result = await astQueryModule.execute({ file: path.basename(file), query }, ctx);
  expect(result.isError).toBe(false);
  return (result.details as { matches: Array<{ kind: string; name?: string; line: number; parent?: string }> }).matches;
}

describe("ast_query — export name derivation", () => {
  it("joins multi-declarator variable exports", async () => {
    const matches = await query("export const a = 1, b = 2;\n", { kind: "export" });
    expect(matches[0].name).toBe("a, b");
  });

  it("falls back to <export> when destructuring yields no names", async () => {
    const matches = await query("const obj = {};\nexport const { x } = obj;\n", { kind: "export" });
    expect(matches[0].name).toBe("<export>");
  });

  it("names a literal default export 'default', bypassing name derivation", async () => {
    // ExportDefaultDeclaration short-circuits to 'default'; the declaration
    // never reaches getExportNameFromDeclaration.
    const matches = await query("export default 42;\n", { kind: "export" });
    expect(matches[0].name).toBe("default");
  });

  it("names type, interface and enum exports through the id arm", async () => {
    const type = await query("export type T = { a: number };\n", { kind: "export" });
    expect(type[0].name).toBe("T");
    const iface = await query("export interface I { a: number }\n", { kind: "export" });
    expect(iface[0].name).toBe("I");
    const enumMatch = await query("export enum E { A }\n", { kind: "export" });
    expect(enumMatch[0].name).toBe("E");
  });
});

describe("ast_query — parent containers", () => {
  it("climbs MethodDefinition through ClassBody to the class name", async () => {
    const matches = await query("class Box { method() { return 1; } }\n", { kind: "function", parent: "Box" });
    expect(matches.some((m) => m.name === "method" && m.parent === "Box")).toBe(true);
  });

  it("matches a class-expression container by its name", async () => {
    const matches = await query("const C = class Inner { run() {} };\n", { kind: "function", parent: "Inner" });
    expect(matches.some((m) => m.parent === "Inner")).toBe(true);
  });

  it("does not match a parent filter for functions nested in a body", async () => {
    // The walker's container is the node's AST parent, so a function inside a
    // body has a BlockStatement container — only class members (MethodDefinition
    // -> ClassBody -> class) climb to a name. Pinned as the real limitation.
    const matches = await query("const f = function named() { const inner = () => 1; return inner; };\n", { kind: "function", parent: "named" });
    expect(matches).toHaveLength(0);
  });

  it("evaluates an arrow container without matching an id it cannot have", async () => {
    const matches = await query("const g = () => { function inner() {} return inner; };\n", { kind: "function", parent: "g" });
    expect(matches).toHaveLength(0);
  });
});

describe("ast_query — matcher guards", () => {
  it("drops a match whose name does not satisfy the filter", async () => {
    const matches = await query("function alpha() {}\nfunction beta() {}\n", { kind: "function", name: "alpha" });
    expect(matches).toHaveLength(1);
    expect(matches[0].name).toBe("alpha");
  });

  it("drops a match whose container does not satisfy the parent filter", async () => {
    const matches = await query("class Box { method() {} }\nfunction method() {}\n", { kind: "function", parent: "Box" });
    expect(matches).toHaveLength(1);
    expect(matches[0].parent).toBe("Box");
  });

  it("stops collecting once the limit is reached", async () => {
    const matches = await query("function a() {}\nfunction b() {}\nfunction c() {}\n", { kind: "function", limit: 2 });
    expect(matches).toHaveLength(2);
  });
});
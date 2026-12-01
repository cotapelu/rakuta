/**
 * `ast_query.ts` — the declaration-name and container arms the main suite
 * leaves open (27 branch sites): type aliases, interfaces, enums, named
 * default exports, local-only export specifiers, deep member callees, the
 * empty-pattern matcher, and the function/class container guard.
 *
 * The module parses real TypeScript in-process (no worker), so fixtures are
 * unique temp files via the shared temp-files helper.
 */

import { describe, it, expect } from "vitest";
import * as path from "path";
import { fileURLToPath } from "url";
import { writeTempFile } from "./temp-files.js";

const astQueryModule = await import("../capabilities/ast_query.ts");

/** Query one fixture file and return the parsed details. */
async function query(content: string, query: Record<string, unknown>, ext = "ts") {
  const file = await writeTempFile("decl", content, { ext });
  // The capability resolves the file against ctx.cwd, so cwd is the file's dir
  // and the query names the basename.
  const ctx = { cwd: path.dirname(file) } as { cwd: string };
  const result = await astQueryModule.execute({ file: path.basename(file), query }, ctx);
  expect(result.isError).toBe(false);
  return result.details as {
    nodes: Array<{ kind: string; name?: string; line: number; parent?: string }>;
    total: number;
  };
}

describe("ast_query — declaration names", () => {
  it("names a type alias", async () => {
    const details = await query("type Alias = { a: number };\n", { kind: "symbol" });
    expect(details.matches.some((n) => n.name === "Alias" && n.kind === "type")).toBe(true);
  });

  it("names an interface", async () => {
    const details = await query("interface Shape { area(): number }\n", { kind: "symbol" });
    expect(details.matches.some((n) => n.name === "Shape")).toBe(true);
  });

  it("names an enum", async () => {
    const details = await query("enum Color { Red, Blue }\n", { kind: "symbol" });
    expect(details.matches.some((n) => n.name === "Color")).toBe(true);
  });

  it("names a default export from its declaration", async () => {
    const details = await query("export default class Defaulted {}\n", { kind: "export" });
    expect(details.matches.some((n) => n.name === "Defaulted")).toBe(true);
  });

  it("falls back to the local name for an export without an alias", async () => {
    const details = await query("const local = 1;\nexport { local };\n", { kind: "export" });
    expect(details.matches.some((n) => n.name === "local")).toBe(true);
  });
});

describe("ast_query — containers and callees", () => {
  it("names a function container for nested matches", async () => {
    const details = await query(
      "function outer() { const inner = () => 1; return inner; }\n",
      { kind: "function" },
    );
    const outer = details.matches.find((n) => n.name === "outer");
    expect(outer).toBeDefined();
  });

  it("names a class container for method matches", async () => {
    const details = await query(
      "class Box { method() { return 1; } }\n",
      { kind: "function" },
    );
    expect(details.matches.some((n) => n.name === "method" && n.parent === "Box")).toBe(true);
  });

  it("resolves a deep member callee to its property name", async () => {
    const details = await query("const a = { b: { c() {} } };\na.b.c();\n", { kind: "call" });
    expect(details.matches.some((n) => n.name === "c" && n.kind === "call")).toBe(true);
  });
});

describe("ast_query — name matching", () => {
  it("matches everything when the pattern is empty", async () => {
    const details = await query("function one() {}\nfunction two() {}\n", { kind: "function", name: "" });
    expect(details.matches.length).toBe(2);
  });

  it("matches by regex when the pattern is valid", async () => {
    const details = await query("function alpha() {}\nfunction beta() {}\n", { kind: "function", name: "^al" });
    expect(details.matches.length).toBe(1);
    expect(details.matches[0].name).toBe("alpha");
  });

  it("does not match when the regex is valid but the name is not", async () => {
    const details = await query("function alpha() {}\n", { kind: "function", name: "^zz" });
    expect(details.matches.length).toBe(0);
  });
});
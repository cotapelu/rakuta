#!/usr/bin/env node
/**
 * Tests for codebase.ast_query capability
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdir, writeFile, unlink } from "fs/promises";
import * as path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Helper to create temp files
async function writeTempFile(content: string, ext = "ts"): Promise<string> {
  const timestamp = Date.now();
  const dir = path.join(__dirname, "temp");
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `query-${timestamp}.${ext}`);
  await writeFile(file, content, "utf-8");
  return file;
}

// Import ast_query capability
const astQueryModule = await import("../capabilities/ast_query.ts");

// Types
interface AstQueryDetails {
  file: string;
  exists: boolean;
  language: string;
  lines: number;
  nodes: Array<{ kind: string; name?: string; line: number; column?: number; parent?: string }>;
  total: number;
  error?: string;
}

describe("codebase.ast_query", () => {
  afterEach(async () => {
    // Cleanup not strictly needed; temp files overwritten with timestamp
  });

  it("should handle missing file", async () => {
    const ctx = { cwd: __dirname };
    const result = await astQueryModule.execute({ file: "nonexistent.ts", query: { kind: "function" } }, ctx as { cwd: string });

    expect(result.isError).toBe(true);
    expect(result.details?.exists).toBe(false);
  });

  it("should handle parse error", async () => {
    const code = `import { x } from "y"
function foo() {
  return (`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await astQueryModule.execute({ file: path.basename(file), query: { kind: "function" } }, ctx as { cwd: string });

    expect(result.isError).toBe(true);
    expect(result.details?.error).toBeDefined();

    await unlink(file);
  });

  it("should find functions by exact name", async () => {
    const code = `
function target() {}
function other() {}
    `;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await astQueryModule.execute({ file: path.basename(file), query: { kind: "function", name: "target" } }, ctx as { cwd: string });

    expect(result.isError).toBe(false);
    expect(result.details.matches.length).toBe(1);
    expect(result.details.matches[0].name).toBe("target");

    await unlink(file);
  });

  it("should find functions by regex pattern", async () => {
    const code = `
function fooBar() {}
function bazQux() {}
function fooBaz() {}
    `;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await astQueryModule.execute({ file: path.basename(file), query: { kind: "function", name: "foo.*" } }, ctx as { cwd: string });

    expect(result.isError).toBe(false);
    const names = result.details.matches.map(m => m.name);
    expect(names).toContain("fooBar");
    expect(names).toContain("fooBaz");
    expect(names).not.toContain("bazQux");

    await unlink(file);
  });

  it("should find classes", async () => {
    const code = `
class MyClass {}
interface MyInterface {}
    `;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await astQueryModule.execute({ file: path.basename(file), query: { kind: "class" } }, ctx as { cwd: string });

    expect(result.isError).toBe(false);
    const classMatches = result.details.matches.filter(m => m.kind === "class");
    expect(classMatches.length).toBe(1);
    expect(classMatches[0].name).toBe("MyClass");

    await unlink(file);
  });

  it("should find call expressions", async () => {
    const code = `
foo();
bar();
baz();
    `;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await astQueryModule.execute({ file: path.basename(file), query: { kind: "call", name: "foo" } }, ctx as { cwd: string });

    expect(result.isError).toBe(false);
    expect(result.details.matches.length).toBe(1);
    expect(result.details.matches[0].name).toBe("foo");

    await unlink(file);
  });

  it("should find symbols (variables, types, etc)", async () => {
    const code = `
const x = 1;
let y = 2;
type MyType = string;
interface MyInterface {}
enum MyEnum { A, B }
    `;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await astQueryModule.execute({ file: path.basename(file), query: { kind: "symbol" } }, ctx as { cwd: string });

    expect(result.isError).toBe(false);
    const names = result.details.matches.map(m => m.name);
    expect(names).toContain("x");
    expect(names).toContain("y");
    expect(names).toContain("MyType");
    expect(names).toContain("MyInterface");
    expect(names).toContain("MyEnum");

    await unlink(file);
  });

  it("should find imports", async () => {
    const code = `
import { foo } from "module1";
import * as ns from "module2";
import defaultImp from "module3";
    `;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await astQueryModule.execute({ file: path.basename(file), query: { kind: "import" } }, ctx as { cwd: string });

    expect(result.isError).toBe(false);
    expect(result.details.matches.length).toBe(3);
    const moduleNames = result.details.matches.map(m => m.name);
    expect(moduleNames).toContain("module1");
    expect(moduleNames).toContain("module2");
    expect(moduleNames).toContain("module3");

    await unlink(file);
  });

  it("should find exports", async () => {
    const code = `
export const x = 1;
export function foo() {}
export default class Bar {}
export type MyType = string;
    `;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await astQueryModule.execute({ file: path.basename(file), query: { kind: "export" } }, ctx as { cwd: string });

    expect(result.isError).toBe(false);
    expect(result.details.matches.length).toBeGreaterThanOrEqual(3);
    const names = result.details.matches.map(m => m.name).filter(n => n);
    expect(names).toContain("x");
    expect(names).toContain("foo");
    expect(names).toContain("Bar");
    expect(names).toContain("MyType");

    await unlink(file);
  });

  it("should respect limit", async () => {
    const code = Array.from({ length: 10 }, (_, i) => `function fn${i}() {}`).join('\n');
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await astQueryModule.execute({ file: path.basename(file), query: { kind: "function", limit: 5 } }, ctx as { cwd: string });

    expect(result.isError).toBe(false);
    expect(result.details.matches.length).toBe(5);

    await unlink(file);
  });

  it("should filter by parent (functions inside class)", async () => {
    const code = `
class MyClass {
  method() {}
}
function standalone() {}
    `;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await astQueryModule.execute({ file: path.basename(file), query: { kind: "function", parent: "MyClass" } }, ctx as { cwd: string });

    expect(result.isError).toBe(false);
    expect(result.details.matches.length).toBe(1);
    expect(result.details.matches[0].name).toBe("method");
    expect(result.details.matches[0].parent).toBe("MyClass");

    await unlink(file);
  });
});

// Additional coverage tests (Cycle 53)
describe('codebase.ast_query coverage gaps', () => {
  it('should handle invalid regex pattern gracefully', async () => {
    const code = `function foo() {}`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    // Invalid regex pattern (unclosed bracket) - nameMatches catch returns false
    const result = await astQueryModule.execute({ 
      file: path.basename(file), 
      query: { kind: "function", name: "[" } 
    }, ctx as { cwd: string });
    expect(result.isError).toBe(false);
    expect(result.details.matches.length).toBe(0);
    await unlink(file);
  });

  it('should find ExportAllDeclaration', async () => {
    const code = `export * from "another-module";`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await astQueryModule.execute({ 
      file: path.basename(file), 
      query: { kind: "export" } 
    }, ctx as { cwd: string });
    expect(result.isError).toBe(false);
    expect(result.details.matches.length).toBe(1);
    expect(result.details.matches[0].name).toBe("*");
    await unlink(file);
  });

  it('should find call expressions with member callee', async () => {
    const code = `obj.method();\nobj.deep.prop();`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await astQueryModule.execute({ 
      file: path.basename(file), 
      query: { kind: "call", name: "method" } 
    }, ctx as { cwd: string });
    expect(result.isError).toBe(false);
    expect(result.details.matches.length).toBe(1);
    expect(result.details.matches[0].name).toBe("method");
    await unlink(file);
  });

  it('should find function expressions', async () => {
    const code = `const f = function() {};\nconst g = function namedFunc() {};`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await astQueryModule.execute({ 
      file: path.basename(file), 
      query: { kind: "function" } 
    }, ctx as { cwd: string });
    expect(result.isError).toBe(false);
    const names = result.details.matches.map(m => m.name);
    expect(names).toContain("<anonymous>");
    expect(names).toContain("namedFunc");
    await unlink(file);
  });

  it('should find class expressions', async () => {
    const code = `const C = class {};\nconst D = class NamedClass {};`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await astQueryModule.execute({ 
      file: path.basename(file), 
      query: { kind: "class" } 
    }, ctx as { cwd: string });
    expect(result.isError).toBe(false);
    const names = result.details.matches.map(m => m.name);
    expect(names).toContain("<anonymous>");
    expect(names).toContain("NamedClass");
    await unlink(file);
  });

  it('should return no matches when parent does not match', async () => {
    const code = `
class OtherClass {
  method() {}
}
function standalone() {}
`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    // Query for functions inside MyClass (not present)
    const result = await astQueryModule.execute({ 
      file: path.basename(file), 
      query: { kind: "function", parent: "MyClass" } 
    }, ctx as { cwd: string });
    expect(result.isError).toBe(false);
    expect(result.details.matches.length).toBe(0);
    await unlink(file);
  });

  it('handles unknown kind gracefully (no matches)', async () => {
    const code = `function foo() {}`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    // @ts-ignore - intentionally invalid kind
    const result = await astQueryModule.execute({ 
      file: path.basename(file), 
      query: { kind: 'unknown' } 
    }, ctx as { cwd: string });
    expect(result.isError).toBe(false);
    expect(result.details.matches).toHaveLength(0);
    await unlink(file);
  });
});

// ============================================================
// Cycle 48: the query contract end-to-end, and the parent filter
//
// Written against a probe of the real output. The `parent` filter is the part
// that was broken: it climbed only when the NODE was a MethodDefinition (a type
// no query kind matches), so a call or a local variable inside a method was
// never attributed to its class. Assertions below pin the fixed behaviour.
// ============================================================
describe("codebase.ast_query — query kinds", () => {
  const sample = [
    "import { x } from 'm1';",
    "import def from 'm2';",
    "export function fn() {}",
    "export class Cls { method() { const inner = 1; helper(); } }",
    "export { local as aliased };",
    "const local = 1;",
    "export default function named() {}",
    "fn();",
  ].join("\n");

  async function query(code: string, q: Record<string, unknown>, ext = "ts") {
    const file = await writeTempFile(code, ext);
    const result = await astQueryModule.execute(
      { file: path.basename(file), query: q },
      { cwd: path.dirname(file) } as any,
    );
    const names = result.details?.matches?.map((m: any) => m.name) ?? [];
    await unlink(file);
    return { result, names };
  }

  it("summarises the query, the file and the match count", async () => {
    const { result } = await query(sample, { kind: "function" });

    expect(result.content[0].text).toContain("🔍 Query: function");
    expect(result.content[0].text).toContain("📄 File:");
    expect(result.content[0].text).toMatch(/✅ Matches: \d+/);
    expect(result.details.query).toEqual({ kind: "function" });
  });

  it("finds functions, classes, variables, imports, exports and calls", async () => {
    expect((await query(sample, { kind: "function" })).names).toContain("fn");
    expect((await query(sample, { kind: "class" })).names).toContain("Cls");
    expect((await query(sample, { kind: "symbol" })).names).toEqual(
      expect.arrayContaining(["fn", "Cls", "inner", "local"]),
    );
    expect((await query(sample, { kind: "import" })).names).toEqual(["m1", "m2"]);
    expect((await query(sample, { kind: "export" })).names).toEqual(
      expect.arrayContaining(["fn", "Cls", "aliased", "named"]),
    );
    // Two calls in document order: `helper()` inside the method and `fn()`.
    expect((await query(sample, { kind: "call" })).names).toEqual(["helper", "fn"]);
  });

  it("filters by name as a regex pattern", async () => {
    expect((await query(sample, { kind: "function", name: "f.*" })).names).toEqual(["fn"]);
    expect((await query(sample, { kind: "function", name: "fn" })).names).toEqual(["fn"]);
    expect((await query(sample, { kind: "function", name: "zzz" })).names).toEqual([]);
  });

  it("degrades a malformed regex to an exact match instead of crashing", async () => {
    // `[` is not a valid pattern; the filter must not throw and must not match.
    const { result, names } = await query(sample, { kind: "function", name: "[" });

    expect(result.isError).toBe(false);
    expect(names).toEqual([]);
  });

  it("honours an explicit limit", async () => {
    const code = Array.from({ length: 10 }, (_, i) => `function f${i}() {}`).join("\n");

    expect((await query(code, { kind: "function", limit: 3 })).names).toHaveLength(3);
    expect((await query(code, { kind: "function" })).names).toHaveLength(10);
  });

  it("reports an export specifier by its exported name", async () => {
    const { names } = await query(sample, { kind: "export" });

    // `export { local as aliased }` is reported as `aliased`.
    expect(names).toContain("aliased");
    expect(names).not.toContain("local");
  });

  it("reports a default export by its name, or as `default` when anonymous", async () => {
    // `export default function named() {}` carries its own name.
    expect((await query(sample, { kind: "export" })).names).toContain("named");
    // An anonymous default has no name to report.
    expect((await query("export default function() {}", { kind: "export" })).names).toEqual(["default"]);
    expect((await query("export default 42;", { kind: "export" })).names).toEqual(["default"]);
  });
});

describe("codebase.ast_query — the parent container filter", () => {
  const nested = [
    "export class Cls {",
    "  method() {",
    "    const inner = 1;",
    "    helper();",
    "  }",
    "  arrow = () => { const inArrow = 2; };",
    "}",
    "function topLevel() { const localTop = 3; nested(); }",
    "function nested() {}",
    "nested();",
  ].join("\n");

  async function parent(code: string, q: Record<string, unknown>) {
    const file = await writeTempFile(code);
    const result = await astQueryModule.execute(
      { file: path.basename(file), query: q },
      { cwd: path.dirname(file) } as any,
    );
    const names = result.details?.matches?.map((m: any) => m.name) ?? [];
    await unlink(file);
    return names;
  }

  it("attributes a call inside a method to its class", async () => {
    expect(await parent(nested, { kind: "call", parent: "Cls" })).toEqual(["helper"]);
  });

  it("attributes a local variable inside a method to its class", async () => {
    expect(await parent(nested, { kind: "symbol", parent: "Cls" })).toEqual(["inner", "inArrow"]);
  });

  it("attributes a method to its class", async () => {
    expect(await parent(nested, { kind: "function", parent: "Cls" })).toContain("method");
  });

  it("attributes a call and a variable inside a function to that function", async () => {
    expect(await parent(nested, { kind: "call", parent: "topLevel" })).toEqual(["nested"]);
    expect(await parent(nested, { kind: "symbol", parent: "topLevel" })).toEqual(["localTop"]);
  });

  it("finds nothing for a container that holds no such node", async () => {
    expect(await parent(nested, { kind: "call", parent: "nested" })).toEqual([]);
  });

  it("does not attribute a top-level node to itself", async () => {
    // A top-level function's container is the Program, not the function.
    expect(await parent(nested, { kind: "function", parent: "topLevel" })).toEqual([]);
  });

  it("never changes the unfiltered result (the filter is additive)", async () => {
    const unfiltered = await parent(nested, { kind: "symbol" });

    expect(unfiltered).toEqual(["Cls", "inner", "inArrow", "topLevel", "localTop", "nested"]);
  });
});

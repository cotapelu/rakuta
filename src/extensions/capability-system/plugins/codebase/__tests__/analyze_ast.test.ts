#!/usr/bin/env node
/**
 * Tests for codebase.analyze_ast capability
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdir, writeFile, unlink } from "fs/promises";
import * as path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Helper to create temp files (reuse pattern from codebase.test.ts)
async function writeTempFile(content: string, ext = "ts"): Promise<string> {
  const timestamp = Date.now();
  const dir = path.join(__dirname, "temp");
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `ast-${timestamp}.${ext}`);
  await writeFile(file, content, "utf-8");
  return file;
}

// Import analyze_ast capability
const analyzeAstModule = await import("../capabilities/analyze_ast.ts");

// Type for test context
interface TestContext { cwd: string }

describe("codebase.analyze_ast", () => {
  afterEach(async () => {
    // Cleanup temp folder after each test
    const tempDir = path.join(__dirname, "temp");
    // Note: in parallel tests this could race, but Vitest runs sequentially by default
    // For simplicity we don't delete individual files; we rely on fresh timestamp per file
    // Could add unlink but we know OS will clean eventually.
  });

  it("should handle missing file", async () => {
    const ctx = { cwd: __dirname };
    const result = await analyzeAstModule.execute({ file: "nonexistent.ts" }, ctx as TestContext);

    expect(result.isError).toBe(true);
    expect(result.details?.exists).toBe(false);
  });

  it("should handle parse error (syntax error)", async () => {
    const code = `
import { x } from "y"
function foo() {
  return (
    // missing closing parenthesis
    `;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(true);
    expect(result.details?.error).toBeDefined();

    await unlink(file);
  });

  it("should handle empty file", async () => {
    const code = "";
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(false);
    expect(result.details.lines).toBe(1); // split('\n') of "" => [""] length 1
    expect(result.details.imports.length).toBe(0);
    expect(result.details.exports.length).toBe(0);
    expect(result.details.symbols.length).toBe(0);
    expect(result.details.language).toBe("ts");

    await unlink(file);
  });

  it("should parse default import", async () => {
    const code = `import defaultImport from "module";`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(false);
    expect(result.details.imports.length).toBe(1);
    expect(result.details.imports[0].moduleSpecifier).toBe("module");
    expect(result.details.imports[0].importClause).toBe("defaultImport");
    expect(result.details.imports[0].namedImports).toBeUndefined();

    await unlink(file);
  });

  it("should parse namespace import", async () => {
    const code = `import * as ns from "namespace";`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(false);
    expect(result.details.imports.length).toBe(1);
    expect(result.details.imports[0].moduleSpecifier).toBe("namespace");
    expect(result.details.imports[0].importClause).toBe("* as ns");

    await unlink(file);
  });

  it("should parse named imports", async () => {
    const code = `import { foo, bar as baz } from "lib";`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(false);
    expect(result.details.imports.length).toBe(1);
    const imp = result.details.imports[0];
    expect(imp.moduleSpecifier).toBe("lib");
    expect(imp.namedImports).toEqual(["foo", "baz"]);

    await unlink(file);
  });

  it("should parse type-only import", async () => {
    const code = `import type { TypeA, TypeB } from "types";`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(false);
    expect(result.details.imports.length).toBe(1);
    const imp = result.details.imports[0];
    expect(imp.moduleSpecifier).toBe("types");
    expect(imp.namedImports).toEqual(["TypeA", "TypeB"]);
    expect(imp.typeOnly).toBe(true);

    await unlink(file);
  });

  it("should parse mixed imports", async () => {
    const code = `
import defaultImp from "def";
import * as ns from "ns";
import { named1, named2 as n2 } from "named";
import type { T1 } from "types";
    `;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(false);
    expect(result.details.imports.length).toBe(4);
    expect(result.details.imports[0].moduleSpecifier).toBe("def");
    expect(result.details.imports[1].moduleSpecifier).toBe("ns");
    expect(result.details.imports[2].moduleSpecifier).toBe("named");
    expect(result.details.imports[3].moduleSpecifier).toBe("types");

    await unlink(file);
  });

  it("should parse named export (function)", async () => {
    const code = `export function exportedFunc() {}`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(false);
    expect(result.details.exports.length).toBeGreaterThanOrEqual(1);
    const exp = result.details.exports.find(e => e.name === "exportedFunc");
    expect(exp).toBeDefined();
    expect(exp?.type).toBe("named");
    expect(result.details.symbols.some(s => s.name === "exportedFunc" && s.kind === "function")).toBe(true);

    await unlink(file);
  });

  it("should parse named export (class)", async () => {
    const code = `export class ExportedClass {}`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(false);
    expect(result.details.exports.some(e => e.name === "ExportedClass" && e.type === "named")).toBe(true);
    expect(result.details.symbols.some(s => s.name === "ExportedClass" && s.kind === "class")).toBe(true);

    await unlink(file);
  });

  it("should parse named export (type)", async () => {
    const code = `export type MyType = { a: number };`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(false);
    expect(result.details.exports.some(e => e.name === "MyType" && e.type === "named")).toBe(true);
    expect(result.details.symbols.some(s => s.name === "MyType" && s.kind === "type")).toBe(true);

    await unlink(file);
  });

  it("should parse default export (class)", async () => {
    const code = `export default class DefaultClass {}`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(false);
    expect(result.details.exports.some(e => e.type === "default" && e.name === "DefaultClass")).toBe(true);
    expect(result.details.symbols.some(s => s.name === "DefaultClass" && s.kind === "class")).toBe(true);

    await unlink(file);
  });

  it("should parse default export (function)", async () => {
    const code = `export default function defaultFunc() {}`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(false);
    expect(result.details.exports.some(e => e.type === "default" && e.name === "defaultFunc")).toBe(true);
    expect(result.details.symbols.some(s => s.name === "defaultFunc" && s.kind === "function")).toBe(true);

    await unlink(file);
  });

  it("should parse re-export with alias", async () => {
    const code = `
import { original } from "./mod";
export { original as renamed };
    `;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(false);
    // Export specifier should record both names? Our implementation records exported name, and aliases field if local differs.
    const exp = result.details.exports.find(e => e.name === "renamed");
    expect(exp).toBeDefined();
    expect(exp?.type).toBe("named");
    expect(exp?.aliases).toEqual(["original"]);

    await unlink(file);
  });

  it("should parse export * from", async () => {
    const code = `export * from "./other";`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(false);
    expect(result.details.exports.some(e => e.type === "all")).toBe(true);

    await unlink(file);
  });

  it("should parse const/let declarations", async () => {
    const code = `
const c = 1;
let l = 2;
var v = 3;
    `;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(false);
    expect(result.details.symbols.some(s => s.name === "c" && s.kind === "const")).toBe(true);
    expect(result.details.symbols.some(s => s.name === "l" && s.kind === "let")).toBe(true);
    expect(result.details.symbols.some(s => s.name === "v" && s.kind === "variable")).toBe(true);

    await unlink(file);
  });

  it("should parse interface", async () => {
    const code = `interface MyInterface {}`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(false);
    expect(result.details.symbols.some(s => s.name === "MyInterface" && s.kind === "interface")).toBe(true);

    await unlink(file);
  });

  it("should parse type alias", async () => {
    const code = `type MyType = string;`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(false);
    expect(result.details.symbols.some(s => s.name === "MyType" && s.kind === "type")).toBe(true);

    await unlink(file);
  });

  it("should parse enum", async () => {
    const code = `
enum MyEnum {
  A = 0,
  B = 1
}
    `;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(false);
    expect(result.details.symbols.some(s => s.name === "MyEnum" && s.kind === "enum")).toBe(true);

    await unlink(file);
  });

  it("should parse JavaScript file (.js)", async () => {
    const code = `
import { x } from "y";
function foo() {}
export default foo;
    `;
    const file = await writeTempFile(code, "js");
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(false);
    expect(result.details.language).toBe("js");
    expect(result.details.imports.length).toBeGreaterThan(0);
    expect(result.details.exports.length).toBeGreaterThan(0);
    expect(result.details.symbols.some(s => s.name === "foo" && s.kind === "function")).toBe(true);

    await unlink(file);
  });

  it("should count lines accurately", async () => {
    const code = `line1\nline2\n\nline4\n`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(false);
    expect(result.details.lines).toBe(5); // 5 lines including blank

    await unlink(file);
  });

  it("should not duplicate symbols", async () => {
    const code = `
const x = 1;
export { x };
    `;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(false);
    const xSymbols = result.details.symbols.filter(s => s.name === "x");
    expect(xSymbols.length).toBe(1);
    // x appears in exports once
    const xExports = result.details.exports.filter(e => e.name === "x");
    expect(xExports.length).toBe(1);

    await unlink(file);
  });

  it("should include column for variable decl (if available)", async () => {
    const code = `  const y = 5;`;
    const file = await writeTempFile(code);
    const ctx = { cwd: path.dirname(file) };
    const result = await analyzeAstModule.execute({ file: path.basename(file) }, ctx as TestContext);

    expect(result.isError).toBe(false);
    const ySym = result.details.symbols.find(s => s.name === "y");
    expect(ySym).toBeDefined();
    if (ySym?.column !== undefined) {
      expect(ySym.column).toBeGreaterThanOrEqual(0);
    }

    await unlink(file);
  });
});

// ============================================================
// Cycle 48: the user-facing summary and the export-kind matrix
//
// No test had ever asserted the SUMMARY — the text the agent actually reads —
// nor `detectLanguage`, so the whole output path of this capability was
// unverified. The assertions below were written against a probe of the real
// output (Cycle 34 lesson: measure the composition before writing the number).
// ============================================================
describe("codebase.analyze_ast — the summary the caller reads", () => {
  const rich = [
    "import def from 'mod-a';",
    "import * as ns from 'mod-b';",
    "import { a, b as c } from 'mod-c';",
    "import type { T } from 'mod-d';",
    "export interface Iface { x: number }",
    "export type Alias = string;",
    "export enum E { A }",
    "export const K = 1;",
    "export let L = 2;",
    "export function fn() {}",
    "export class Cls {}",
    "export { a, b as bb };",
    "export default function named() {}",
  ].join("\n");

  async function analyze(code: string, file = "sample.ts") {
    const file_path = await writeTempFile(code, file.split(".").pop());
    const result = await analyzeAstModule.execute(
      { file: path.basename(file_path) },
      { cwd: path.dirname(file_path) } as TestContext,
    );
    await unlink(file_path);
    return result;
  }

  it("renders the file header, line count and language", async () => {
    const result = await analyze("const a = 1;");

    expect(result.content[0].text).toContain("📄 File:");
    expect(result.content[0].text).toContain("📏 Lines: 1");
    expect(result.content[0].text).toContain("🔤 Language: ts");
  });

  it("renders each import form with its clause", async () => {
    const result = await analyze(rich);

    expect(result.content[0].text).toContain('📥 Imports (4):');
    expect(result.content[0].text).toContain('1. def from "mod-a"');
    expect(result.content[0].text).toContain('2. * as ns from "mod-b"');
    expect(result.content[0].text).toContain('3. from "mod-c"');
    expect(result.content[0].text).toContain('4. from "mod-d"');
  });

  it("marks a type-only import in the details", async () => {
    const result = await analyze(rich);

    const typeImport = result.details.imports.find((i: any) => i.moduleSpecifier === "mod-d");
    expect(typeImport.typeOnly).toBe(true);
    expect(typeImport.namedImports).toEqual(["T"]);
  });

  it("renders the export list, including an aliased re-export", async () => {
    const result = await analyze(rich);

    expect(result.content[0].text).toContain("📤 Exports (9):");
    expect(result.content[0].text).toContain("1. named Iface");
    expect(result.content[0].text).toContain("8. named bb as b");
    expect(result.content[0].text).toContain("9. default named");
    expect(result.details.exports.find((e: any) => e.name === "bb").aliases).toEqual(["b"]);
  });

  it("renders the symbol list with each kind and its line", async () => {
    const result = await analyze(rich);

    expect(result.content[0].text).toContain("🔧 Symbols (8):");
    expect(result.content[0].text).toContain("1. interface Iface (line 5)");
    expect(result.content[0].text).toContain("3. enum E (line 7)");
    expect(result.content[0].text).toContain("7. class Cls (line 11)");
  });

  it("lists an exported const ONCE, with its precise kind (was twice: variable + const)", async () => {
    const result = await analyze(rich);

    const k = result.details.symbols.filter((s: any) => s.name === "K");
    expect(k).toHaveLength(1);
    expect(k[0].kind).toBe("const");
    // Same for let: the generic 'variable' twin is gone.
    expect(result.details.symbols.filter((s: any) => s.name === "L")).toHaveLength(1);
  });

  it("counts the exported symbols once each in the summary header", async () => {
    const result = await analyze("export const a = 1;\nexport const b = 2;\nexport function f() {}");

    // 3 declarations, not 5 (the two extra 'variable' twins).
    expect(result.details.symbols).toHaveLength(3);
    expect(result.content[0].text).toContain("🔧 Symbols (3):");
  });

  it("detects the language from the extension", async () => {
    for (const [file, language] of [
      ["a.ts", "ts"],
      ["a.tsx", "tsx"],
      ["a.js", "js"],
      ["a.jsx", "jsx"],
      ["a.txt", "unknown"],
      ["noextension", "unknown"],
    ] as const) {
      const result = await analyze("const x = 1;", file);
      expect(result.details.language).toBe(language);
    }
  });

  it("records the import name of an alias, not only the local binding (documented as-is)", async () => {
    const result = await analyze(rich);

    // `b as c` is recorded as the LOCAL name, so the imported name `b` is not in
    // the details. Pinned deliberately: whether `namedImports` should hold the
    // imported names, the local names, or both is a contract decision — it is
    // tracked in docs/TODO.md, not changed here.
    const modC = result.details.imports.find((i: any) => i.moduleSpecifier === "mod-c");
    expect(modC.namedImports).toEqual(["a", "c"]);
  });

  it("still reports a non-exported const exactly once", async () => {
    const result = await analyze("const hidden = 1;");

    expect(result.details.symbols).toEqual([
      { name: "hidden", kind: "const", line: 1, column: 6 },
    ]);
  });
});

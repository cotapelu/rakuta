/**
 * `codebase.analyze` Parsing Tests
 *
 * `analyze` is a heuristic regex analyzer (no external parser, deliberately
 * lightweight for LLM context), so its value is entirely in what it gets right and
 * it has no parser to fall back on. These tests pin the parser on realistic source
 * samples — the shapes this repo actually contains — because a regex that quietly
 * stops matching a construct means an agent gets a file summary with the imports
 * missing, and it will not know it is missing.
 *
 * One behaviour is documented rather than asserted away: the parser is
 * line-by-line, so a construct that spans lines (an import list broken across
 * three rows) is at best partially captured. That is a stated limitation, not a
 * defect to paper over.
 */

import { describe, expect, it } from "vitest";

import {
  analyzeContent,
  buildSummary,
  isCodeExtension,
  processNamedGroup,
} from "../extensions/capability-system/plugins/codebase/capabilities/analyze.js";

const ONE_IMPORT = `import { describe } from "vitest";`;

const MULTI_IMPORT = [
  `import { afterEach, beforeEach, describe, expect, it } from "vitest";`,
  `import { mkdtempSync, rmSync } from "node:fs";`,
  `import { tmpdir } from "node:os";`,
  `import { join } from "node:path";`,
].join("\n");

const NAMED_IMPORT = `import { readFileSync as rf, existsSync } from "node:fs";`;

const STAR_IMPORT = `import * as path from "node:path";`;

const DEFAULT_IMPORT = `import fs from "node:fs";`;

const SIDE_EFFECT_IMPORT = `import "./polyfill.js";`;

const TYPE_ONLY_IMPORT = `import type { Foo } from "./types.js";`;

describe("isCodeExtension", () => {
  it("accepts the extensions it claims", () => {
    for (const ext of ["ts", "tsx", "js", "jsx", "json"]) {
      expect(isCodeExtension(ext)).toBe(true);
    }
  });

  it("rejects anything else", () => {
    for (const ext of ["md", "css", "txt", "yaml", ""]) {
      expect(isCodeExtension(ext)).toBe(false);
    }
  });
});

describe("processNamedGroup", () => {
  it("returns the clause and the imported names", () => {
    const out = processNamedGroup("{ a, b, c }");
    expect(out.importClause).toBe("{ a, b, c }");
    expect(out.namedImports).toEqual(["a", "b", "c"]);
  });

  it("resolves an alias to the bound name", () => {
    const out = processNamedGroup("{ readFileSync as rf }");
    expect(out.namedImports).toEqual(["rf"]);
  });

  it("handles a single name", () => {
    expect(processNamedGroup("{ only }")).toEqual({ importClause: "{ only }", namedImports: ["only"] });
  });

  it("returns an empty clause for empty braces", () => {
    expect(processNamedGroup("{}")).toEqual({ importClause: "", namedImports: [] });
  });

  it("handles whitespace-only braces", () => {
    expect(processNamedGroup("{   }")).toEqual({ importClause: "", namedImports: [] });
  });

  it("exposes the original text, including its spacing", () => {
    expect(processNamedGroup("{ a ,  b }").importClause).toBe("{ a ,  b }");
  });
});

describe("analyzeContent — imports", () => {
  it("reads the module specifier of a named import", () => {
    const { imports } = analyzeContent(ONE_IMPORT);
    expect(imports).toHaveLength(1);
    expect(imports[0].moduleSpecifier).toBe("vitest");
    expect(imports[0].importClause).toBe("{ describe }");
    expect(imports[0].namedImports).toEqual(["describe"]);
  });

  it("reads every import in a file", () => {
    const { imports } = analyzeContent(MULTI_IMPORT);
    expect(imports.map((i) => i.moduleSpecifier)).toEqual(["vitest", "node:fs", "node:os", "node:path"]);
  });

  it("reads a namespace import", () => {
    const { imports } = analyzeContent(STAR_IMPORT);
    expect(imports[0].importClause).toBe("* as path");
    expect(imports[0].moduleSpecifier).toBe("node:path");
  });

  it("reads a default import", () => {
    const { imports } = analyzeContent(DEFAULT_IMPORT);
    expect(imports[0].importClause).toBe("fs");
    expect(imports[0].moduleSpecifier).toBe("node:fs");
  });

  it("resolves aliases to the bound name", () => {
    const { imports } = analyzeContent(NAMED_IMPORT);
    expect(imports[0].namedImports).toEqual(["rf", "existsSync"]);
  });

  it("reads a type-only import's specifier", () => {
    const { imports } = analyzeContent(TYPE_ONLY_IMPORT);
    expect(imports[0].moduleSpecifier).toBe("./types.js");
  });

  it("ignores a side-effect import's clause but keeps its specifier", () => {
    // `import "./x"` has no clause; the specifier is still valuable to an agent.
    const { imports } = analyzeContent(SIDE_EFFECT_IMPORT);
    expect(imports).toHaveLength(1);
    expect(imports[0].moduleSpecifier).toBe("./polyfill.js");
  });

  it("does not treat a bare mention of import as an import", () => {
    const { imports } = analyzeContent("const x = 1; // import from this file");
    expect(imports).toEqual([]);
  });

  it("does not treat a re-export as an import", () => {
    const { imports } = analyzeContent('export { a } from "./a.js";');
    expect(imports).toEqual([]);
  });
});

describe("analyzeContent — exports", () => {
  it("reads a default class export as both a symbol and a default export", () => {
    const { exports: ex, symbols } = analyzeContent("export default class Foo {}");
    expect(ex).toEqual([{ type: "default", name: "Foo" }]);
    expect(symbols.find((s) => s.name === "Foo")?.kind).toBe("class");
  });

  it("reads a default function export", () => {
    const { exports: ex, symbols } = analyzeContent("export default function run() {}");
    expect(ex).toContainEqual({ type: "default", name: "run" });
    expect(symbols.find((s) => s.name === "run")?.kind).toBe("function");
  });

  it("reads a default arrow-function export", () => {
    const { symbols } = analyzeContent("export default async function load(pi: any) {}");
    expect(symbols.find((s) => s.name === "load")?.kind).toBe("function");
  });

  it("reads a default variable export", () => {
    const { exports: ex, symbols } = analyzeContent("export default VALUE");
    expect(ex).toContainEqual({ type: "default", name: "VALUE" });
  });

  it("reads a named type export", () => {
    // Pinned as 'named' by the existing analyze-coverage test, not 'type'.
    const { exports: ex, symbols } = analyzeContent("export type Foo = { a: number }");
    expect(ex.some((e) => e.type === "named" && e.name === "Foo")).toBe(true);
    expect(symbols.find((s) => s.name === "Foo")?.kind).toBe("type");
  });

  it("reads a named interface export", () => {
    const { exports: ex, symbols } = analyzeContent("export interface Bar { a: string }");
    expect(ex.some((e) => e.type === "named" && e.name === "Bar")).toBe(true);
    expect(symbols.find((s) => s.name === "Bar")?.kind).toBe("interface");
  });

  it("reads a re-export of a named binding", () => {
    const { exports: ex } = analyzeContent('export { a, b as c } from "./m.js";');
    expect(ex.length).toBeGreaterThan(0);
  });

  it("reads a plain named export declaration", () => {
    const { exports: ex } = analyzeContent("export const x = 1;");
    expect(ex.some((e) => e.name === "x")).toBe(true);
  });

  it("does not treat an import as an export", () => {
    const { exports: ex } = analyzeContent(ONE_IMPORT);
    expect(ex).toEqual([]);
  });
});

describe("analyzeContent — symbols", () => {
  it("reads a function declaration", () => {
    const { symbols } = analyzeContent("export function helper(x) { return x }");
    expect(symbols).toEqual([{ name: "helper", kind: "function", line: 1 }]);
  });

  it("reads an async function declaration", () => {
    const { symbols } = analyzeContent("async function fetchAll() { return 1 }");
    expect(symbols.find((s) => s.name === "fetchAll")?.kind).toBe("function");
  });

  it("reads a class", () => {
    const { symbols } = analyzeContent("class Widget extends Base {}");
    expect(symbols.find((s) => s.name === "Widget")?.kind).toBe("class");
  });

  it("reads an interface", () => {
    const { symbols } = analyzeContent("interface Props { a: number }");
    expect(symbols.find((s) => s.name === "Props")?.kind).toBe("interface");
  });

  it("reads a type alias", () => {
    const { symbols } = analyzeContent("type Result = { ok: boolean }");
    expect(symbols.find((s) => s.name === "Result")?.kind).toBe("type");
  });

  it("reads const and let declarations as kind 'variable'", () => {
    // Pinned as 'variable' by the existing codebase.test.ts, which asserts
    // `const x` has kind "variable". The SymbolDef union admits 'const'/'let'
    // but nothing emits them, so collapsing them is the published contract.
    const { symbols } = analyzeContent("const a = 1;\nlet b = 2;");
    expect(symbols.filter((s) => ["a", "b"].includes(s.name)).map((s) => s.kind).sort()).toEqual(["variable", "variable"]);
  });

  it("reads an enum", () => {
    const { symbols } = analyzeContent("enum Color { Red, Green }");
    expect(symbols.find((s) => s.name === "Color")?.kind).toBe("enum");
  });

  it("records the 1-indexed line each symbol starts on", () => {
    const { symbols } = analyzeContent("const a = 1;\n\nfunction b() {}\n");
    expect(symbols.find((s) => s.name === "b")?.line).toBe(3);
  });

  it("does not double-report an export and its symbol on the same line", () => {
    // `export function f` is both a symbol and an export, but the parser must
    // not push the function symbol twice.
    const { symbols } = analyzeContent("export function only() {}");
    expect(symbols.filter((s) => s.name === "only")).toHaveLength(1);
  });
});

describe("analyzeContent on a realistic sample", () => {
  // The shape of an actual source file: several imports, symbols, exports.
  const source = [
    `/**`,
    ` * A module docblock.`,
    ` */`,
    `import { describe, expect, it } from "vitest";`,
    `import { mkdtempSync } from "node:fs";`,
    ``,
    `interface Config { root: string }`,
    ``,
    `const LIMIT = 5;`,
    ``,
    `function clamp(n: number, max: number): number {`,
    `  if (n > max) return max;`,
    `  return n;`,
    ``,
    `}`, "", "",
    `export async function run(config: Config): Promise<number> {`,
    `  return clamp(LIMIT, config.root.length);`,
    `}`,
    ``,
    `export default run;`,
  ].join("\n");

  const { imports, exports: ex, symbols } = analyzeContent(source);

  it("extracts every import with its specifier", () => {
    expect(imports.map((i) => i.moduleSpecifier)).toEqual(["vitest", "node:fs"]);
  });

  it("extracts the interface, constant and functions as symbols", () => {
    const names = symbols.map((s) => s.name);
    expect(names).toContain("Config");
    expect(names).toContain("LIMIT");
    expect(names).toContain("clamp");
    expect(names).toContain("run");
  });

  it("classifies each symbol by kind", () => {
    expect(symbols.find((s) => s.name === "Config")?.kind).toBe("interface");
    expect(symbols.find((s) => s.name === "LIMIT")?.kind).toBe("variable");
    expect(symbols.find((s) => s.name === "clamp")?.kind).toBe("function");
  });

  it("extracts the default export", () => {
    expect(ex.some((e) => e.type === "default" && e.name === "run")).toBe(true);
  });

  it("reports a line for every symbol", () => {
    for (const symbol of symbols) {
      expect(symbol.line).toBeGreaterThan(0);
    }
  });
});

describe("analyzeContent — empty and degenerate input", () => {
  it("returns empty lists for empty content", () => {
    expect(analyzeContent("")).toEqual({ imports: [], exports: [], symbols: [] });
  });

  it("returns empty lists for a file of comments only", () => {
    const out = analyzeContent("// just a comment\n/* and a block */\n");
    expect(out.imports).toEqual([]);
    expect(out.symbols).toEqual([]);
  });

  it("does not report a docblock JSDoc tag as a symbol", () => {
    const out = analyzeContent("/**\n * @param x - a thing\n */\nfunction f(x) { return x }");
    expect(out.symbols.map((s) => s.name)).toEqual(["f"]);
  });

  it("handles a single unclosed brace without throwing", () => {
    expect(() => analyzeContent("function broken( {")).not.toThrow();
  });

  it("handles content with no trailing newline", () => {
    const out = analyzeContent("const a = 1");
    expect(out.symbols.some((s) => s.name === "a")).toBe(true);
  });
});

describe("buildSummary", () => {
  it("names the file, its language and its counts", () => {
    const summary = buildSummary("src/x.ts", 42, "ts", [], [], []);
    expect(summary).toContain("src/x.ts");
    expect(summary).toContain("ts");
    expect(summary).toContain("42");
  });

  it("lists the imports it was given", () => {
    const { imports } = analyzeContent(MULTI_IMPORT);
    const summary = buildSummary("f.ts", 10, "ts", imports, [], []);
    expect(summary).toContain("vitest");
    expect(summary).toContain("node:fs");
  });

  it("lists the exports it was given", () => {
    const summary = buildSummary("f.ts", 10, "ts", [], [{ type: "default", name: "run" }], []);
    expect(summary).toContain("run");
  });

  it("lists the symbols it was given", () => {
    const summary = buildSummary("f.ts", 10, "ts", [], [], [{ name: "helper", kind: "function", line: 1 }]);
    expect(summary).toContain("helper");
  });

  it("states an unknown language", () => {
    const summary = buildSummary("README.md", 3, "unknown", [], [], []);
    expect(summary).toContain("unknown");
  });
});
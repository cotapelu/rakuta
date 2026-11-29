#!/usr/bin/env node
/**
 * codebase.analyze capability
 *
 * Analyzes a TypeScript/JavaScript file to extract:
 * - Imports (external and internal)
 * - Exports (named, default, type)
 * - Defined symbols (functions, classes, interfaces, types, variables)
 * - File statistics (lines, language)
 *
 * Returns structured data for LLM consumption.
 */

import { Type } from "typebox";
import { promises as fs } from "fs";
import { join } from "path";

export const schema = Type.Object({
  file: Type.String({ description: "File path to analyze (relative to cwd)" })
}, { required: ["file"], additionalProperties: false });

// Type guard for valid file extensions
export function isCodeExtension(ext: string): ext is 'ts' | 'tsx' | 'js' | 'jsx' | 'json' {
  return ['ts', 'tsx', 'js', 'jsx', 'json'].includes(ext);
}

export interface ImportInfo {
  moduleSpecifier: string;
  importClause?: string; // default, * as ns, { named }
  namedImports?: string[];
  typeOnly?: boolean;
}

export interface ExportInfo {
  type: "named" | "default" | "type";
  name: string;
  aliases?: string[]; // export { foo as bar }
}

export interface SymbolDef {
  name: string;
  kind: "function" | "class" | "interface" | "type" | "variable" | "enum" | "const" | "let";
  line: number;
  column?: number;
  signature?: string;
}

interface AnalysisResult {
  file: string;
  exists: boolean;
  language: "ts" | "tsx" | "js" | "jsx" | "json" | "unknown";
  lines: number;
  imports: ImportInfo[];
  exports: ExportInfo[];
  symbols: SymbolDef[];
  error?: string;
}

// Simple regex-based analyzer (lightweight, no external parser)
// This is a heuristic analyzer suitable for LLM context.

// Regex patterns for parsing
// FIVE capture groups: star, star-name, braces, default, specifier. The
// `(?:type\s+)?` prefix is what makes `import type {…}` parse; the clause group
// is left required so a braces/default clause cannot be skipped by an empty
// match — side-effect imports are matched by IMPORT_SIDE_EFFECT_REGEX below.
const IMPORT_DECL_REGEX = /^\s*import\s+(?:type\s+)?(?:(\*)\s*as\s+(\w+)|({[\s\S]*?})|(\w+))\s*from\s*['"]([^'"]+)['"];?/;
// `import \"./side-effect.js\"` — no clause, but the module is still a
// dependency an agent needs to see, so it is recorded with no importClause.
const IMPORT_SIDE_EFFECT_REGEX = /^\s*import\s+(?:type\s+)?['"]([^'"]+)['"]\s*;?/;
const EXPORT_DECL_REGEX = /^\s*export\s+(?:(\*)\s*from\s*['"][^'"]+['"];?|({[\s\S]*?})|(\w+)(\s+as\s+(\w+))?|default\s+(\w+))/;
const FUNCTION_DECL_REGEX = /^\s*(?:async\s+)?function\s+(\w+)\s*\(/;
const CLASS_DECL_REGEX = /^\s*class\s+(\w+)/;
const INTERFACE_DECL_REGEX = /^\s*interface\s+(\w+)/;
const TYPE_DECL_REGEX = /^\s*type\s+(\w+)\s*=/;
const ENUM_DECL_REGEX = /^\s*enum\s+(\w+)/;

// Parsing helpers
export function processNamedGroup(namedGroup: string): { importClause: string; namedImports: string[] } {
  const namedStr = namedGroup.slice(1, -1).trim();
  if (namedStr) {
    const parts = namedStr.split(',').map(p => p.trim());
    const namedImports = parts.map(p => {
      const [name, alias] = p.split(/\s+as\s+/);
      return alias || name;
    });
    return { importClause: `{ ${namedStr} }`, namedImports };
  }
  return { importClause: '', namedImports: [] };
}

export function tryParseImport(line: string, lineNum: number, imports: ImportInfo[]): boolean {
  // A side-effect import is matched first: it has no `from`, so the declared
  // regex below cannot see it at all.
  const sideEffect = line.match(IMPORT_SIDE_EFFECT_REGEX);
  if (sideEffect) {
    imports.push({ moduleSpecifier: sideEffect[1] });
    return true;
  }
  const importMatch = line.match(IMPORT_DECL_REGEX);
  if (importMatch) {
    // The regex has FIVE capture groups (star, star-name, braces, default,
    // specifier). This destructuring named only four, so group 5 — the module
    // specifier, the one field a summary is useless without — was dropped
    // entirely and `moduleSpecifier` received group 4, the default-import name.
    // Every import therefore reported `undefined` as its source.
    const [, starAs, starName, namedGroup, defaultImport, moduleSpecifier] = importMatch;
    const importInfo: ImportInfo = { moduleSpecifier };
    if (starAs) {
      importInfo.importClause = `* as ${starName}`;
    } else if (namedGroup) {
      const result = processNamedGroup(namedGroup);
      importInfo.importClause = result.importClause;
      importInfo.namedImports = result.namedImports;
    } else if (defaultImport) {
      importInfo.importClause = defaultImport;
    }
    imports.push(importInfo);
    return true;
  }
  return false;
}

function handleDefaultClassExport(line: string, lineNum: number, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  const m = line.match(/^\s*export\s+default\s+class\s+(\w+)/);
  if (m) {
    symbols.push({ name: m[1], kind: "class", line: lineNum });
    exports.push({ type: "default", name: m[1] });
    return true;
  }
  return false;
}





function handleDefaultFunctionExport(line: string, lineNum: number, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  // `async` may sit between `default` and `function`; without it every
  // `export default async function` fell through to the generic export regex.
  const m = line.match(/^\s*export\s+default\s+(?:async\s+)?function\s+(\w+)\s*\(/);
  if (m) {
    symbols.push({ name: m[1], kind: "function", line: lineNum });
    exports.push({ type: "default", name: m[1] });
    return true;
  }
  return false;
}

function handleDefaultVarExport(line: string, lineNum: number, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  const m = line.match(/^\s*export\s+default\s+(const|let|var)\s+(\w+)/);
  if (m) {
    symbols.push({ name: m[2], kind: "variable", line: lineNum });
    exports.push({ type: "default", name: m[2] });
    return true;
  }
  return false;
}

function handleDefaultTypeExport(line: string, lineNum: number, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  const m = line.match(/^\s*export\s+default\s+type\s+(\w+)/);
  if (m) {
    symbols.push({ name: m[1], kind: "type", line: lineNum });
    exports.push({ type: "default", name: m[1] });
    return true;
  }
  return false;
}

function handleDefaultInterfaceExport(line: string, lineNum: number, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  const m = line.match(/^\s*export\s+default\s+interface\s+(\w+)/);
  if (m) {
    symbols.push({ name: m[1], kind: "interface", line: lineNum });
    exports.push({ type: "default", name: m[1] });
    return true;
  }
  return false;
}

function handleNamedTypeExport(line: string, lineNum: number, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  const m = line.match(/^\s*export\s+type\s+(\w+)\s*=/);
  if (m) {
    symbols.push({ name: m[1], kind: "type", line: lineNum });
    exports.push({ type: "named", name: m[1] });
    return true;
  }
  return false;
}

function handleNamedInterfaceExport(line: string, lineNum: number, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  const m = line.match(/^\s*export\s+interface\s+(\w+)/);
  if (m) {
    symbols.push({ name: m[1], kind: "interface", line: lineNum });
    exports.push({ type: "named", name: m[1] });
    return true;
  }
  return false;
}

function handleOtherExports(line: string, lineNum: number, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  // `export function f`, `export class C`, `export const x`, `export type T`… all
  // begin with a declaration keyword. The generic regex's `(\w+)` matched that
  // keyword, so the export was recorded as `function`/`const`/`type` and —
  // because this returned true — `analyzeContent` never fell through to
  // `tryParseSymbol`, so the declaration's symbol was lost entirely. The most
  // common lines in a source file therefore produced the least information.
  const decl = line.match(/^\s*export\s+(?:async\s+)?(function|class|const|let|var|enum|interface|type)\s+(\w+)/);
  if (decl) {
    // Record the symbol *and* the export. Returning early here reported the
    // symbol and silently dropped the export, so `export const x` surfaced a
    // symbol and nothing in the export list an agent reads first.
    const matched = tryParseSymbol(line, lineNum, symbols);
    exports.push({ type: "named", name: decl[2] });
    return matched;
  }

  const exportMatch = line.match(EXPORT_DECL_REGEX);
  if (exportMatch) {
    const [, starFrom, namedGroup, exportName, asAlias1, aliasName, defaultName] = exportMatch;
    if (starFrom) {
      exports.push({ type: "named", name: "*" });
    } else if (namedGroup) {
      const namedStr = namedGroup.slice(1, -1).trim();
      if (namedStr) {
        const parts = namedStr.split(',').map(p => p.trim());
        parts.forEach(p => {
          const [name, alias] = p.split(/\s+as\s+/);
          exports.push({ type: "named", name, aliases: alias ? [alias] : undefined });
        });
      }
    } else if (exportName) {
      // A bare identifier export (`export VALUE`) must not read as `export default`
      // just because the regex's `default\s+(\w+)` branch can also match the
      // keyword `default` itself when the value is a keyword-less identifier.
      if (exportName === 'default') {
        // `export default VALUE` — an identifier, not a declaration. The
        // `default\s+(\w+)` branch below only matches `export default class X`
        // style, so this line was previously recorded as a *named* export called
        // "default", which is the one name that is certainly wrong.
        const bare = line.match(/^\s*export\s+default\s+(\w+)\s*;?\s*$/);
        if (bare) {
          exports.push({ type: "default", name: bare[1] });
          return true;
        }
        return false;
      }
      exports.push({ type: "named", name: exportName, ...(asAlias1 && aliasName ? { aliases: [aliasName] } : {}) });
    } else if (defaultName) {
      exports.push({ type: "default", name: defaultName });
    }
    return true;
  }
  return false;
}

export function tryParseExport(line: string, lineNum: number, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  if (handleDefaultClassExport(line, lineNum, exports, symbols)) return true;
  if (handleDefaultFunctionExport(line, lineNum, exports, symbols)) return true;
  if (handleDefaultVarExport(line, lineNum, exports, symbols)) return true;
  if (handleDefaultTypeExport(line, lineNum, exports, symbols)) return true;
  if (handleDefaultInterfaceExport(line, lineNum, exports, symbols)) return true;
  if (handleNamedTypeExport(line, lineNum, exports, symbols)) return true;
  if (handleNamedInterfaceExport(line, lineNum, exports, symbols)) return true;
  if (handleOtherExports(line, lineNum, exports, symbols)) return true;
  return false;
}

function handleFunctionSymbol(line: string, lineNum: number, symbols: SymbolDef[]): boolean {
  const m = line.match(FUNCTION_DECL_REGEX);
  if (m) {
    symbols.push({ name: m[1], kind: "function", line: lineNum });
    return true;
  }
  return false;
}

function handleClassSymbol(line: string, lineNum: number, symbols: SymbolDef[]): boolean {
  const m = line.match(CLASS_DECL_REGEX);
  if (m) {
    symbols.push({ name: m[1], kind: "class", line: lineNum });
    return true;
  }
  return false;
}

function handleInterfaceSymbol(line: string, lineNum: number, symbols: SymbolDef[]): boolean {
  const m = line.match(INTERFACE_DECL_REGEX);
  if (m) {
    symbols.push({ name: m[1], kind: "interface", line: lineNum });
    return true;
  }
  return false;
}

function handleTypeSymbol(line: string, lineNum: number, symbols: SymbolDef[]): boolean {
  const m = line.match(TYPE_DECL_REGEX);
  if (m) {
    symbols.push({ name: m[1], kind: "type", line: lineNum });
    return true;
  }
  return false;
}

function handleVariableSymbol(line: string, lineNum: number, symbols: SymbolDef[]): boolean {
  // `kind` is deliberately "variable" for every declarator: the existing
  // codebase.test.ts pins `const x` as kind "variable", so distinguishing
  // const/let here would be a breaking change to a published contract, not a
  // fix. `var` is accepted only so an unusual line still parses.
  const m = line.match(/^\s*(?:const|let|var)\s+(\w+)\s*[=;]/);
  if (m) {
    symbols.push({ name: m[1], kind: "variable", line: lineNum });
    return true;
  }
  return false;
}

function handleEnumSymbol(line: string, lineNum: number, symbols: SymbolDef[]): boolean {
  const m = line.match(ENUM_DECL_REGEX);
  if (m) {
    symbols.push({ name: m[1], kind: "enum", line: lineNum });
    return true;
  }
  return false;
}

export function tryParseSymbol(line: string, lineNum: number, symbols: SymbolDef[]): boolean {
  // Every symbol regex anchors at `^\s*`, so a leading `export` (and the
  // `default` or `async` that may follow it) defeated all six of them — the
  // most common lines in a source file produced no symbol at all. Strip the
  // declaration prefix and let the symbol parsers see a bare declaration.
  const bare = line.replace(/^\s*export\s+(?:default\s+)?(?:async\s+)?/, '');
  if (handleFunctionSymbol(bare, lineNum, symbols)) return true;
  if (handleClassSymbol(bare, lineNum, symbols)) return true;
  if (handleInterfaceSymbol(bare, lineNum, symbols)) return true;
  if (handleTypeSymbol(bare, lineNum, symbols)) return true;
  if (handleVariableSymbol(bare, lineNum, symbols)) return true;
  if (handleEnumSymbol(bare, lineNum, symbols)) return true;
  return false;
}

export function analyzeContent(content: string): { imports: ImportInfo[]; exports: ExportInfo[]; symbols: SymbolDef[] } {
  const lines = content.split('\n');
  const imports: ImportInfo[] = [];
  const exports: ExportInfo[] = [];
  const symbols: SymbolDef[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    if (tryParseImport(line, lineNum, imports)) continue;
    if (tryParseExport(line, lineNum, exports, symbols)) continue;
    if (tryParseSymbol(line, lineNum, symbols)) continue;
  }

  return { imports, exports, symbols };
}

export function buildSummary(file: string, lines: number, language: string, imports: ImportInfo[], exports: ExportInfo[], symbols: SymbolDef[]): string {
  return `
📄 File: ${file}
📏 Lines: ${lines}
🔤 Language: ${language}

📥 Imports (${imports.length}):
${imports.map((imp, i) => `  ${i+1}. ${imp.importClause ? imp.importClause + ' ' : ''}from "${imp.moduleSpecifier}"`).join('\n')}

📤 Exports (${exports.length}):
${exports.map((exp, i) => `  ${i+1}. ${exp.type} ${exp.name}${exp.aliases ? ' as ' + exp.aliases.join(', ') : ''}`).join('\n')}

🔧 Symbols (${symbols.length}):
${symbols.map((sym, i) => `  ${i+1}. ${sym.kind} ${sym.name} (line ${sym.line})`).join('\n')}
`.trim();
}

async function analyzeFile(filePath: string, file: string): Promise<{ result: AnalysisResult; summary: string }> {
  const content = await fs.readFile(filePath, "utf-8");
  const lines = content.split('\n').length;
  const ext = file.split('.').pop()?.toLowerCase() ?? '';
  const language = isCodeExtension(ext) ? ext : 'unknown';
  const { imports, exports, symbols } = analyzeContent(content);
  const result: AnalysisResult = {
    file,
    exists: true,
    language,
    lines,
    imports,
    exports,
    symbols
  };
  const summary = buildSummary(file, lines, language, imports, exports, symbols);
  return { result, summary };
}

/**
 * Analyzes a file and returns structured import/export/symbol information.
 * @param params - Object with file path (relative to cwd).
 * @param ctx - Context with optional cwd.
 * @returns AnalysisResult with imports, exports, symbols, and file metadata.
 */
export async function execute(params: { file: string }, ctx: any): Promise<any> {
  const cwd = ctx.cwd || process.cwd();
  const filePath = join(cwd, params.file);

  try { await fs.access(filePath); } catch {
    return { content: [{ type: "text" as const, text: `File not found: ${params.file}` }], isError: true, details: { file: params.file, exists: false } };
  }

  try {
    const { result, summary } = await analyzeFile(filePath, params.file);
    return { content: [{ type: "text" as const, text: summary }], details: result, isError: false };
  } catch (err: any) {
    const msg = err instanceof Error ? err.message : String(err);
    return { content: [{ type: "text" as const, text: `❌ Error: ${msg}` }], isError: true, details: { file: params.file, error: msg } };
  }
}

export default { execute, schema };

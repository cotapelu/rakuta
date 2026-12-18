#!/usr/bin/env node
/**
 * codebase.analyze parsing helpers.
 *
 * Extracted from analyze.ts to satisfy quality gate
 * (max-lines-per-function: 20).
 */

import { type ImportInfo, type ExportInfo, type SymbolDef, IMPORT_DECL_REGEX, EXPORT_DECL_REGEX, GROUP_STAR_TOKEN, GROUP_STAR_ALIAS, GROUP_NAMED_GROUP, GROUP_DEFAULT_IMPORT, GROUP_MODULE_SPECIFIER, FUNCTION_DECL_REGEX, CLASS_DECL_REGEX, INTERFACE_DECL_REGEX, TYPE_DECL_REGEX, VAR_DECL_REGEX, ENUM_DECL_REGEX } from "./analyze-core.js";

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
  const importMatch = line.match(IMPORT_DECL_REGEX);
  if (!importMatch) return false;
  const { importClause, namedImports } = buildImportInfo(importMatch);
  imports.push({ moduleSpecifier: importMatch[GROUP_MODULE_SPECIFIER], importClause, namedImports });
  return true;
}

function buildImportInfo(m: RegExpMatchArray): { importClause: string; namedImports: string[] } {
  if (m[GROUP_STAR_TOKEN]) {
    return { importClause: `* as ${m[GROUP_STAR_ALIAS]}`, namedImports: [] };
  }
  if (m[GROUP_NAMED_GROUP]) {
    return processNamedGroup(m[GROUP_NAMED_GROUP]);
  }
  if (m[GROUP_DEFAULT_IMPORT]) {
    return { importClause: m[GROUP_DEFAULT_IMPORT], namedImports: [] };
  }
  return { importClause: '', namedImports: [] };
}

export function handleDefaultClassExport(line: string, lineNum: number, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  const m = line.match(/^\s*export\s+default\s+class\s+(\w+)/);
  if (m) {
    symbols.push({ name: m[1], kind: "class", line: lineNum });
    exports.push({ type: "default", name: m[1] });
    return true;
  }
  return false;
}

export function handleDefaultInterfaceExport(line: string, lineNum: number, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  const m = line.match(/^\s*export\s+default\s+interface\s+(\w+)/);
  if (m) {
    symbols.push({ name: m[1], kind: "interface", line: lineNum });
    exports.push({ type: "default", name: m[1] });
    return true;
  }
  return false;
}

export function handleDefaultTypeExport(line: string, lineNum: number, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  const m = line.match(/^\s*export\s+default\s+type\s+(\w+)\s*=/);
  if (m) {
    symbols.push({ name: m[1], kind: "type", line: lineNum });
    exports.push({ type: "default", name: m[1] });
    return true;
  }
  return false;
}

export function handleDefaultFunctionExport(line: string, lineNum: number, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  const m = line.match(/^\s*export\s+default\s+function\s+(\w+)\s*\(/);
  if (m) {
    symbols.push({ name: m[1], kind: "function", line: lineNum });
    exports.push({ type: "default", name: m[1] });
    return true;
  }
  return false;
}

export function handleDefaultVarExport(line: string, lineNum: number, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  const m = line.match(/^\s*export\s+default\s+(const|let|var)\s+(\w+)/);
  if (m) {
    symbols.push({ name: m[2], kind: "variable", line: lineNum });
    exports.push({ type: "default", name: m[2] });
    return true;
  }
  return false;
}

export function handleNamedTypeExport(line: string, lineNum: number, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  const m = line.match(/^\s*export\s+type\s+(\w+)\s*=/);
  if (m) {
    symbols.push({ name: m[1], kind: "type", line: lineNum });
    exports.push({ type: "named", name: m[1] });
    return true;
  }
  return false;
}

export function handleNamedInterfaceExport(line: string, lineNum: number, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  const m = line.match(/^\s*export\s+interface\s+(\w+)/);
  if (m) {
    symbols.push({ name: m[1], kind: "interface", line: lineNum });
    exports.push({ type: "named", name: m[1] });
    return true;
  }
  return false;
}

export function handleOtherExports(line: string, lineNum: number, exports: ExportInfo[], _symbols: SymbolDef[]): boolean {
  const exportMatch = line.match(EXPORT_DECL_REGEX);
  if (!exportMatch) return false;
  const [, starFrom, namedGroup, exportName, asAlias1, aliasName, defaultName] = exportMatch;
  if (starFrom) {
    exports.push({ type: "named", name: "*" });
  } else if (namedGroup) {
    addNamedGroupExports(namedGroup, exports);
  } else if (exportName) {
    exports.push({ type: "named", name: exportName, ...(asAlias1 && aliasName ? { aliases: [aliasName] } : {}) });
  } else if (defaultName) {
    exports.push({ type: "default", name: defaultName });
  }
  return true;
}

function addNamedGroupExports(namedGroup: string, exports: ExportInfo[]): void {
  const namedStr = namedGroup.slice(1, -1).trim();
  if (!namedStr) return;
  namedStr.split(',').map(p => p.trim()).forEach(p => {
    const [name, alias] = p.split(/\s+as\s+/);
    exports.push({ type: "named", name, aliases: alias ? [alias] : undefined });
  });
}

export function handleFunctionSymbol(line: string, lineNum: number, symbols: SymbolDef[]): boolean {
  const m = line.match(FUNCTION_DECL_REGEX);
  if (m) {
    symbols.push({ name: m[1], kind: "function", line: lineNum });
    return true;
  }
  return false;
}

export function handleClassSymbol(line: string, lineNum: number, symbols: SymbolDef[]): boolean {
  const m = line.match(CLASS_DECL_REGEX);
  if (m) {
    symbols.push({ name: m[1], kind: "class", line: lineNum });
    return true;
  }
  return false;
}

export function handleInterfaceSymbol(line: string, lineNum: number, symbols: SymbolDef[]): boolean {
  const m = line.match(INTERFACE_DECL_REGEX);
  if (m) {
    symbols.push({ name: m[1], kind: "interface", line: lineNum });
    return true;
  }
  return false;
}

export function handleTypeSymbol(line: string, lineNum: number, symbols: SymbolDef[]): boolean {
  const m = line.match(TYPE_DECL_REGEX);
  if (m) {
    symbols.push({ name: m[1], kind: "type", line: lineNum });
    return true;
  }
  return false;
}

export function handleVariableSymbol(line: string, lineNum: number, symbols: SymbolDef[]): boolean {
  const m = line.match(VAR_DECL_REGEX);
  if (m) {
    symbols.push({ name: m[1], kind: "variable", line: lineNum });
    return true;
  }
  return false;
}

export function handleEnumSymbol(line: string, lineNum: number, symbols: SymbolDef[]): boolean {
  const m = line.match(ENUM_DECL_REGEX);
  if (m) {
    symbols.push({ name: m[1], kind: "enum", line: lineNum });
    return true;
  }
  return false;
}

export function tryParseExport(line: string, lineNum: number, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  if (handleDefaultClassExport(line, lineNum, exports, symbols)) return true;
  if (handleDefaultInterfaceExport(line, lineNum, exports, symbols)) return true;
  if (handleDefaultTypeExport(line, lineNum, exports, symbols)) return true;
  if (handleDefaultFunctionExport(line, lineNum, exports, symbols)) return true;
  if (handleDefaultVarExport(line, lineNum, exports, symbols)) return true;
  if (handleNamedTypeExport(line, lineNum, exports, symbols)) return true;
  if (handleNamedInterfaceExport(line, lineNum, exports, symbols)) return true;
  if (handleOtherExports(line, lineNum, exports, symbols)) return true;
  return false;
}

export function tryParseSymbol(line: string, lineNum: number, symbols: SymbolDef[]): boolean {
  if (handleFunctionSymbol(line, lineNum, symbols)) return true;
  if (handleClassSymbol(line, lineNum, symbols)) return true;
  if (handleInterfaceSymbol(line, lineNum, symbols)) return true;
  if (handleTypeSymbol(line, lineNum, symbols)) return true;
  if (handleVariableSymbol(line, lineNum, symbols)) return true;
  if (handleEnumSymbol(line, lineNum, symbols)) return true;
  return false;
}

#!/usr/bin/env node
/**
 * codebase.analyze parsing helpers.
 *
 * Extracted from analyze.ts to satisfy quality gate
 * (max-lines-per-function: 20).
 */

import { type ImportInfo, type ExportInfo, type SymbolDef, IMPORT_DECL_REGEX, EXPORT_DECL_REGEX, GROUP_STAR_TOKEN, GROUP_STAR_ALIAS, GROUP_NAMED_GROUP, GROUP_DEFAULT_IMPORT, GROUP_MODULE_SPECIFIER, FUNCTION_DECL_REGEX, CLASS_DECL_REGEX, INTERFACE_DECL_REGEX, TYPE_DECL_REGEX, VAR_DECL_REGEX, ENUM_DECL_REGEX } from "./analyze-core.js";

export function processNamedGroup(namedGroup: string): { importClause: string; namedImports?: string[] } {
  const namedStr = namedGroup.slice(1, -1).trim();
  if (namedStr) {
    const parts = namedStr.split(',').map(p => p.trim());
    const namedImports = parts.map(p => {
      const [name, alias] = p.split(/\s+as\s+/);
      return alias ?? name ?? "";
    });
    return { importClause: `{ ${namedStr} }`, namedImports };
  }
  return { importClause: '', namedImports: [] };
}

export function tryParseImport(_lineNum: number, line: string, imports: ImportInfo[]): boolean {
  const importMatch = line.match(IMPORT_DECL_REGEX);
  if (!importMatch) return false;
  const { importClause, namedImports } = buildImportInfo(importMatch);
  imports.push({ moduleSpecifier: importMatch[GROUP_MODULE_SPECIFIER] ?? "", importClause, namedImports });
  return true;
}

function buildImportInfo(m: RegExpMatchArray): { importClause: string; namedImports?: string[] } {
  if (m[GROUP_STAR_TOKEN]) {
    return { importClause: `* as ${m[GROUP_STAR_ALIAS]}` };
  }
  if (m[GROUP_NAMED_GROUP]) {
    return processNamedGroup(m[GROUP_NAMED_GROUP]);
  }
  if (m[GROUP_DEFAULT_IMPORT]) {
    return { importClause: m[GROUP_DEFAULT_IMPORT], namedImports: [] };
  }
  return { importClause: '', namedImports: [] };
}

export function handleDefaultClassExport(_lineNum: number, line: string, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  const m = line.match(/^\s*export\s+default\s+class\s+(\w+)/);
  if (m) {
    symbols.push({ name: m[1] ?? "", kind: "class", line: _lineNum });
    exports.push({ type: "default", name: m[1] ?? "" });
    return true;
  }
  return false;
}

export function handleDefaultInterfaceExport(_lineNum: number, line: string, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  const m = line.match(/^\s*export\s+default\s+interface\s+(\w+)/);
  if (m) {
    symbols.push({ name: m[1] ?? "", kind: "interface", line: _lineNum });
    exports.push({ type: "default", name: m[1] ?? "" });
    return true;
  }
  return false;
}

export function handleDefaultTypeExport(_lineNum: number, line: string, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  const m = line.match(/^\s*export\s+default\s+type\s+(\w+)\s*=/);
  if (m) {
    symbols.push({ name: m[1] ?? "", kind: "type", line: _lineNum });
    exports.push({ type: "default", name: m[1] ?? "" });
    return true;
  }
  return false;
}

export function handleDefaultFunctionExport(_lineNum: number, line: string, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  const m = line.match(/^\s*export\s+default\s+function\s+(\w+)\s*\(/);
  if (m) {
    symbols.push({ name: m[1] ?? "", kind: "function", line: _lineNum });
    exports.push({ type: "default", name: m[1] ?? "" });
    return true;
  }
  return false;
}

export function handleDefaultVarExport(_lineNum: number, line: string, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  const m = line.match(/^\s*export\s+default\s+(const|let|var)\s+(\w+)/);
  if (m) {
    symbols.push({ name: m[2] ?? "", kind: "variable", line: _lineNum });
    exports.push({ type: "default", name: m[2] ?? "" });
    return true;
  }
  return false;
}

export function handleNamedTypeExport(_lineNum: number, line: string, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  const m = line.match(/^\s*export\s+type\s+(\w+)\s*=/);
  if (m) {
    symbols.push({ name: m[1] ?? "", kind: "type", line: _lineNum });
    exports.push({ type: "named", name: m[1] ?? "" });
    return true;
  }
  return false;
}

export function handleNamedInterfaceExport(_lineNum: number, line: string, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  const m = line.match(/^\s*export\s+interface\s+(\w+)/);
  if (m) {
    symbols.push({ name: m[1] ?? "", kind: "interface", line: _lineNum });
    exports.push({ type: "named", name: m[1] ?? "" });
    return true;
  }
  return false;
}

export function handleOtherExports(_lineNum: number, line: string, exports: ExportInfo[], _symbols: SymbolDef[]): boolean {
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
  for (const p of namedStr.split(',').map(p => p.trim())) {
    const parts = p.split(/\s+as\s+/);
    if (parts.length > 1) {
      // export { local as exported } — name is local, aliases is exported
      exports.push({ type: "named", name: parts[0] ?? "", aliases: [parts[1] ?? ""] });
    } else {
      exports.push({ type: "named", name: parts[0] ?? "" });
    }
  }
}

export function handleFunctionSymbol(_lineNum: number, line: string, symbols: SymbolDef[]): boolean {
  const m = line.match(FUNCTION_DECL_REGEX);
  if (m) {
    symbols.push({ name: m[1] ?? "", kind: "function", line: _lineNum });
    return true;
  }
  return false;
}

export function handleClassSymbol(_lineNum: number, line: string, symbols: SymbolDef[]): boolean {
  const m = line.match(CLASS_DECL_REGEX);
  if (m) {
    symbols.push({ name: m[1] ?? "", kind: "class", line: _lineNum });
    return true;
  }
  return false;
}

export function handleInterfaceSymbol(_lineNum: number, line: string, symbols: SymbolDef[]): boolean {
  const m = line.match(INTERFACE_DECL_REGEX);
  if (m) {
    symbols.push({ name: m[1] ?? "", kind: "interface", line: _lineNum });
    return true;
  }
  return false;
}

export function handleTypeSymbol(_lineNum: number, line: string, symbols: SymbolDef[]): boolean {
  const m = line.match(TYPE_DECL_REGEX);
  if (m) {
    symbols.push({ name: m[1] ?? "", kind: "type", line: _lineNum });
    return true;
  }
  return false;
}

export function handleVariableSymbol(_lineNum: number, line: string, symbols: SymbolDef[]): boolean {
  const m = line.match(VAR_DECL_REGEX);
  if (m) {
    symbols.push({ name: m[1] ?? "", kind: "variable", line: _lineNum });
    return true;
  }
  return false;
}

export function handleEnumSymbol(_lineNum: number, line: string, symbols: SymbolDef[]): boolean {
  const m = line.match(ENUM_DECL_REGEX);
  if (m) {
    symbols.push({ name: m[1] ?? "", kind: "enum", line: _lineNum });
    return true;
  }
  return false;
}

export function tryParseExport(_lineNum: number, line: string, exports: ExportInfo[], symbols: SymbolDef[]): boolean {
  if (handleDefaultClassExport(_lineNum, line, exports, symbols)) return true;
  if (handleDefaultInterfaceExport(_lineNum, line, exports, symbols)) return true;
  if (handleDefaultTypeExport(_lineNum, line, exports, symbols)) return true;
  if (handleDefaultFunctionExport(_lineNum, line, exports, symbols)) return true;
  if (handleDefaultVarExport(_lineNum, line, exports, symbols)) return true;
  if (handleNamedTypeExport(_lineNum, line, exports, symbols)) return true;
  if (handleNamedInterfaceExport(_lineNum, line, exports, symbols)) return true;
  if (handleOtherExports(_lineNum, line, exports, symbols)) return true;
  return false;
}

export function tryParseSymbol(_lineNum: number, line: string, symbols: SymbolDef[]): boolean {
  if (handleFunctionSymbol(_lineNum, line, symbols)) return true;
  if (handleClassSymbol(_lineNum, line, symbols)) return true;
  if (handleInterfaceSymbol(_lineNum, line, symbols)) return true;
  if (handleTypeSymbol(_lineNum, line, symbols)) return true;
  if (handleVariableSymbol(_lineNum, line, symbols)) return true;
  if (handleEnumSymbol(_lineNum, line, symbols)) return true;
  return false;
}

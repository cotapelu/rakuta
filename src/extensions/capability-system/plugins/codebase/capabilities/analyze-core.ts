#!/usr/bin/env node
/**
 * codebase.analyze core types and schema.
 *
 * Extracted from analyze.ts (359 lines) to satisfy quality gate
 * (max-lines: 300, max-lines-per-function: 20).
 */

import { Type } from "typebox";

export const schema = Type.Object({
  file: Type.String({ description: "File path to analyze (relative to cwd)" })
}, { required: ["file"], additionalProperties: false });

// Regex match group indices for import declarations
export const GROUP_STAR_TOKEN = 1;
export const GROUP_STAR_ALIAS = 2;
export const GROUP_NAMED_GROUP = 3;
export const GROUP_DEFAULT_IMPORT = 4;
export const GROUP_MODULE_SPECIFIER = 5;

// Type guard for valid file extensions
export function isCodeExtension(ext: string): ext is 'ts' | 'tsx' | 'js' | 'jsx' | 'json' {
  return ['ts', 'tsx', 'js', 'jsx', 'json'].includes(ext);
}

export interface ImportInfo {
  moduleSpecifier: string;
  importClause?: string; // default, * as ns, { named }
  namedImports: string[] | undefined; // undefined when not applicable (e.g. star import)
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

export interface AnalysisResult {
  file: string;
  exists: boolean;
  language: "ts" | "tsx" | "js" | "jsx" | "json" | "unknown";
  lines: number;
  imports: ImportInfo[];
  exports: ExportInfo[];
  symbols: SymbolDef[];
  error?: string;
}

// Regex patterns for parsing
export const IMPORT_DECL_REGEX = /^\s*import\s+(?:(\*)\s*as\s+(\w+)|({[\s\S]*?})|(\w+))\s*from\s*['"]([^'"]+)['"];?/;
export const EXPORT_DECL_REGEX = /^\s*export\s+(?:(\*)\s*from\s*['"][^'"]+['"];?|({[\s\S]*?})|(\w+)(\s+as\s+(\w+))?|default\s+(\w+))/;
export const FUNCTION_DECL_REGEX = /^\s*(?:async\s+)?function\s+(\w+)\s*\(/;
export const CLASS_DECL_REGEX = /^\s*class\s+(\w+)/;
export const INTERFACE_DECL_REGEX = /^\s*interface\s+(\w+)/;
export const TYPE_DECL_REGEX = /^\s*type\s+(\w+)\s*=/;
export const VAR_DECL_REGEX = /^\s*(?:const|let)\s+(\w+)\s*[=;]/;
export const ENUM_DECL_REGEX = /^\s*enum\s+(\w+)/;

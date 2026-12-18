/**
 * Dependency tree core types, AST walker, and module parsing.
 *
 * Extracted from dependency_tree.ts (535 lines) to satisfy quality gate
 * (max-lines: 300, max-lines-per-function: 20, max-depth: 3).
 */

import { promises as fs } from "fs";
import { parseInWorker } from "./parser-worker.js";

/** Simple AST walker. */
export function walk(node: any, visitor: (n: any, parent?: any) => void, parent?: any) {
  if (!node || typeof node !== "object") return;
  visitor(node, parent);
  for (const key in node) {
    if (node[key] && typeof node[key] === "object") {
      if (Array.isArray(node[key])) {
        node[key].forEach((child: any) => walk(child, visitor, node));
      } else {
        walk(node[key], visitor, node);
      }
    }
  }
}

// Parse a file to extract imports and exports
export interface FileModuleInfo {
  file: string;
  exports: string[];   // exported symbol names (including 'default' if present)
  imports: Map<string, string[]>; // source file path -> array of imported binding names
}

function processDeclaration(node: any, exports: string[]): void {
  if (!node.declaration) return;
  if (node.declaration.type === "VariableDeclaration") {
    const decls = node.declaration.declarations || [];
    decls.forEach((d: any) => {
      if (d.id && d.id.type === "Identifier") {
        exports.push(d.id.name);
      }
    });
  } else if (node.declaration.type === "FunctionDeclaration" && node.declaration.id) {
    exports.push(node.declaration.id.name);
  } else if (node.declaration.type === "ClassDeclaration" && node.declaration.id) {
    exports.push(node.declaration.id.name);
  }
}

function processExportSpecifiers(node: any, exports: string[]): void {
  if (node.specifiers) {
    node.specifiers.forEach((spec: any) => {
      if (spec.exported) {
        // Both arms read `.name`, so a StringLiteral export name
        // (`export { x as "str-name" }`, valid ES2022) was recorded as undefined.
        // A Literal carries its text in `value`.
        const name = spec.exported.type === "Identifier" ? spec.exported.name : spec.exported.value;
        exports.push(name);
      }
    });
  }
}

function processReimport(node: any, imports: Map<string, string[]>): void {
  if (!node.source) return;
  const src = node.source.value;
  const importedSymbols: string[] = [];
  if (node.specifiers) {
    node.specifiers.forEach((spec: any) => {
      if (spec.local) {
        const name = spec.local.type === "Identifier" ? spec.local.name : spec.local.name;
        importedSymbols.push(name);
      }
    });
  } else {
    importedSymbols.push("*"); // wildcard re-export
  }
  imports.set(src, (imports.get(src) || []).concat(importedSymbols));
}

function handleExportNamedDeclaration(node: any, exports: string[], imports: Map<string, string[]>): void {
  processDeclaration(node, exports);
  processExportSpecifiers(node, exports);
  if (node.source) {
    processReimport(node, imports);
  }
}

function handleExportDefaultDeclaration(_node: any, exports: string[]): void {
  exports.push("default");
}

function handleExportAllDeclaration(node: any, imports: Map<string, string[]>): void {
  if (node.source) {
    const src = node.source.value;
    imports.set(src, (imports.get(src) || []).concat(["*"]));
  }
}

function handleImportDeclaration(node: any, imports: Map<string, string[]>): void {
  const src = node.source.value;
  const imported: string[] = [];
  if (node.specifiers) {
    node.specifiers.forEach((spec: any) => {
      if (spec.type === "ImportSpecifier" || spec.type === "ImportDefaultSpecifier" || spec.type === "ImportNamespaceSpecifier") {
        if (spec.imported) {
          const name = spec.imported.type === "Identifier" ? spec.imported.name : spec.imported.name;
          imported.push(name);
        } else if (spec.type === "ImportDefaultSpecifier") {
          imported.push("default");
        } else if (spec.type === "ImportNamespaceSpecifier") {
          imported.push("*");
        }
      }
    });
  }
  imports.set(src, (imports.get(src) || []).concat(imported));
}

/** The export/import handlers, keyed by the node type that triggers them. */
export function moduleNodeHandlers(
  exports: string[],
  imports: Map<string, string[]>,
): Record<string, (node: any) => void> {
  return {
    ExportNamedDeclaration: (node) => handleExportNamedDeclaration(node, exports, imports),
    ExportDefaultDeclaration: (node) => handleExportDefaultDeclaration(node, exports),
    ExportAllDeclaration: (node) => handleExportAllDeclaration(node, imports),
    ImportDeclaration: (node) => handleImportDeclaration(node, imports),
  };
}

export async function parseModule(filePath: string, source: string): Promise<FileModuleInfo> {
  let ast;
  try {
    // Off-thread: a syntax error or a very large file must not stall the event
    // loop (and the TUI with it) while the parser runs on it.
    ast = await parseInWorker(source);
  } catch (err: any) {
    throw new Error(`Parse error in ${filePath}: ${err.message}`);
  }

  const exports: string[] = [];
  const imports: Map<string, string[]> = new Map();
  const handlers = moduleNodeHandlers(exports, imports);

  walk(ast, (node: any) => {
    handlers[node.type]?.(node);
  });

  return { file: filePath, exports, imports };
}

/** Read and parse all files into module info. */
export async function readAndParseFiles(cwd: string, files: string[]): Promise<{ fileInfos: FileModuleInfo[]; allFiles: Set<string> }> {
  const fileInfos: FileModuleInfo[] = [];
  const allFiles = new Set<string>();

  for (const relPath of files) {
    const absPath = require("path").join(cwd, relPath);
    allFiles.add(absPath);
    try {
      const source = await fs.readFile(absPath, "utf-8");
      const info = await parseModule(absPath, source);
      fileInfos.push(info);
    } catch (err: any) {
      throw new Error(`Error processing file ${relPath}: ${err.message}`);
    }
  }
  return { fileInfos, allFiles };
}

/** The envelope for a read/parse failure, naming the file that broke. */
export function parseFailure(error: unknown, files: string[]): any {
  const message = error instanceof Error ? error.message : String(error);
  // Extract file from error message if possible, else use first file.
  const fileMatch = message.match(/processing file ([^\s:]+)/);
  const file = fileMatch ? fileMatch[1] : files[0] || "";
  return { content: [{ type: "text" as const, text: message }], isError: true, details: { file, error: message } };
}

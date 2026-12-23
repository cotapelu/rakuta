/**
 * Dependency tree core types, AST walker, and module parsing.
 *
 * Extracted from dependency_tree.ts (535 lines) to satisfy quality gate
 * (max-lines: 300, max-lines-per-function: 20, max-depth: 3).
 */

import { promises as fs } from "fs";
import path from "node:path";
import { parseInWorker } from "./parser-worker.js";

type AnyNode = {
  type?: string;
  source?: { value?: unknown };
  declarations?: AnyNode[];
  declaration?: AnyNode;
  specifiers?: AnyNode[];
  local?: AnyNode;
  imported?: AnyNode;
  exported?: AnyNode;
  id?: AnyNode;
  name?: string;
  value?: unknown;
  [key: string]: unknown;
};

/**
 * Simple AST walker.
 *
 * Keys are walked generically because the walker serves both dependency parsing
 * and call-graph extraction, whose node shapes differ; `AnyNode` is the read
 * view the visitor gets.
 */
export function walk(
  node: unknown,
  visitor: (n: AnyNode) => void,
): void {
  if (!node || typeof node !== "object") return;
  visitor(node as AnyNode);
  walkChildren(node as AnyNode, visitor);
}

function walkChildren(obj: AnyNode, visitor: (n: AnyNode) => void): void {
  for (const key of Object.keys(obj)) {
    const child = obj[key];
    if (child && typeof child === "object") {
      walkArrayOrObject(child, visitor);
    }
  }
}

function walkArrayOrObject(child: unknown, visitor: (n: AnyNode) => void): void {
  if (Array.isArray(child)) {
    for (const entry of child) walk(entry as AnyNode, visitor);
  } else {
    walk(child, visitor);
  }
}

// Parse a file to extract imports and exports
export interface FileModuleInfo {
  file: string;
  exports: string[];   // exported symbol names (including 'default' if present)
  imports: Map<string, string[]>; // source file path -> array of imported binding names
}

/** The name a specifier exports or imports, whether Identifier or Literal. */
function specifierName(node: AnyNode | undefined): string | undefined {
  if (!node) return undefined;
  if (node.type === "Identifier" && typeof node.name === "string") return node.name;
  const literal = (node as { value?: unknown }).value;
  return typeof literal === "string" ? literal : undefined;
}

function processVariableDeclaration(declaration: AnyNode, exports: string[]): void {
  for (const d of declaration.declarations ?? []) {
    const id = d.id;
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- id nullish guard intentional
    if (id && id.type === "Identifier" && typeof id.name === "string") {
      exports.push(id.name);
    }
  }
}

function processFunctionDeclaration(node: AnyNode, exports: string[]): void {
  if (typeof node.id?.name === "string") {
    exports.push(node.id.name);
  }
}

function processDeclaration(node: AnyNode, exports: string[]): void {
  const declaration = node.declaration;
  if (!declaration) return;
  if (declaration.type === "VariableDeclaration") {
    processVariableDeclaration(declaration, exports);
    return;
  }
  if (declaration.type === "FunctionDeclaration" || declaration.type === "ClassDeclaration") {
    processFunctionDeclaration(declaration, exports);
  }
}

function processExportSpecifiers(node: AnyNode, exports: string[]): void {
  for (const spec of node.specifiers ?? []) {
    const exported = (spec).exported;
    // Both arms read `.name`, so a StringLiteral export name
    // (`export { x as "str-name" }`, valid ES2022) was recorded as undefined.
    // A Literal carries its text in `value`.
    const name = specifierName(exported);
    if (name !== undefined) exports.push(name);
  }
}

function processReimport(node: AnyNode, imports: Map<string, string[]>): void {
  if (!node.source) return;
  const src = typeof node.source.value === "string" ? node.source.value : "";
  const importedSymbols: string[] = [];
  if (node.specifiers) {
    for (const spec of node.specifiers) {
      const local = (spec).local;
      const name = typeof local?.name === "string" ? local.name : undefined;
      if (name !== undefined) importedSymbols.push(name);
    }
  } else {
    importedSymbols.push("*"); // wildcard re-export
  }
  imports.set(src, (imports.get(src) ?? []).concat(importedSymbols));
}

function handleExportNamedDeclaration(node: AnyNode, exports: string[], imports: Map<string, string[]>): void {
  processDeclaration(node, exports);
  processExportSpecifiers(node, exports);
  if (node.source) {
    processReimport(node, imports);
  }
}

function handleExportDefaultDeclaration(_node: AnyNode, exports: string[]): void {
  exports.push("default");
}

function handleExportAllDeclaration(node: AnyNode, imports: Map<string, string[]>): void {
  const source = node.source;
  if (!source) return;
  const src = typeof source.value === "string" ? source.value : "";
  imports.set(src, (imports.get(src) ?? []).concat(["*"]));
}

function isImportSpecifierType(type: string): boolean {
  return type === "ImportSpecifier" || type === "ImportDefaultSpecifier" || type === "ImportNamespaceSpecifier";
}

function handleImportDeclaration(node: AnyNode, imports: Map<string, string[]>): void {
  const source = node.source;
  if (!source) return;
  const src = typeof source.value === "string" ? source.value : "";
  const imported: string[] = [];
  for (const spec of node.specifiers ?? []) {
    const s = spec;
    if (!s.type || !isImportSpecifierType(s.type)) continue;
    if (s.imported) {
      const name = specifierName(s.imported);
      if (name !== undefined) imported.push(name);
    } else {
      addImportName(s, imported);
    }
  }
  imports.set(src, (imports.get(src) ?? []).concat(imported));
}

function addImportName(spec: AnyNode, imported: string[]): void {
  if (spec.type === "ImportDefaultSpecifier") {
    imported.push("default");
  } else if (spec.type === "ImportNamespaceSpecifier") {
    imported.push("*");
  }
}

/** The export/import handlers, keyed by the node type that triggers them. */
export function moduleNodeHandlers(
  exports: string[],
  imports: Map<string, string[]>,
): Record<string, (node: AnyNode) => void> {
  return {
    ExportNamedDeclaration: (node) => handleExportNamedDeclaration(node, exports, imports),
    ExportDefaultDeclaration: (node) => handleExportDefaultDeclaration(node, exports),
    ExportAllDeclaration: (node) => handleExportAllDeclaration(node, imports),
    ImportDeclaration: (node) => handleImportDeclaration(node, imports),
  };
}

export async function parseModule(filePath: string, source: string): Promise<FileModuleInfo> {
  let ast: unknown;
  try {
    // Off-thread: a syntax error or a very large file must not stall the
    // event loop (and the TUI with it) while the parser runs on it.
    ast = await parseInWorker(source);
  } catch (err) {
    throw new Error(`Parse error in ${filePath}: ${err instanceof Error ? err.message : String(err)}`);
  }

  const exports: string[] = [];
  const imports: Map<string, string[]> = new Map();
  const handlers = moduleNodeHandlers(exports, imports);

  walk(ast, (node: AnyNode) => {
    if (!node.type) return;
    handlers[node.type]?.(node);
  });

  return { file: filePath, exports, imports };
}

/** Read and parse all files into module info. */
export async function readAndParseFiles(cwd: string, files: string[]): Promise<{ fileInfos: FileModuleInfo[]; allFiles: Set<string> }> {
  const fileInfos: FileModuleInfo[] = [];
  const allFiles = new Set<string>();

  for (const relPath of files) {
    const absPath = path.join(cwd, relPath);
    allFiles.add(absPath);
    try {
      const source = await fs.readFile(absPath, "utf-8");
      const info = await parseModule(absPath, source);
      fileInfos.push(info);
    } catch (err) {
      throw new Error(`Error processing file ${relPath}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { fileInfos, allFiles };
}

/** The envelope for a read/parse failure, naming the file that broke. */
export function parseFailure(error: unknown, files: string[]): { content: Array<{ type: string; text: string }>; isError: boolean; details: { file: string; error: string } } {
  const message = error instanceof Error ? error.message : String(error);
  // Extract file from error message if possible, else use first file.
  const fileMatch = message.match(/processing file ([^\s:]+)/);
  const firstFile = files[0] ?? "";
  const file: string = fileMatch ? fileMatch[1] ?? "" : firstFile;
  return { content: [{ type: "text", text: message }], isError: true, details: { file, error: message } };
}
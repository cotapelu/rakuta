/**
 * Call graph core types, AST walker, and function/import/call collection.
 *
 * Extracted from call_graph.ts (408 lines) to satisfy quality gate
 * (max-lines: 300, max-lines-per-function: 20, max-depth: 3).
 */

import { Type } from "typebox";

export const schema = Type.Object({
  file: Type.String({ description: "Primary entry file path (relative to cwd)" }),
  entryPoints: Type.Optional(Type.Array(Type.String(), { description: "Additional entry file paths for combined call graph" })),
  query: Type.Object({
    kind: Type.Optional(Type.Union(["call"], { description: "Node kind; currently only 'call' supported" })),
    name: Type.Optional(Type.String({ description: "Filter calls by callee name (exact or regex)" })),
    depth: Type.Optional(Type.Integer({ description: "Max traversal depth (0 = unlimited, default 1)" })),
    includeCrossFile: Type.Optional(Type.Boolean({ description: "Follow imports to include cross-file calls (default false)" })),
    limit: Type.Optional(Type.Integer({ description: "Max edges to return (default 50)" }))
  }, { additionalProperties: false }),
}, { required: ["file"], additionalProperties: false });

export interface CallGraphNode {
  kind: "function";
  name: string;
  file: string;
  line: number;
}

export interface CallGraphEdge {
  from: CallGraphNode;
  to: CallGraphNode;
}

export interface ParsedFile {
  fileAbs: string;     // absolute path
  fileRel: string;     // relative to cwd
  funcs: Map<string, CallGraphNode>; // key = fileRel:name
  imports: Map<string, { source: string; original: string }>; // local name -> { source, original }
  calls: Array<{ callerKey: string; calleeLocal: string }>;
}

/** Simple AST walker that sets `_parent` on each node. */
export function walk(node: any, visitor: (n: any, parent?: any) => void, parent?: any) {
  if (!node || typeof node !== "object") return;
  node._parent = parent;
  visitor(node, parent);
  for (const key in node) {
    if (key === "_parent") continue;
    const child = node[key];
    if (child && typeof child === "object") {
      if (Array.isArray(child)) {
        child.forEach((c: any) => walk(c, visitor, node));
      } else {
        walk(child, visitor, node);
      }
    }
  }
}

/** Name matches filter pattern (exact or regex). */
export function nameMatches(name: string, pattern?: string): boolean {
  if (!pattern) return true;
  try {
    const regex = new RegExp(pattern);
    return regex.test(name);
  } catch {
    return name === pattern;
  }
}

/** Every path an import specifier may resolve to, extension-first. */
export function importCandidates(base: string): string[] {
  return [
    base,
    base + ".ts",
    base + ".tsx",
    base + ".js",
    base + ".jsx",
    require("path").resolve(base, "index.ts"),
    require("path").resolve(base, "index.js")
  ];
}

/** The named-function node kinds, whichever spelling arrived. */
export function functionLike(node: any): boolean {
  return node.type === "FunctionDeclaration" ||
    node.type === "FunctionExpression" ||
    node.type === "ArrowFunctionExpression" ||
    node.type === "MethodDefinition";
}

/** A function-like node's own name, or undefined when it has none. */
export function functionName(node: any): string | undefined {
  if (node.type === "MethodDefinition") return node.key?.name || node.key?.value;
  return node.id?.name;
}

/** Every named function in one file, keyed by `fileRel:name`. */
export function collectFuncs(ast: any, fileRel: string): Map<string, CallGraphNode> {
  const funcs = new Map<string, CallGraphNode>();
  walk(ast, (node: any) => {
    if (!functionLike(node)) return;
    const name = functionName(node);
    if (!name) return;
    funcs.set(`${fileRel}:${name}`, {
      kind: "function",
      name,
      file: fileRel,
      line: node.loc?.start?.line ?? 0,
    });
  });
  return funcs;
}

/** Every import in one file: local name -> { source, original }. */
export function collectImports(ast: any): Map<string, { source: string; original: string }> {
  const imports = new Map<string, { source: string; original: string }>();
  walk(ast, (node: any) => {
    if (node.type !== "ImportDeclaration") return;
    for (const sp of node.specifiers) {
      imports.set(sp.local.name, {
        source: node.source.value,
        original: sp.imported?.name || sp.local.name,
      });
    }
  });
  return imports;
}

/** Every call in one file, with the function that made it. */
export function collectCalls(ast: any, fileRel: string): Array<{ callerKey: string; calleeLocal: string }> {
  const calls: Array<{ callerKey: string; calleeLocal: string }> = [];
  const funcStack: string[] = [];
  walk(ast, (node: any) => {
    if (functionLike(node)) {
      const name = functionName(node);
      if (name) funcStack.push(`${fileRel}:${name}`);
    }
    if (node.type === "CallExpression" && funcStack.length > 0) {
      const callee = node.callee;
      if (callee.type === "Identifier") {
        calls.push({ callerKey: funcStack[funcStack.length - 1], calleeLocal: callee.name });
      }
    }
  }, undefined);
  return calls;
}

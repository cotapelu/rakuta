/**
 * Call graph core types, AST walker, and function/import/call collection.
 *
 * Extracted from call_graph.ts (408 lines) to satisfy quality gate
 * (max-lines: 300, max-lines-per-function: 20, max-depth: 3).
 */

import type { AstNode } from "./analyze-ast-handlers.ts";
export type { AstNode };
import path from "node:path";

type AnyNode = {
  type?: string;
  callee?: AnyNode;
  [key: string]: unknown;
};
export type { AnyNode };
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
export function walk(node: unknown, visitor: (n: AstNode, parent?: AstNode) => void, parent?: AstNode): void {
  if (!node || typeof node !== "object") return;
  const current = node as AstNode;
  (current as Record<string, unknown>)["_parent"] = parent;
  visitor(current, parent);
  for (const key in node) {
    if (key === "_parent") continue;
    const child = (node as Record<string, unknown>)[key];
    if (child && typeof child === "object") {
      walkAstOrArray(child, visitor, current);
    }
  }
}

function walkAstOrArray(child: unknown, visitor: (n: AstNode, parent?: AstNode) => void, current: AstNode): void {
  if (Array.isArray(child)) {
    for (const entry of child) walk(entry, visitor, current);
  } else {
    walk(child, visitor, current);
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
    path.resolve(base, "index.ts"),
    path.resolve(base, "index.js")
  ];
}

/** The named-function node kinds, whichever spelling arrived. */
export function functionLike(node: AstNode): boolean {
  return node.type === "FunctionDeclaration" ||
    node.type === "FunctionExpression" ||
    node.type === "ArrowFunctionExpression" ||
    node.type === "MethodDefinition";
}

/** A function-like node's own name, or undefined when it has none. */
export function functionName(node: AstNode): string | undefined {
  if (node.type === "MethodDefinition") {
    const key = node.key as { name?: unknown; value?: unknown } | undefined;
    const named = key?.name ?? key?.value;
    return typeof named === "string" ? named : undefined;
  }
  const idName = node.id?.name;
  return typeof idName === "string" ? idName : undefined;
}

/** Every named function in one file, keyed by `fileRel:name`. */
export function collectFuncs(ast: AstNode, fileRel: string): Map<string, CallGraphNode> {
  const funcs = new Map<string, CallGraphNode>();
  walk(ast, (node: AstNode) => {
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
export function collectImports(ast: AstNode): Map<string, { source: string; original: string }> {
  const imports = new Map<string, { source: string; original: string }>();
  walk(ast, (node: AstNode) => {
    if (node.type !== "ImportDeclaration") return;
    const source = typeof node.source?.value === "string" ? node.source.value : "";
    for (const entry of node.specifiers ?? []) {
      const sp = entry as AstNode;
      const local = sp.local?.name;
      if (typeof local !== "string") continue;
      const imported = sp.imported?.name;
      imports.set(local, {
        source,
        original: typeof imported === "string" ? imported : local,
      });
    }
  });
  return imports;
}

/** Every call in one file, with the function that made it. */
export function collectCalls(ast: AstNode, fileRel: string): Array<{ callerKey: string; calleeLocal: string }> {
  const calls: Array<{ callerKey: string; calleeLocal: string }> = [];
  const funcStack: string[] = [];
  walk(ast, (node: AstNode) => {
    if (functionLike(node)) {
      const name = functionName(node);
      if (name) funcStack.push(`${fileRel}:${name}`);
    }
    if (node.type === "CallExpression" && funcStack.length > 0) {
      const callee = node.callee as AnyNode | undefined;
      if (callee?.type === "Identifier") {
        const calleeName = (callee)["name"];
        if (calleeName) {
          const callerKey = funcStack[funcStack.length - 1];
          if (callerKey) {
            calls.push({ callerKey, calleeLocal: String(typeof calleeName === "string" ? calleeName : JSON.stringify(calleeName)) });
          }
        }
      }
    }
  });
  return calls;
}

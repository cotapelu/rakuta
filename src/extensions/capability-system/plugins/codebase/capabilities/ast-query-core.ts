/**
 * codebase.ast_query core types, schema, and AST walking utility.
 *
 * Extracted from ast_query.ts to satisfy quality gate (max-lines: 300).
 */

import { Type } from "typebox";

export const DEFAULT_MAX_RESULTS = 50;

export const schema = Type.Object({
  file: Type.String({ description: "File path to query (relative to cwd)" }),
  query: Type.Object({
    kind: Type.Union(["function", "class", "call", "symbol", "import", "export"], { description: "Node kind to find" }),
    name: Type.Optional(Type.String({ description: "Name filter (exact or regex pattern)" })),
    parent: Type.Optional(Type.String({ description: "Parent container name (e.g., class name)" })),
    limit: Type.Optional(Type.Number({ description: "Max results (default 50)" }))
  }, { required: ["file", "query"], additionalProperties: false }),
});

export interface Match {
  kind: string;
  name?: string;
  line: number;
  column?: number;
  parent?: string;
}

// --- AST walking utility with parent pointer ---
export function walk(node: any, visitor: (n: any, parent?: any) => void, parent?: any) {
  if (!node || typeof node !== 'object') return;
  node._parent = parent;
  visitor(node, parent);
  for (const key in node) {
    if (key === '_parent') continue;
    const child = node[key];
    if (child && typeof child === 'object') {
      if (Array.isArray(child)) {
        child.forEach((c: any) => walk(c, visitor, node));
      } else {
        walk(child, visitor, node);
      }
    }
  }
}

// --- name pattern matching ---
export function nameMatches(name: string, pattern?: string): boolean {
  if (!pattern) return true;
  try {
    const regex = new RegExp(pattern);
    return regex.test(name);
  } catch {
    return name === pattern;
  }
}

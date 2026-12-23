/**
 * codebase.ast_query match helpers.
 *
 * Extracted from ast_query.ts to satisfy quality gate (max-lines-per-function: 20).
 */

import { walk, nameMatches, type Match } from "./ast-query-core.ts";
import type { AstNode } from "./analyze-ast-handlers.ts";

const DEFAULT_MAX_RESULTS = 100;

/**
 * What matched, as the query layer reports it: a display kind plus the name it
 * binds. Shared by every matcher below so a new kind is one more union arm.
 */
interface MatchInfo {
  name?: string
  kind: string
}

/** A name read off a node, for the matchers that key on one. */
function nodeName(node: AstNode | null | undefined): string | undefined {
  const value = node?.name
  return typeof value === "string" ? value : undefined
}

export function matchFunction(node: AstNode): MatchInfo | null {
  if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression") {
    return { name: nodeName(node.id) ?? "<anonymous>", kind: "function" };
  }
  if (node.type === "ArrowFunctionExpression") {
    return { name: "<arrow>", kind: "arrow" };
  }
  return null;
}

export function matchClass(node: AstNode): MatchInfo | null {
  if (node.type === "ClassDeclaration" || node.type === "ClassExpression") {
    return { name: nodeName(node.id) ?? "<anonymous>", kind: "class" };
  }
  return null;
}

export function matchMethod(node: AstNode): MatchInfo | null {
  if (node.type === "MethodDefinition") {
    const key = node.key as { name?: unknown; value?: unknown } | undefined;
    const named = typeof key?.name === "string" ? key.name : key?.value;
    const matchInfo: MatchInfo = { kind: "method" };
    if (typeof named === "string") matchInfo.name = named;
    return matchInfo;
  }
  return null;
}

export function matchCall(node: AstNode): MatchInfo | null {
  if (node.type !== "CallExpression") return null;
  const callee = node.callee as AstNode | undefined;
  let name: string | undefined;
  if (callee?.type === "Identifier") {
    name = nodeName(callee);
  } else if (callee?.type === "MemberExpression") {
    name = nodeName(callee.property);
  }
  if (name) return { name, kind: "call" };
  return null;
}

export function matchVariable(node: AstNode): MatchInfo | null {
  if (node.type === "VariableDeclarator" && node.id?.type === "Identifier") {
    const matchInfo: MatchInfo = { kind: "variable" };
    const name = nodeName(node.id);
    if (name !== undefined) matchInfo.name = name;
    return matchInfo;
  }
  return null;
}

export function matchTypeAlias(node: AstNode): MatchInfo | null {
  if (node.type === "TSTypeAliasDeclaration" && node.id) {
    const matchInfo: MatchInfo = { kind: "type" };
    const name = nodeName(node.id);
    if (name !== undefined) matchInfo.name = name;
    return matchInfo;
  }
  return null;
}

export function matchInterface(node: AstNode): MatchInfo | null {
  if (node.type === "TSInterfaceDeclaration" && node.id) {
    const matchInfo: MatchInfo = { kind: "interface" };
    const name = nodeName(node.id);
    if (name !== undefined) matchInfo.name = name;
    return matchInfo;
  }
  return null;
}

export function matchEnum(node: AstNode): MatchInfo | null {
  if (node.type === "TSEnumDeclaration" && node.id) {
    const matchInfo: MatchInfo = { kind: "enum" };
    const name = nodeName(node.id);
    if (name !== undefined) matchInfo.name = name;
    return matchInfo;
  }
  return null;
}

export function getMatchInfo(node: AstNode): MatchInfo | null {
  return (
    matchFunction(node) ??
    matchClass(node) ??
    matchMethod(node) ??
    matchCall(node) ??
    matchVariable(node) ??
    matchTypeAlias(node) ??
    matchInterface(node) ??
    matchEnum(node) ??
    null
  );
}

/** The name of the enclosing declaration, walking up the ancestor chain. */
function containerName(parent: AstNode | undefined): string | undefined {
  let node: AstNode | undefined = parent;
  while (node) {
    const value = node.id?.name;
    if (typeof value === "string") return value;
    node = (node as { _parent?: AstNode })._parent;
  }
  return undefined;
}

export function getParentContainer(_node: AstNode, directParent: AstNode | undefined): string | undefined {
  return containerName(directParent);
}

function parentMatches(parent: AstNode | undefined, parentName: string): boolean {
  return containerName(parent) === parentName;
}

/** Map query kind to the match-info kinds it should match. */
function queryKindToMatchKinds(queryKind: string): string[] {
  const kindMap: Record<string, string[]> = {
    function: ["function", "method"],
    class: ["class"],
    call: ["call"],
    symbol: ["function", "class", "variable", "type", "interface", "enum"],
    import: ["import"],
    export: ["export"],
  };
  return kindMap[queryKind] ?? [];
}

export function recordMatch(
  node: AstNode,
  query: { kind: string; name?: string; parent?: string },
  directParent: AstNode | undefined,
  matches: Match[],
): void {
  if (isMethodBodyExpression(node, directParent)) return;

  // Handle ImportDeclaration: name = module source
  if (node.type === "ImportDeclaration") {
    if (query.kind !== "import") return;
    const source = node.source;
    if (!source) return;
    const src = typeof source.value === "string" ? source.value : "";
    if (query.name && !nameMatches(src, query.name)) return;
    matches.push(toMatch(node, "import", src, undefined));
    return;
  }

  // Handle ExportAllDeclaration: export * from './m'  -> name is "*"
  if (node.type === "ExportAllDeclaration") {
    if (query.kind !== "export") return;
    if (query.name && !nameMatches("*", query.name)) return;
    matches.push(toMatch(node, "export", "*", undefined));
    return;
  }

  // Handle ExportNamedDeclaration: re-export or local named exports
  if (node.type === "ExportNamedDeclaration") {
    if (query.kind !== "export") return;
    const source = node.source;
    if (source) {
      // Re-export: export { x } from './m'
      const src = typeof source.value === "string" ? source.value : "*";
      if (query.name && !nameMatches(src, query.name)) return;
      matches.push(toMatch(node, "export", src, undefined));
      return;
    }
    // Export a declaration: export function fn() {}, export class Cls {}, export const x = 1
    const decl = node.declaration as AstNode | undefined;
    if (decl) {
      let name: string | undefined;
      if (decl.type === "VariableDeclaration") {
        const decs = (decl as Record<string, unknown>)["declarations"] as AstNode[] | undefined;
        const firstId = decs?.[0]?.id as AstNode | undefined;
        name = typeof firstId?.name === "string" ? firstId.name : undefined;
      } else {
        name = typeof decl.id?.name === "string" ? decl.id.name : undefined;
      }
      if (name !== undefined && query.name && !nameMatches(name, query.name)) return;
      if (name !== undefined) matches.push(toMatch(node, "export", name, undefined));
      return;
    }
    // Local named exports: export { local as aliased }
    for (const spec of (node.specifiers ?? []) as AstNode[]) {
      let name: string | undefined;
      if (spec.type === "ExportSpecifier") {
        name = typeof spec.exported?.name === "string" ? spec.exported.name : typeof spec.local?.name === "string" ? spec.local.name : undefined;
      }
      if (name !== undefined && query.name && !nameMatches(name, query.name)) continue;
      matches.push(toMatch(node, "export", name, undefined));
    }
    return;
  }

  // Handle ExportDefaultDeclaration: single export match
  if (node.type === "ExportDefaultDeclaration") {
    if (query.kind !== "export") return;
    const decl = node.declaration as AstNode | undefined;
    const name = typeof decl?.id?.name === "string" ? decl.id.name : "default";
    if (query.name && !nameMatches(name, query.name)) return;
    matches.push(toMatch(node, "export", name, undefined));
    return;
  }

  const matchInfo = getMatchInfo(node);
  if (!matchInfo) return;

  // Kind filter: only record nodes whose kind matches the query kind
  if (!queryKindToMatchKinds(query.kind).includes(matchInfo.kind)) return;

  const container = getParentContainer(node, directParent);

  if (query.parent && !parentMatches(directParent, query.parent)) return;

  if (matchInfo.name && query.name && !nameMatches(matchInfo.name, query.name)) return;

  matches.push(toMatch(node, matchInfo.kind, matchInfo.name, container));
}

function isMethodBodyExpression(node: AstNode, directParent: AstNode | undefined): boolean {
  return node.type === "FunctionExpression" && directParent?.type === "MethodDefinition";
}

export function toMatch(node: AstNode, nodeKind: string, nodeName: string | undefined, container: string | undefined): Match {
  const start = node.loc?.start;
  const match: Match = { kind: nodeKind, line: start?.line ?? 0 };
  if (nodeName !== undefined) match.name = nodeName;
  if (start?.column !== undefined) match.column = start.column;
  if (container !== undefined) match.parent = container;
  return match;
}

export function createCollectMatchesVisitor(
  matches: Match[],
  kind: string,
  name: string | undefined,
  parentName: string | undefined,
  maxResults: number,
  abortRef: { value: boolean },
): (node: AstNode, directParent?: AstNode) => void {
  return (node: AstNode, directParent?: AstNode) => {
    if (abortRef.value) return;

    const record: { kind: string; name?: string; parent?: string } = { kind };
    if (name !== undefined) record.name = name;
    if (parentName !== undefined) record.parent = parentName;
    recordMatch(node, record, directParent, matches);

    if (matches.length >= maxResults) abortRef.value = true;
  };
}

/** A parsed ast_query: which kind/name/parent to match, and how many to return. */
export interface AstQuery {
  kind: string
  name?: string
  parent?: string
  limit?: number
}

export function collectMatches(ast: unknown, query: AstQuery): Match[] {
  const { kind, name, parent: parentName, limit } = query;
  const maxResults = limit ?? DEFAULT_MAX_RESULTS;
  const matches: Match[] = [];
  const abortRef = { value: false };

  const visitor = createCollectMatchesVisitor(matches, kind, name, parentName, maxResults, abortRef);
  walk(ast as AstNode | null, visitor);
  return matches;
}

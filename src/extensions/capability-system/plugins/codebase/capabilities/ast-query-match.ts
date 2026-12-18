/**
 * codebase.ast_query match helpers.
 *
 * Extracted from ast_query.ts to satisfy quality gate (max-lines-per-function: 20).
 */

import { walk, nameMatches, type Match } from "./ast-query-core.ts";

const DEFAULT_MAX_RESULTS = 100;

export function matchFunction(node: any): { name?: string; kind: string } | null {
  if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression') {
    return { name: node.id?.name || '<anonymous>', kind: 'function' };
  }
  if (node.type === 'ArrowFunctionExpression') {
    return { name: '<arrow>', kind: 'function' };
  }
  return null;
}

export function matchClass(node: any): { name?: string; kind: string } | null {
  if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
    return { name: node.id?.name || '<anonymous>', kind: 'class' };
  }
  return null;
}

export function matchMethod(node: any): { name?: string; kind: string } | null {
  if (node.type === 'MethodDefinition') {
    return { name: node.key?.name || node.key?.value, kind: 'function' };
  }
  return null;
}

export function matchCall(node: any): { name?: string; kind: string } | null {
  if (node.type !== 'CallExpression') return null;
  const callee = node.callee;
  let name: string | undefined;
  if (callee.type === 'Identifier') {
    name = callee.name;
  } else if (callee.type === 'MemberExpression') {
    name = callee.property?.name;
  }
  if (name) return { name, kind: 'call' };
  return null;
}

export function matchVariable(node: any): { name?: string; kind: string } | null {
  if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier') {
    return { name: node.id.name, kind: 'variable' };
  }
  return null;
}

export function matchTypeAlias(node: any): { name?: string; kind: string } | null {
  if (node.type === 'TSTypeAliasDeclaration' && node.id) {
    return { name: node.id.name, kind: 'type' };
  }
  return null;
}

export function matchInterface(node: any): { name?: string; kind: string } | null {
  if (node.type === 'TSInterfaceDeclaration' && node.id) {
    return { name: node.id.name, kind: 'interface' };
  }
  return null;
}

export function matchEnum(node: any): { name?: string; kind: string } | null {
  if (node.type === 'TSEnumDeclaration' && node.id) {
    return { name: node.id.name, kind: 'enum' };
  }
  return null;
}

export function getMatchInfo(node: any): { name?: string; kind: string } | null {
  return (
    matchFunction(node) ||
    matchClass(node) ||
    matchMethod(node) ||
    matchCall(node) ||
    matchVariable(node) ||
    matchTypeAlias(node) ||
    matchInterface(node) ||
    matchEnum(node) ||
    null
  );
}

export function getParentContainer(node: any, directParent: any): any {
  return directParent?.id?.name;
}

function parentMatches(container: any, parentName: string): boolean {
  return Boolean(container && container?.id?.name === parentName);
}

export function recordMatch(
  node: any,
  query: { kind: string; name?: string; parent?: string },
  directParent: any,
  matches: any[],
): void {
  if (isMethodBodyExpression(node, directParent)) return;

  const matchInfo = getMatchInfo(node);
  if (!matchInfo) return;

  const container = getParentContainer(node, directParent);

  if (query.parent && !parentMatches(container, query.parent)) return;

  if (matchInfo.name && query.name && !nameMatches(matchInfo.name, query.name)) return;

  matches.push(toMatch(node, matchInfo.kind, matchInfo.name, container));
}

function isMethodBodyExpression(node: any, directParent: any): boolean {
  return node.type === 'FunctionExpression' && directParent?.type === 'MethodDefinition';
}

export function toMatch(node: any, nodeKind: string, nodeName: string | undefined, container: any): Match {
  return {
    kind: nodeKind,
    name: nodeName,
    line: node.loc?.start?.line ?? 0,
    column: node.loc?.start?.column,
    parent: container?.id?.name,
  };
}

export function createCollectMatchesVisitor(
  matches: Match[],
  kind: string,
  name: string | undefined,
  parentName: string | undefined,
  maxResults: number,
  abortRef: { value: boolean },
): (node: any, directParent?: any) => void {
  return (node: any, directParent?: any) => {
    if (abortRef.value) return;

    recordMatch(node, { kind, name, parent: parentName }, directParent, matches);

    if (matches.length >= maxResults) abortRef.value = true;
  };
}

export function collectMatches(ast: any, query: any): Match[] {
  const { kind, name, parent: parentName, limit } = query;
  const maxResults = limit || DEFAULT_MAX_RESULTS;
  const matches: Match[] = [];
  const abortRef = { value: false };

  const visitor = createCollectMatchesVisitor(matches, kind, name, parentName, maxResults, abortRef);
  walk(ast, visitor);
  return matches;
}

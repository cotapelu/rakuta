#!/usr/bin/env node
/**
 * Quality Gate AST analysis helpers.
 *
 * Extracted from quality_gate.ts to satisfy quality gate (max-lines: 300).
 */

import type { FunctionStat } from "./gate-types.js";

interface AnyNode {
  type?: string;
  body?: AnyNode;
  loc?: { start?: { line: number }; end?: { line: number } };
  id?: { name?: string };
  parent?: AnyNode;
  async?: boolean;
  operator?: string;
  cases?: AnyNode[];
  test?: AnyNode;
  left?: AnyNode;
  right?: AnyNode;
  callee?: AnyNode;
  arguments?: AnyNode[];
  source?: { value?: string };
  member?: { property?: AnyNode };
  object?: AnyNode;
  params?: AnyNode[];
  name?: string;
  specifier?: AnyNode;
  [key: string]: unknown;
}

/** Generic AST walker. */
export function walk(node: unknown, visitor: (n: unknown, parent?: unknown) => void, _parent?: unknown): void {
  if (!node || typeof node !== "object") return;
  visitor(node, _parent);
  walkChildren(node as AnyNode, visitor, node);
}

function walkChildren(node: AnyNode, visitor: (n: unknown, parent?: unknown) => void, _parent: unknown): void {
  for (const key in node) {
    const value = (node as AnyNode)[key];
    if (value && typeof value === "object") {
      walkChildValue(value, visitor, node);
    }
  }
}

function walkChildValue(value: unknown, visitor: (n: unknown, parent?: unknown) => void, parent: unknown): void {
  if (Array.isArray(value)) {
    for (const child of value) walk(child, visitor, parent);
  } else {
    walk(value, visitor, parent);
  }
}

/** Cyclomatic complexity decision point counters. */
const DECISION_HANDLERS: Record<string, (n: AnyNode) => number> = {
  IfStatement: () => 1,
  ConditionalExpression: () => 1,
  SwitchStatement: (n: AnyNode) => Math.max(0, ((n as AnyNode).cases ?? []).length - 1),
  ForStatement: () => 1,
  WhileStatement: () => 1,
  DoWhileStatement: () => 1,
  LogicalExpression: (n: AnyNode) => {
    const op = (n as AnyNode).operator as string;
    return op === "&&" || op === "||" ? 1 : 0;
  },
  CatchClause: () => 1,
};

/** Count cyclomatic decision points in an AST node. */
export function countDecisions(node: unknown): number {
  let count = 0;
  walk(node, (n: unknown) => {
    const handler = DECISION_HANDLERS[(n as AnyNode).type as string];
    if (handler) count += handler(n as AnyNode);
  });
  return count;
}

/** Collect function statistics from an AST. */
export function collectFunctionStats(ast: unknown): FunctionStat[] {
  const funcs: FunctionStat[] = [];
  walk(ast, (node: unknown) => {
    const type = (node as AnyNode).type;
    if (!isFunctionNode(type)) return;
    const name = deriveFunctionName(node as AnyNode);
    const loc = getFunctionLoc(node as AnyNode);
    const body = (node as AnyNode).body as AnyNode | undefined;
    const complexity = 1 + countDecisions(body);
    funcs.push({ name, startLine: loc.start, endLine: loc.end, complexity });
  });
  return funcs;
}

function isFunctionNode(type: unknown): boolean {
  return (
    type === "FunctionDeclaration" ||
    type === "FunctionExpression" ||
    type === "ArrowFunctionExpression"
  );
}

function deriveFunctionName(node: AnyNode): string {
  let name = "<anonymous>";
  const id = node.id as { name?: string } | undefined;
  if (id?.name) return id.name;
  const parent = node.parent as AnyNode | undefined;
  if (!parent) return name;
  if (
    parent.type === "AssignmentExpression" &&
    (parent.left as AnyNode)?.type === "Identifier"
  ) {
    return (parent.left as AnyNode).name as string;
  }
  if (
    parent.type === "VariableDeclarator" &&
    (parent.id as AnyNode)?.type === "Identifier"
  ) {
    return (parent.id as AnyNode).name as string;
  }
  return name;
}

function getFunctionLoc(node: AnyNode): { start: number; end: number } {
  const loc = node.loc as
    | { start: { line: number }; end: { line: number } }
    | undefined;
  return { start: loc?.start.line ?? 0, end: loc?.end.line ?? 0 };
}

/** Collect import specifiers from an AST. */
export function collectImports(ast: unknown): string[] {
  const imports: string[] = [];
  walk(ast, (node: unknown) => {
    if ((node as AnyNode).type === "ImportDeclaration") {
      const source = (node as AnyNode).source as { value?: string } | undefined;
      if (source?.value) imports.push(source.value);
    }
  });
  return imports;
}

/** True when a function node contains a catch clause in its body. */
export function bodyHasCatch(node: unknown): boolean {
  if (!node || (node as AnyNode).type !== "FunctionDeclaration") return false;
  if (!((node as AnyNode).async as boolean)) return false;
  const body = (node as AnyNode).body as { type?: string } | undefined;
  if (!body || body.type !== "BlockStatement") return false;
  let found = false;
  walk(body, (n: unknown) => {
    if ((n as AnyNode).type === "CatchClause") found = true;
  });
  return found;
}

/** Error handling scoring: check if an async function has try/catch or error boundaries. */
export function hasErrorHandling(ast: unknown): boolean {
  let hasTryCatch = false;
  let hasCatchInAsync = false;
  walk(ast, (node: unknown) => {
    if ((node as AnyNode).type === "TryStatement") hasTryCatch = true;
    if (bodyHasCatch(node)) hasCatchInAsync = true;
    if (
      (node as AnyNode).type === "CallExpression" &&
      ((node as AnyNode).callee as { name?: string })?.name === "catch"
    ) {
      hasCatchInAsync = true;
    }
  });
  return hasTryCatch || hasCatchInAsync;
}

/** Exported function nodes in one tree, optionally only the async ones. */
export function exportedFunctions(ast: unknown, asyncOnly: boolean): unknown[] {
  const found: unknown[] = [];
  walk(ast, (node: unknown) => {
    const type = (node as AnyNode).type;
    if (!isFunctionNode(type)) return;
    const parent = (node as AnyNode).parent as AnyNode | undefined;
    if (!isExported(parent)) return;
    if (asyncOnly && !isAsyncFunction(node as AnyNode, parent)) return;
    found.push(node);
  });
  return found;
}

function isExported(parent: AnyNode | undefined): boolean {
  if (!parent) return false;
  return (
    parent.type === "ExportNamedDeclaration" ||
    parent.type === "ExportDefaultDeclaration"
  );
}

function isAsyncFunction(node: AnyNode, parent: AnyNode | undefined): boolean {
  return (
    (node as AnyNode).async === true ||
    ((parent?.parent as { async?: boolean } | undefined)?.async === true)
  );
}

/** Matches an if-test that compares a named parameter against something. */
export function isParamComparison(node: unknown, params: unknown[]): boolean {
  const test = (node as AnyNode).test;
  if (!test || (test as AnyNode).type !== "BinaryExpression") return false;
  const left = (test as AnyNode).left as { name?: string; type?: string } | undefined;
  if (!left || (left.name === undefined && left.type !== "Identifier")) return false;
  const paramName = left.name;
  return (
    Boolean(paramName) &&
    params.some((p: unknown) => ((p as AnyNode).name as string) === paramName)
  );
}

/** Matches a call on a known validation schema library. */
export function isSchemaValidationCall(node: unknown): boolean {
  const callee = (node as AnyNode).callee;
  if (!callee) return false;
  const calleeNode = callee as AnyNode;
  const name =
    calleeNode.name ||
    ((calleeNode["member"] as AnyNode)?.["property"] as AnyNode)?.name;
  if (!name) return false;
  const VALIDATION_CALL_NAMES = ["parse", "validate", "check", "sanitize", "isValid"];
  if (!VALIDATION_CALL_NAMES.includes(name as string)) return false;
  return Boolean(
    calleeNode.object &&
      ["zod", "yup", "Joi"].includes((calleeNode.object as { name?: string }).name ?? ""),
  );
}

/** Recurse into a single AST child value (object or array of children). */
export function checkValidationChild(child: unknown, params: unknown[], onFound: () => void): void {
  if (!child || typeof child !== "object") return;
  if (Array.isArray(child)) {
    for (const item of child) checkValidation(item, params, onFound);
  } else {
    checkValidation(child, params, onFound);
  }
}

/** Recursively flag any validation evidence found in a subtree. */
export function checkValidation(node: unknown, params: unknown[], onFound: () => void): void {
  if (!node || typeof node !== "object") return;
  if ((node as AnyNode).type === "IfStatement" && isParamComparison(node, params)) onFound();
  if ((node as AnyNode).type === "CallExpression" && isSchemaValidationCall(node)) onFound();
  for (const key in node as AnyNode) checkValidationChild((node as AnyNode)[key], params, onFound);
}

/** Input validation scoring: check that external inputs are validated. */
export function hasInputValidation(node: unknown): boolean {
  if (
    (node as AnyNode).type !== "FunctionDeclaration" &&
    (node as AnyNode).type !== "FunctionExpression" &&
    (node as AnyNode).type !== "ArrowFunctionExpression"
  )
    return false;

  const params = ((node as AnyNode).params as unknown[]) ?? [];
  if (params.length === 0) return true; // no inputs to validate

  let hasValidation = false;
  checkValidation((node as AnyNode).body, params, () => {
    hasValidation = true;
  });
  return hasValidation;
}

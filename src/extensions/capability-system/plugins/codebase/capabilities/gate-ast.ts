#!/usr/bin/env node
/**
 * Quality Gate AST analysis helpers.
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

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isAnyNode(value: unknown): value is AnyNode {
  return isObject(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

function isNumber(value: unknown): value is number {
  return typeof value === "number";
}

export function walk(node: unknown, visitor: (n: unknown, parent?: unknown) => void, _parent?: unknown): void {
  if (!isAnyNode(node)) return;
  visitor(node, _parent);
  walkChildren(node, visitor, node);
}

function walkChildren(node: AnyNode, visitor: (n: unknown, parent?: unknown) => void, _parent: unknown): void {
  for (const key in node) {
    const value = node[key];
    if (typeof value === "object" && value !== null) {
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

const DECISION_HANDLERS: Record<string, (n: AnyNode) => number> = {
  IfStatement: () => 1,
  ConditionalExpression: () => 1,
  SwitchStatement: (n: AnyNode) => Math.max(0, ((n.cases ?? []).length - 1)),
  ForStatement: () => 1,
  WhileStatement: () => 1,
  DoWhileStatement: () => 1,
  LogicalExpression: (n: AnyNode) => {
    const op = n.operator;
    if (!isString(op)) return 0;
    return op === "&&" || op === "||" ? 1 : 0;
  },
  CatchClause: () => 1,
};

export function countDecisions(node: unknown): number {
  let count = 0;
  walk(node, (n: unknown) => {
    if (!isAnyNode(n)) return;
    const typeStr = n.type;
    if (!isString(typeStr)) return;
    const handler = DECISION_HANDLERS[typeStr];
    if (handler !== undefined) count += handler(n);
  });
  return count;
}

export function collectFunctionStats(ast: unknown): FunctionStat[] {
  const funcs: FunctionStat[] = [];
  walk(ast, (node: unknown) => {
    if (!isAnyNode(node)) return;
    const type = node.type;
    if (!isFunctionNode(type)) return;
    const name = deriveFunctionName(node);
    const loc = getFunctionLoc(node);
    const body = node.body;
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

export function deriveFunctionName(node: AnyNode): string {
  let name = "<anonymous>";
  const id = node.id;
  if (id !== undefined && isObject(id) && isString(id.name)) return id.name;
  const parent = node.parent;
  if (parent === undefined || !isAnyNode(parent)) return name;
  name = nameFromAssignment(parent, name);
  if (name !== "<anonymous>") return name;
  name = nameFromVariableDeclarator(parent, name);
  return name;
}

function nameFromAssignment(parent: AnyNode, name: string): string {
  if (parent.type !== "AssignmentExpression") return name;
  const left = parent.left;
  if (left === undefined || !isAnyNode(left) || left.type !== "Identifier") return name;
  return isString(left.name) ? left.name : name;
}

function nameFromVariableDeclarator(parent: AnyNode, name: string): string {
  if (parent.type !== "VariableDeclarator") return name;
  const id = parent.id;
  if (id === undefined || !isAnyNode(id) || id.type !== "Identifier") return name;
  return isString(id.name) ? id.name : name;
}

export function getFunctionLoc(node: AnyNode): { start: number; end: number } {
  const loc = node.loc;
  if (!isObject(loc)) return { start: 0, end: 0 };
  const startLine = loc.start !== undefined && isNumber(loc.start.line) ? loc.start.line : 0;
  const endLine = loc.end !== undefined && isNumber(loc.end.line) ? loc.end.line : 0;
  return { start: startLine, end: endLine };
}

export function collectImports(ast: unknown): string[] {
  const imports: string[] = [];
  walk(ast, (node: unknown) => {
    if (!isAnyNode(node)) return;
    if (node.type === "ImportDeclaration") {
      const source = node.source;
      if (source !== undefined && isObject(source) && isString(source.value)) imports.push(source.value);
    }
  });
  return imports;
}

export function bodyHasCatch(node: unknown): boolean {
  if (!isAnyNode(node) || node.type !== "FunctionDeclaration") return false;
  if (!isBoolean(node.async)) return false;
  const body = node.body;
  if (body === undefined || !isAnyNode(body) || body.type !== "BlockStatement") return false;
  let found = false;
  walk(body, (n: unknown) => {
    if (isAnyNode(n) && n.type === "CatchClause") found = true;
  });
  return found;
}

export function hasErrorHandling(ast: unknown): boolean {
  let hasError = false;
  walk(ast, (node: unknown) => {
    if (!isAnyNode(node)) return;
    if (node.type === "TryStatement") hasError = true;
    if (bodyHasCatch(node)) hasError = true;
    if (node.type === "CallExpression" && node.callee !== undefined && isAnyNode(node.callee)) {
      const callee = node.callee;
      if (isString(callee.name) && callee.name === "catch") {
        hasError = true;
      }
    }
  });
  return hasError;
}

export function exportedFunctions(ast: unknown, asyncOnly: boolean): unknown[] {
  const found: unknown[] = [];
  walk(ast, (node: unknown) => {
    if (!isAnyNode(node)) return;
    const type = node.type;
    if (!isFunctionNode(type)) return;
    const parent = node.parent;
    if (parent === undefined || !isAnyNode(parent) || !isExported(parent)) return;
    if (asyncOnly && !isAsyncFunction(node, parent)) return;
    found.push(node);
  });
  return found;
}

function isExported(parent: AnyNode): boolean {
  return parent.type === "ExportNamedDeclaration" || parent.type === "ExportDefaultDeclaration";
}

function isAsyncFunction(node: AnyNode, parent: AnyNode | undefined): boolean {
  if (isBoolean(node.async) && node.async) return true;
  if (parent === undefined || parent.parent === undefined || !isAnyNode(parent.parent)) return false;
  const pAsync = parent.parent.async;
  return isBoolean(pAsync) ? pAsync : false;
}

export function isParamComparison(node: unknown, params: unknown[]): boolean {
  if (!isAnyNode(node)) return false;
  const test = node.test;
  if (!isAnyNode(test) || test.type !== "BinaryExpression") return false;
  const left = test.left;
  if (!isAnyNode(left)) return false;
  if (left.name === undefined && left.type !== "Identifier") return false;
  const paramName = left.name;
  if (paramName === undefined || paramName === "") return false;
  return isParamNameMatch(paramName, params);
}

function isParamNameMatch(paramName: string, params: unknown[]): boolean {
  return params.some((p: unknown) => isAnyNode(p) && isString(p.name) && p.name === paramName);
}

export function isSchemaValidationCall(node: unknown): boolean {
  if (!isAnyNode(node)) return false;
  const callee = node.callee;
  if (callee === undefined || !isAnyNode(callee)) return false;
  const name = getCalleeName(callee);
  if (name === undefined || name === "") return false;
  const VALIDATION_CALL_NAMES = ["parse", "validate", "check", "sanitize", "isValid"];
  if (!VALIDATION_CALL_NAMES.includes(name)) return false;
  if (callee.object === undefined || !isAnyNode(callee.object)) return false;
  return ["zod", "yup", "Joi"].includes(isString(callee.object.name) ? callee.object.name : "");
}

function getCalleeName(callee: AnyNode): string | undefined {
  if (isString(callee.name)) return callee.name;
  if (callee.member !== undefined && isAnyNode(callee.member) && isAnyNode(callee.member.property)) {
    return isString(callee.member.property.name) ? callee.member.property.name : undefined;
  }
  return undefined;
}

export function checkValidationChild(child: unknown, params: unknown[], onFound: () => void): void {
  if (child === undefined || child === null || typeof child !== "object") return;
  if (Array.isArray(child)) {
    for (const item of child) checkValidation(item, params, onFound);
  } else {
    checkValidation(child, params, onFound);
  }
}

export function checkValidation(node: unknown, params: unknown[], onFound: () => void): void {
  if (!isAnyNode(node)) return;
  if (node.type === "IfStatement" && isParamComparison(node, params)) onFound();
  if (node.type === "CallExpression" && isSchemaValidationCall(node)) onFound();
  for (const key in node) checkValidationChild(node[key], params, onFound);
}

export function hasInputValidation(node: unknown): boolean {
  if (!isAnyNode(node)) return false;
  if (
    node.type !== "FunctionDeclaration" &&
    node.type !== "FunctionExpression" &&
    node.type !== "ArrowFunctionExpression"
  )
    return false;

  const paramsVal = node.params;
  if (!Array.isArray(paramsVal) || paramsVal.length === 0) return true;

  let hasValidation = false;
  checkValidation(node.body, paramsVal, () => {
    hasValidation = true;
  });
  return hasValidation;
}

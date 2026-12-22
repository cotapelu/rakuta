/** IDOR (Broken Access Control) detector. */

import { walk } from "./ast-helpers.js";
import type { AstNode } from "../analyze-ast-handlers.ts";

/** One `parse()` as `@typescript-eslint/parser` exports it. */
type ParseFn = (code: string, options: Record<string, unknown>) => AstNode;

/** The dynamically imported parser module, in either default or named form. */
interface ParserModule {
  parse?: unknown
  default?: { parse?: unknown }
}

/** Read the `parse` off the dynamically imported parser module, if it has one. */
function parserOf(mod: ParserModule): ParseFn | null {
  const parse = mod.parse ?? mod.default?.parse
  return typeof parse === "function" ? (parse as ParseFn) : null
}

/** Read a node's `name`, for the places that narrow on an Identifier. */
function nameOf(node: AstNode | undefined | null): string | undefined {
  const value = node?.name
  return typeof value === "string" ? value : undefined
}

/** Read a child node off `value`, which AST types leave untyped. */
function asNode(value: unknown): AstNode | undefined {
  return value !== null && typeof value === "object" ? (value as AstNode) : undefined
}

/** True when a member expression reads `req.user` or `req.userId`. */
function isReqUserMember(object: AstNode | null | undefined, property: AstNode | null | undefined): boolean {
  if (object?.type !== "Identifier" || nameOf(object) !== "req") return false;
  if (property?.type !== "Identifier") return false;
  const propName = nameOf(property);
  return propName === "user" || propName === "userId";
}

/** True when a member expression reads `req.user.<anything>` (nested). */
function isReqUserProperty(object: AstNode | null | undefined, property: AstNode | null | undefined): boolean {
  if (object?.type !== "MemberExpression") return false;
  if (object.object?.type !== "Identifier" || nameOf(object.object) !== "req") return false;
  if (object.property?.type !== "Identifier" || nameOf(object.property) !== "user") return false;
  return property?.type === "Identifier";
}

export function isReqUserRef(node: AstNode): boolean {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- node nullish guard intentional
  if (node?.type !== "MemberExpression") return false;
  return isReqUserMember(node.object, node.property) || isReqUserProperty(node.object, node.property);
}

/** True when the function body mentions the request object (req, ctx, request). */
function usesRequestObject(funcNode: AstNode): boolean {
  let uses = false;
  walk(funcNode, (n) => {
    const name = nameOf(n);
    if (n.type === "Identifier" && (name === "req" || name === "ctx" || name === "request")) {
      uses = true;
    }
  });
  return uses;
}

/** The properties of an object expression, as the property checks read them. */
function propertiesOf(node: AstNode | undefined): AstNode[] {
  const properties = node?.properties
  return Array.isArray(properties) ? (properties as AstNode[]) : []
}

/** True when `where.userId` inside the options argument is a req.user reference. */
export function optionsWhereTiesToUser(optionsArg: AstNode): boolean {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- optionsArg nullish guard intentional
  if (optionsArg?.type !== "ObjectExpression") return false;
  for (const prop of propertiesOf(optionsArg)) {
    if (hasWhereUserIdReqRef(prop)) return true;
  }
  return false;
}

function hasWhereUserIdReqRef(prop: AstNode): boolean {
  if (!isWhereProperty(prop)) return false;
  const value = asNode(prop.value);
  if (value?.type !== "ObjectExpression") return false;
  return hasUserIdReqRef(propertiesOf(value));
}

function isWhereProperty(prop: AstNode): boolean {
  return prop.type === "Property" && nameOf(prop.key) === "where";
}

function hasUserIdReqRef(properties: AstNode[]): boolean {
  for (const inner of properties) {
    if (inner.type === "Property" && nameOf(inner.key) === "userId") {
      const innerValue = asNode(inner.value);
      if (innerValue && isReqUserRef(innerValue)) return true;
    }
  }
  return false;
}

/**
 * True when the first argument ties the query to the caller: a `userId` that is
 * a req.user reference, or SQL that already binds the caller's id.
 */
export function firstArgTiesToUser(firstArg: AstNode): boolean {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- firstArg nullish guard intentional
  if (firstArg?.type === "ObjectExpression") return hasUserIdProp(firstArg);
  if (isUserIdSqlLiteral(firstArg)) return true;
  return false;
}

function hasUserIdProp(firstArg: AstNode): boolean {
  for (const prop of propertiesOf(firstArg)) {
    const propValue = asNode(prop.value);
    if (prop.type === "Property" && nameOf(prop.key) === "userId" && propValue && isReqUserRef(propValue)) return true;
  }
  return false;
}

function isUserIdSqlLiteral(firstArg: AstNode): boolean {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- firstArg nullish guard intentional
  if (firstArg?.type !== "Literal" || typeof firstArg.value !== "string") return false;
  return (
    firstArg.value.includes("user_id") &&
    (firstArg.value.includes("$req") || firstArg.value.includes("?"))
  );
}

/** True when the query call already scopes its result to the requesting user. */
export function hasUserIdFilter(callNode: AstNode, methodName: string): boolean {
  const args = Array.isArray(callNode.arguments) ? (callNode.arguments as AstNode[]) : [];
  if (methodName === "findById" || methodName === "findByPrimary") {
    const arg1 = args[1];
    return arg1 !== undefined && optionsWhereTiesToUser(arg1);
  }
  if (args.length === 0) return false;
  const arg0 = args[0];
  if (arg0 === undefined) return false;
  return firstArgTiesToUser(arg0);
}

/** Data-access method names whose result must be scoped to the caller. */
export const DATA_ACCESS_METHODS = ["findById", "findOne", "find", "query", "select", "findByPrimary"];

/** Method name of a data-access call. */
export function idorMethodName(node: AstNode): string | null {
  const callee = node.callee as AstNode | undefined;
  if (callee?.type === "MemberExpression") {
    const property = callee.property as AstNode | undefined;
    return property?.type === "Identifier" ? nameOf(property) ?? null : null;
  }
  return nameOf(node) ?? null;
}

/** Every handler-shaped function in the file. */
export function collectFunctions(ast: AstNode): AstNode[] {
  const functions: AstNode[] = [];
  walk(ast, (node) => {
    const isVarFn = node.type === "VariableDeclarator" && (node.init as AstNode | undefined)?.type === "FunctionExpression";
    if (node.type === "FunctionDeclaration" || isVarFn || node.type === "ArrowFunctionExpression") {
      functions.push(node);
    }
  });
  return functions;
}

/** The first data-access call inside one handler that is not scoped to the caller. */
function unguardedAccessIn(funcNode: AstNode): AstNode | null {
  let localFound: AstNode | null = null;
  walk(funcNode, (n) => {
    if (localFound || n.type !== "CallExpression") return;
    const methodName = idorMethodName(n);
    if (!methodName || !DATA_ACCESS_METHODS.includes(methodName)) return;
    if (!hasUserIdFilter(n, methodName)) localFound = n;
  });
  return localFound;
}

/** Find the first unguarded data access in a function, or null. */
function findUnguardedAccess(func: AstNode): { line: number; column: number } | null {
  const unguarded = unguardedAccessIn(func);
  if (!unguarded) return null;
  const start = unguarded.loc?.start;
  return { line: start?.line ?? 0, column: start?.column ?? 0 };
}

// Detect IDOR (Broken Access Control): missing ownership checks on data access
export async function detectIDOR(content: string): Promise<{ line: number; column: number } | null> {
  const mod: ParserModule = await import("@typescript-eslint/parser");
  const parse = parserOf(mod);
  if (parse === null) return null;
  try {
    const ast = parse(content, { sourceType: "module", ecmaVersion: "latest", ts: true, jsx: true, errorOnUnknownVersion: false });
    for (const func of collectFunctions(ast)) {
      if (!usesRequestObject(func)) continue;
      const result = findUnguardedAccess(func);
      if (result) return result;
    }
  } catch {
    // ignore parse errors
  }
  return null;
}

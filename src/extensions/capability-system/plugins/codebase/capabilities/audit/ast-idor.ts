/** IDOR (Broken Access Control) detector. */

import { walk } from "./ast-helpers.js";

/** True when a member expression reads `req.user` or `req.userId`. */
function isReqUserMember(object: any, property: any): boolean {
  if (object?.type !== "Identifier" || object.name !== "req") return false;
  if (property?.type !== "Identifier") return false;
  return property.name === "user" || property.name === "userId";
}

/** True when a member expression reads `req.user.<anything>` (nested). */
function isReqUserProperty(object: any, property: any): boolean {
  if (object?.type !== "MemberExpression") return false;
  if (object.object?.type !== "Identifier" || object.object.name !== "req") return false;
  if (object.property?.type !== "Identifier" || object.property.name !== "user") return false;
  return property?.type === "Identifier";
}

export function isReqUserRef(node: any): boolean {
  if (node?.type !== "MemberExpression") return false;
  const { object, property } = node;
  return isReqUserMember(object, property) || isReqUserProperty(object, property);
}

/** True when the function body mentions the request object (req, ctx, request). */
function usesRequestObject(funcNode: any): boolean {
  let uses = false;
  walk(funcNode, (n: any) => {
    if (n.type === "Identifier" && (n.name === "req" || n.name === "ctx" || n.name === "request")) {
      uses = true;
    }
  });
  return uses;
}

/** True when `where.userId` inside the options argument is a req.user reference. */
export function optionsWhereTiesToUser(optionsArg: any): boolean {
  if (optionsArg?.type !== "ObjectExpression") return false;
  for (const prop of optionsArg.properties) {
    if (hasWhereUserIdReqRef(prop)) return true;
  }
  return false;
}

function hasWhereUserIdReqRef(prop: any): boolean {
  if (!isWhereProperty(prop)) return false;
  if (prop.value?.type !== "ObjectExpression") return false;
  return hasUserIdReqRef(prop.value.properties);
}

function isWhereProperty(prop: any): boolean {
  return prop.type === "Property" && prop.key?.name === "where";
}

function hasUserIdReqRef(properties: any[]): boolean {
  for (const inner of properties) {
    if (inner.type === "Property" && inner.key?.name === "userId" && isReqUserRef(inner.value)) return true;
  }
  return false;
}

/**
 * True when the first argument ties the query to the caller: a `userId` that is
 * a req.user reference, or SQL that already binds the caller's id.
 */
export function firstArgTiesToUser(firstArg: any): boolean {
  if (firstArg?.type === "ObjectExpression") return hasUserIdProp(firstArg);
  if (isUserIdSqlLiteral(firstArg)) return true;
  return false;
}

function hasUserIdProp(firstArg: any): boolean {
  for (const prop of firstArg.properties) {
    if (prop.type === "Property" && prop.key?.name === "userId" && isReqUserRef(prop.value)) return true;
  }
  return false;
}

function isUserIdSqlLiteral(firstArg: any): boolean {
  if (firstArg?.type !== "Literal" || typeof firstArg.value !== "string") return false;
  return (
    firstArg.value.includes("user_id") &&
    (firstArg.value.includes("$req") || firstArg.value.includes("?"))
  );
}

/** True when the query call already scopes its result to the requesting user. */
export function hasUserIdFilter(callNode: any, methodName: string): boolean {
  if (methodName === "findById" || methodName === "findByPrimary") {
    return callNode.arguments.length >= 2 && optionsWhereTiesToUser(callNode.arguments[1]);
  }
  if (callNode.arguments.length === 0) return false;
  return firstArgTiesToUser(callNode.arguments[0]);
}

/** Data-access method names whose result must be scoped to the caller. */
export const DATA_ACCESS_METHODS = ["findById", "findOne", "find", "query", "select", "findByPrimary"];

/** Method name of a data-access call. */
export function idorMethodName(node: any): string | null {
  const callee = node.callee;
  if (callee.type === "MemberExpression") {
    return callee.property.type === "Identifier" ? callee.property.name : null;
  }
  return node.name ?? null;
}

/** Every handler-shaped function in the file. */
export function collectFunctions(ast: any): any[] {
  const functions: any[] = [];
  walk(ast, (node: any) => {
    const isVarFn = node.type === "VariableDeclarator" && node.init?.type === "FunctionExpression";
    if (node.type === "FunctionDeclaration" || isVarFn || node.type === "ArrowFunctionExpression") {
      functions.push(node);
    }
  });
  return functions;
}

/** The first data-access call inside one handler that is not scoped to the caller. */
function unguardedAccessIn(funcNode: any): any {
  let localFound: any = null;
  walk(funcNode, (n: any) => {
    if (localFound || n.type !== "CallExpression") return;
    const methodName = idorMethodName(n);
    if (!methodName || !DATA_ACCESS_METHODS.includes(methodName)) return;
    if (!hasUserIdFilter(n, methodName)) localFound = n;
  });
  return localFound;
}

// Detect IDOR (Broken Access Control): missing ownership checks on data access
export async function detectIDOR(content: string): Promise<{ line: number; column: number } | null> {
  const mod: any = await import("@typescript-eslint/parser");
  const parse = mod.parse ?? mod.default?.parse;
  if (typeof parse !== "function") return null;
  try {
    const ast = parse(content, { sourceType: "module", ecmaVersion: "latest", ts: true, jsx: true, errorOnUnknownVersion: false });
    // Report the first handler that reads data without tying it to the caller.
    for (const func of collectFunctions(ast)) {
      if (!usesRequestObject(func)) continue;
      const unguarded = unguardedAccessIn(func);
      if (unguarded) return { line: unguarded.loc.start.line, column: unguarded.loc.start.column };
    }
  } catch {
    // ignore parse errors
  }
  return null;
}

/** JWT verification detector. */

import { calleeMethodName, locationOf, walk } from "./ast-helpers.js";

/** True when a CallExpression targets the official jwt object. */
function isJwtCall(node: any): boolean {
  const callee = node.callee;
  return (
    callee.type === "MemberExpression" &&
    callee.object?.type === "Identifier" &&
    (callee.object.name === "jwt" || callee.object.name === "JWT")
  );
}

/** Symmetric algorithms the v2 gate rejects for signing. */
const HMAC_ALGORITHMS = ["HS256", "HS384", "HS512"];

/** True when a jwt.sign options argument names a symmetric algorithm. */
export function signsWithHmac(optionsArg: any): boolean {
  if (isLiteralAlgorithm(optionsArg)) return true;
  return hasHmacAlgorithmProperty(optionsArg);
}

function isLiteralAlgorithm(optionsArg: any): boolean {
  return optionsArg?.type === "Literal" && HMAC_ALGORITHMS.includes(optionsArg.value);
}

function hasHmacAlgorithmProperty(optionsArg: any): boolean {
  if (optionsArg?.type !== "ObjectExpression") return false;
  for (const prop of optionsArg.properties) {
    if (isHmacAlgorithmProp(prop)) return true;
  }
  return false;
}

function isHmacAlgorithmProp(prop: any): boolean {
  if (prop.type !== "Property") return false;
  if (prop.key?.name !== "algorithm") return false;
  return prop.value.type === "Literal" && HMAC_ALGORITHMS.includes(prop.value.value);
}

/** The `algorithms` array of a jwt options argument, or [] when absent. */
export function declaredAlgorithms(optionsArg: any): any[] {
  if (optionsArg?.type !== "ObjectExpression") return [];
  for (const prop of optionsArg.properties) {
    if (prop.type === "Property" && prop.key?.name === "algorithms") {
      if (prop.value.type === "ArrayExpression") return prop.value.elements;
    }
  }
  return [];
}

/** True when one of the declared algorithm literals equals `value`. */
export function declaresAlgorithm(algorithms: any[], value: string): boolean {
  return algorithms.some((el: any) => el.type === "Literal" && el.value === value);
}

/** What one jwt.* call contributes to the scan. */
interface JwtScan {
  /** Immediate finding: HS256 sign, or a verify that does not name RS256. */
  found: any;
  /** True when some verify call names RS256. */
  hasProperVerify: boolean;
  /** True when sign or decode was used (jwt appears in this file at all). */
  jwtUsed: boolean;
  firstSignNode: any;
  firstDecodeNode: any;
}

/** Record a jwt.sign call. */
function inspectJwtSign(node: any, state: JwtScan): void {
  state.jwtUsed = true;
  if (!state.firstSignNode) state.firstSignNode = node;
  // options object is the third argument
  if (signsWithHmac(node.arguments[2])) state.found = node;
}

/** Record a jwt.verify call. */
function inspectJwtVerify(node: any, state: JwtScan): void {
  const algorithms = declaredAlgorithms(node.arguments[2]);
  if (declaresAlgorithm(algorithms, "RS256")) state.hasProperVerify = true;
  else state.found = node;
}

/** Record a jwt.decode call. */
function inspectJwtDecode(node: any, state: JwtScan): void {
  state.jwtUsed = true;
  if (!state.firstDecodeNode) state.firstDecodeNode = node;
}

/** Visit one node as a possible `jwt.*` call, updating the scan state. */
function inspectJwtCall(node: any, state: JwtScan): void {
  if (state.found || node.type !== "CallExpression" || !isJwtCall(node)) return;
  const methodName = calleeMethodName(node);
  if (methodName === "sign") inspectJwtSign(node, state);
  else if (methodName === "verify") inspectJwtVerify(node, state);
  else if (methodName === "decode") inspectJwtDecode(node, state);
}

/** A fresh scan state: no findings, no jwt usage recorded yet. */
function newJwtScan(): JwtScan {
  return { found: null, hasProperVerify: false, jwtUsed: false, firstSignNode: null, firstDecodeNode: null };
}

/** When JWT is used but never verified with RS256, flag the earliest usage node. */
function jwtUnverifiedFallback(state: JwtScan, ast: any): { line: number; column: number } | null {
  if (!state.jwtUsed || state.hasProperVerify) return null;
  const node = state.firstDecodeNode ?? state.firstSignNode ?? findJwtCall(ast);
  return node ? locationOf(node) : null;
}

// Detect JWT verification issues: sign with HS256, missing verify with RS256, and use of decode
export async function detectJwtVerification(content: string): Promise<{ line: number; column: number } | null> {
  try {
    const mod: any = await import("@typescript-eslint/parser");
    const parse = mod.parse ?? mod.default?.parse;
    if (typeof parse !== "function") return null;
    const ast = parse(content, { sourceType: "module", ecmaVersion: "latest", ts: true, jsx: true, errorOnUnknownVersion: false });
    const state = newJwtScan();
    walk(ast, (node) => inspectJwtCall(node, state));
    // An immediate issue (HS256 sign, or a verify without RS256) wins.
    if (state.found) return locationOf(state.found);
    // Otherwise JWT used but never verified still flags the earliest usage.
    return jwtUnverifiedFallback(state, ast);
  } catch {
    // ignore parse errors
  }
  return null;
}

/** The names the jwt library is imported under. */
const JWT_NAMES = ["jwt", "JWT"];

/** True when a CallExpression names the jwt library in any position. */
function isJwtReference(node: any): boolean {
  const callee = node.callee;
  if (callee.type !== "MemberExpression") {
    return callee.type === "Identifier" && JWT_NAMES.includes(callee.name);
  }
  if (callee.object?.type === "Identifier" && JWT_NAMES.includes(callee.object.name)) return true;
  return callee.property?.type === "Identifier" && JWT_NAMES.includes(callee.property.name);
}

export function findJwtCall(ast: any): any {
  let found: any = null;
  walk(ast, (node) => {
    if (!found && node.type === "CallExpression" && isJwtReference(node)) found = node;
  });
  return found;
}

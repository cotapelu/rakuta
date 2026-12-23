/** JWT verification detector. */

import { calleeMethodName, locationOf, walk } from "./ast-helpers.js";
import type { AstNode } from "../analyze-ast-handlers.ts";

/** One `parse()` as `@typescript-eslint/parser` exports it. */
type ParseFn = (code: string, options: Record<string, unknown>) => AstNode;

/** The dynamically imported parser module, in either default or named form. */
interface ParserModule {
  parse?: unknown;
  default?: { parse?: unknown };
}

/** Symmetric algorithms the v2 gate rejects for signing. */
const HMAC_ALGORITHMS = ["HS256", "HS384", "HS512"];

/** The names the jwt library is imported under. */
const JWT_NAMES = ["jwt", "JWT"];

/** True when an Identifier node names the jwt library. */
function isJwtName(node: AstNode | undefined): boolean {
  return node?.type === "Identifier" && typeof node.name === "string" && JWT_NAMES.includes(node.name);
}

/** True when a CallExpression targets the official jwt object. */
function isJwtCall(node: AstNode): boolean {
  const callee = node.callee as AstNode | undefined;
  if (callee?.type !== "MemberExpression") return isJwtName(callee);
  return isJwtName(callee.object as AstNode | undefined) || isJwtName(callee.property as AstNode | undefined);
}

/** True when a jwt.sign options argument names a symmetric algorithm. */
export function signsWithHmac(optionsArg: AstNode | undefined): boolean {
  if (!optionsArg) return false;
  if (optionsArg.type === "Literal" && typeof optionsArg.value === "string" && HMAC_ALGORITHMS.includes(optionsArg.value)) return true;
  return hasHmacAlgorithmProperty(optionsArg);
}


function hasHmacAlgorithmProperty(optionsArg: AstNode | undefined): boolean {
  if (optionsArg?.type !== "ObjectExpression") return false;
  for (const prop of optionsArg.properties ?? []) {
    if (isHmacAlgorithmProp(prop as AstNode)) return true;
  }
  return false;
}

function isHmacAlgorithmProp(prop: AstNode): boolean {
  if (prop.type !== "Property") return false;
  if (prop.key?.name !== "algorithm") return false;
  const value = prop.value as { type?: string; value?: unknown } | undefined;
  return value?.type === "Literal" && typeof value.value === "string" && HMAC_ALGORITHMS.includes(value.value);
}

/** Find the `algorithms` property value in an options object expression, or null. */
function findAlgorithmsProperty(optionsArg: AstNode | undefined): AstNode | undefined {
  if (optionsArg?.type !== "ObjectExpression") return undefined;
  for (const prop of optionsArg.properties ?? []) {
    const p = prop as { key?: AstNode; value?: AstNode };
    if (p.key?.name === "algorithms") return p.value;
  }
  return undefined;
}

/** The `algorithms` array elements of a jwt options argument, or [] when absent. */
export function declaredAlgorithms(optionsArg: AstNode): AstNode[] {
  const found = findAlgorithmsProperty(optionsArg);
  if (!found) return [];
  if (found.type === "ArrayExpression") {
    return ((found["elements"] as (AstNode | null | undefined)[]) ?? []).filter(
      (el): el is AstNode => el !== undefined,
    );
  }
  return [found];
}

/** True when one of the declared algorithm literals equals `value`. */
export function declaresAlgorithm(algorithms: AstNode[], value: string): boolean {
  return algorithms.some((el) => el.type === "Literal" && el.value === value);
}

/** Read the `parse` off the dynamically imported parser module, if it has one. */
function parserOf(mod: ParserModule): ParseFn | null {
  const parse = mod.parse ?? mod.default?.parse;
  return typeof parse === "function" ? (parse as ParseFn) : null;
}

/** Find all `jwt.*` calls in the AST. */
function findJwtCalls(ast: AstNode): AstNode[] {
  const calls: AstNode[] = [];
  walk(ast, (node: AstNode) => {
    if (node.type === "CallExpression" && isJwtCall(node)) calls.push(node);
  });
  return calls;
}

/** Find the first jwt.sign call using a symmetric (HMAC) algorithm, or null. */
function findHmacSignCall(jwtCalls: AstNode[]): AstNode | null {
  for (const node of jwtCalls) {
    if (calleeMethodName(node) !== "sign") continue;
    const args = Array.isArray(node.arguments) ? (node.arguments as AstNode[]) : [];
    if (signsWithHmac(args[2])) return node;
  }
  return null;
}

/** Check whether any jwt.verify call declares RS256 in its algorithms. */
const JWT_ARG_INDEX_ALGORITHMS = 3;

function hasProperRs256Verify(jwtCalls: AstNode[]): boolean {
  for (const node of jwtCalls) {
    if (calleeMethodName(node) !== "verify") continue;
    const args = Array.isArray(node.arguments) ? (node.arguments as AstNode[]) : [];
    if (args.length >= JWT_ARG_INDEX_ALGORITHMS) {
      const arg2 = args[2];
      if (arg2 !== undefined && declaresAlgorithm(declaredAlgorithms(arg2), "RS256")) return true;
    }
  }
  return false;
}

/** Find the first jwt.sign/.verify/.decode call, or null. */
function findFirstJwtMethodCall(jwtCalls: AstNode[]): AstNode | null {
  for (const node of jwtCalls) {
    const m = calleeMethodName(node);
    if (m === "sign" || m === "verify" || m === "decode") return node;
  }
  return null;
}

/** Find the first jwt.decode call, or null. */
function findFirstJwtDecodeCall(jwtCalls: AstNode[]): AstNode | null {
  for (const node of jwtCalls) {
    if (calleeMethodName(node) === "decode") return node;
  }
  return null;
}

/** Detect JWT verification issues: sign with HS256, missing verify with RS256, and use of decode. */
export async function detectJwtVerification(content: string): Promise<{ line: number; column: number } | null> {
  try {
    const mod: ParserModule = await import("@typescript-eslint/parser");
    const parse = parserOf(mod);
    if (parse === null) return null;
    const ast = parse(content, { sourceType: "module", ecmaVersion: "latest", ts: true, jsx: true, errorOnUnknownVersion: false });
    const jwtCalls = findJwtCalls(ast);
    if (jwtCalls.length === 0) return null;
    const hmacSign = findHmacSignCall(jwtCalls);
    if (hmacSign) return locationOf(hmacSign);
    if (!hasProperRs256Verify(jwtCalls)) {
      // Prefer the decode site (earliest usage) when a decode is present;
      // otherwise report the first sign/verify/decode call.
      const decode = findFirstJwtDecodeCall(jwtCalls);
      if (decode) return locationOf(decode);
      const first = findFirstJwtMethodCall(jwtCalls);
      if (first) return locationOf(first);
    }
    return null;
  } catch {
    return null;
  }
}

/** Find the first jwt.* call in the AST, or null. */
export function findJwtCall(ast: AstNode): AstNode | null {
  const calls = findJwtCalls(ast);
  return calls[0] ?? null;
}

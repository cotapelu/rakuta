/** AST walking helpers shared by all security detectors. */

import type { AstNode } from "../analyze-ast-handlers.ts";

/** One `parse()` as `@typescript-eslint/parser` exports it. */
type ParseFn = (code: string, options: Record<string, unknown>) => AstNode;

/** The dynamically imported parser module, in either default or named form. */
interface ParserModule {
  parse?: unknown;
  default?: { parse?: unknown };
}

/** Parse TypeScript/JavaScript content into an AST. */
export async function parseAST(content: string): Promise<AstNode | null> {
  const mod: ParserModule = await import("@typescript-eslint/parser");
  const parse = mod.parse ?? mod.default?.parse;
  if (typeof parse !== "function") return null;
  return (parse as ParseFn)(content, { sourceType: "module", ecmaVersion: "latest", ts: true, jsx: true, errorOnUnknownVersion: false });
}

/** Recursively walk an AST node tree, calling `visitor` on each node. */
export function walk(node: unknown, visitor: (n: AstNode, parent?: AstNode) => void, parent?: AstNode): void {
  if (!node || typeof node !== "object") return;
  const current = node as AstNode;
  visitor(current, parent);
  const obj = node as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    const child = obj[key];
    if (child && typeof child === "object") {
      walkAstOrArray(child, visitor, current);
    }
  }
}

function walkAstOrArray(node: unknown, visitor: (n: AstNode, parent?: AstNode) => void, parent: AstNode): void {
  if (Array.isArray(node)) {
    for (const entry of node) walk(entry, visitor, parent);
  } else {
    walk(node, visitor, parent);
  }
}

/** Method name of a CallExpression callee, whichever spelling arrived. */
export function calleeMethodName(node: AstNode): string | null {
  const callee = node.callee as AstNode | undefined;
  if (callee?.type === "MemberExpression" && callee.property?.type === "Identifier") {
    return typeof callee.property.name === "string" ? callee.property.name : null;
  }
  if (callee?.type === "Identifier" && typeof callee.name === "string") return callee.name;
  return null;
}

/** True when the node is a static string literal. */
export function isStringLiteral(node: AstNode): boolean {
  return node.type === "Literal" && typeof node.value === "string";
}

/**
 * True when the node interpolates or concatenates a string — the shape every
 * detector below treats as dynamic (user-controlled) input.
 */
export function isDynamicString(node: AstNode): boolean {
  if (node.type === "TemplateLiteral") return (node["expressions"] as unknown[]).length > 0;
  if (node.type !== "BinaryExpression" || node["operator"] !== "+") return false;
  const left = node["left"] as AstNode;
  const right = node["right"] as AstNode;
  if (isStringLiteral(left)) return true;
  if (left.type === "TemplateLiteral") return true;
  if (isStringLiteral(right)) return true;
  return right.type === "TemplateLiteral";
}

/** One-based location of an AST node. */
export function locationOf(node: AstNode): { line: number; column: number } {
  const loc = node.loc;
  const start = loc?.start;
  return { line: start?.line ?? 0, column: start?.column ?? 0 };
}

/**
 * Parse, then report the FIRST node for which `isFinding` returns true.
 *
 * A parse failure is not a finding: every detector swallows it (the caller
 * asked about a file that does not parse, which the type gate reports).
 */
export async function detectFirst(
  content: string,
  isFinding: (node: AstNode) => boolean,
): Promise<{ line: number; column: number } | null> {
  try {
    let found: AstNode | null = null;
    walk(await parseAST(content), (node) => {
      if (found) return;
      if (isFinding(node)) found = node;
    });
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- found nullish fallback intentional
    return found ? locationOf(found) : null;
  } catch {
    // ignore parse errors
  }
  return null;
}

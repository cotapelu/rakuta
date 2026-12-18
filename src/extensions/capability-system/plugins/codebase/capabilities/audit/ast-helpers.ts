/** AST walking helpers shared by all security detectors. */

/** Parse TypeScript/JavaScript content into an AST. */
export async function parseAST(content: string): Promise<any> {
  const mod: any = await import("@typescript-eslint/parser");
  const parse = mod.parse ?? mod.default?.parse;
  if (typeof parse !== "function") return null;
  return parse(content, { sourceType: "module", ecmaVersion: "latest", ts: true, jsx: true, errorOnUnknownVersion: false });
}

/** Recursively walk an AST node tree, calling `visitor` on each node. */
export function walk(node: any, visitor: (n: any, parent?: any) => void, parent?: any) {
  if (!node || typeof node !== "object") return;
  visitor(node, parent);
  for (const key in node) {
    if (node[key] && typeof node[key] === "object") {
      if (Array.isArray(node[key])) {
        node[key].forEach((child: any) => walk(child, visitor, node));
      } else {
        walk(node[key], visitor, node);
      }
    }
  }
}

/** Method name of a CallExpression callee, whichever spelling arrived. */
export function calleeMethodName(node: any): string | null {
  const callee = node.callee;
  if (callee.type === "MemberExpression" && callee.property.type === "Identifier") {
    return callee.property.name;
  }
  if (callee.type === "Identifier") return callee.name;
  return null;
}

/** True when the node is a static string literal. */
export function isStringLiteral(node: any): boolean {
  return node.type === "Literal" && typeof node.value === "string";
}

/**
 * True when the node interpolates or concatenates a string — the shape every
 * detector below treats as dynamic (user-controlled) input.
 */
export function isDynamicString(node: any): boolean {
  if (node.type === "TemplateLiteral") return node.expressions.length > 0;
  if (node.type !== "BinaryExpression" || node.operator !== "+") return false;
  return (
    isStringLiteral(node.left) ||
    node.left.type === "TemplateLiteral" ||
    isStringLiteral(node.right) ||
    node.right.type === "TemplateLiteral"
  );
}

/** One-based location of an AST node. */
export function locationOf(node: any): { line: number; column: number } {
  return { line: node.loc.start.line, column: node.loc.start.column };
}

/**
 * Parse, then report the FIRST node for which `isFinding` returns true.
 *
 * A parse failure is not a finding: every detector swallows it (the caller
 * asked about a file that does not parse, which the type gate reports).
 */
export async function detectFirst(
  content: string,
  isFinding: (node: any) => boolean,
): Promise<{ line: number; column: number } | null> {
  try {
    let found: any = null;
    walk(await parseAST(content), (node) => {
      if (found) return;
      if (isFinding(node)) found = node;
    });
    return found ? locationOf(found) : null;
  } catch {
    // ignore parse errors
  }
  return null;
}

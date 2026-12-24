/** SQL injection detector. */

import type { AstNode } from "../analyze-ast-handlers.js";
import { calleeMethodName, detectFirst, isDynamicString, isStringLiteral } from "./ast-helpers.js";

/** Query methods whose first argument is the SQL that must never be built. */
const QUERY_METHODS = [
  "query",
  "execute",
  "raw",
  "exec",
  "selection",
  "find",
  "findOne",
  "findAll",
  "update",
  "delete",
  "insert",
];

/**
 * Detect SQL injection: a query method whose first argument is built from
 * fragments. A static string literal is the only safe shape.
 */
export async function detectSqlInjection(content: string): Promise<{ line: number; column: number } | null> {
  return await detectFirst(content, (node) => {
    if (node.type !== "CallExpression") return false;
    const methodName = calleeMethodName(node);
    if (methodName === null || methodName === '' || !QUERY_METHODS.includes(methodName)) return false;
    const args = node.arguments as AstNode[] | undefined;
    const firstArg = args?.[0];
    if (firstArg === undefined) return false;
    if (isStringLiteral(firstArg)) return false; // Safe: static string literal
    return isDynamicString(firstArg); // Unsafe: interpolation or concatenation
  });
}

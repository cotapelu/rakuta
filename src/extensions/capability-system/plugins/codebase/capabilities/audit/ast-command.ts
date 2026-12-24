/** Command injection detector. */

import type { AstNode } from "../analyze-ast-handlers.js";
import { calleeMethodName, detectFirst, isDynamicString } from "./ast-helpers.js";

/** Command-spawning methods whose first argument is the executable line. */
const DANGEROUS_METHODS = ["exec", "spawn", "fork"];

/** Detect command injection via exec/spawn/fork with dynamic input. */
export async function detectCommandInjection(content: string): Promise<{ line: number; column: number } | null> {
  return await detectFirst(content, (node) => {
    if (node.type !== "CallExpression") return false;
    const methodName = calleeMethodName(node);
    if (methodName === null || methodName === '' || !DANGEROUS_METHODS.includes(methodName)) return false;
    const args = node.arguments;
    const firstArg = args?.[0];
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- firstArg nullish guard intentional
    if (firstArg === undefined || typeof firstArg !== "object") return false;
    // Dynamic argument, or a bare variable — likely straight from user input.
    return isDynamicString(firstArg as AstNode) || (firstArg as AstNode).type === "Identifier";
  });
}

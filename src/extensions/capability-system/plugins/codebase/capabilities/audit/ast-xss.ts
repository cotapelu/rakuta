/** XSS detector. */

import { detectFirst, isDynamicString } from "./ast-helpers.js";
import type { AstNode } from "../analyze-ast-handlers.ts";

/** The right-hand side of an `x.innerHTML = …` assignment, or null. */
function innerHtmlAssignment(node: AstNode): AstNode | null {
  if (node.type !== "AssignmentExpression") return null;
  const left = node["left"] as AstNode | undefined;
  if (left?.type !== "MemberExpression") return null;
  const prop = left["property"] as AstNode | undefined;
  return prop?.type === "Identifier" && prop.name === "innerHTML"
    ? (node["right"] as AstNode | undefined ?? null)
    : null;
}

/** The argument of `document.write(…)`, or null for any other write. */
function documentWriteArgument(node: AstNode): AstNode | null {
  const callee = node.callee as AstNode | undefined;
  if (callee?.type !== "MemberExpression") return null;
  const property = callee["property"] as AstNode | undefined;
  if (property?.type !== "Identifier" || property.name !== "write") return null;
  const obj = callee.object as AstNode | undefined;
  const objName = obj?.type === "Identifier" ? obj.name : "";
  const args = node.arguments as AstNode[] | undefined;
  return objName === "document" ? (args?.[0] ?? null) : null;
}

/** The argument of `res.send(…)` / `response.send(…)`, or null. */
function responseSendArgument(node: AstNode): AstNode | null {
  const callee = node.callee as AstNode | undefined;
  if (callee?.type !== "MemberExpression") return null;
  const obj = callee.object as AstNode | undefined;
  const objName = obj?.type === "Identifier" ? obj.name : "";
  const property = callee["property"] as AstNode | undefined;
  if ((objName === "res" || objName === "response") && property?.name === "send") {
    const args = node.arguments as AstNode[] | undefined;
    return args?.[0] ?? null;
  }
  return null;
}

/** The argument a DOM/response sink would echo back, or null when the node is not one of those sinks. */
function xssSinkArgument(node: AstNode): AstNode | null {
  if (node.type === "AssignmentExpression") return innerHtmlAssignment(node);
  if (node.type !== "CallExpression") return null;
  return documentWriteArgument(node) ?? responseSendArgument(node);
}

// Detect XSS via innerHTML, document.write, res.send with unsanitized user input
export async function detectXSS(content: string): Promise<{ line: number; column: number } | null> {
  return await detectFirst(content, (node) => {
    const target = xssSinkArgument(node);
    if (target === null) return false;
    // Unsafe when the echoed value is built from fragments, or is a variable.
    return isDynamicString(target) || target.type === "Identifier";
  });
}

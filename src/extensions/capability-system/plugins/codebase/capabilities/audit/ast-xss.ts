/** XSS detector. */

import { detectFirst, isDynamicString } from "./ast-helpers.js";

/** The right-hand side of an `x.innerHTML = …` assignment, or null. */
function innerHtmlAssignment(node: any): any {
  if (node.type !== "AssignmentExpression") return null;
  const prop = node.left?.type === "MemberExpression" ? node.left.property : null;
  return prop?.type === "Identifier" && prop.name === "innerHTML" ? node.right : null;
}

/** The argument of `document.write(…)`, or null for any other write. */
function documentWriteArgument(node: any): any {
  const callee = node.callee;
  if (callee.type !== "MemberExpression") return null;
  if (callee.property?.type !== "Identifier" || callee.property.name !== "write") return null;
  const obj = callee.object?.type === "Identifier" ? callee.object.name : "";
  return obj === "document" ? node.arguments[0] : null;
}

/** The argument of `res.send(…)` / `response.send(…)`, or null. */
function responseSendArgument(node: any): any {
  const callee = node.callee;
  if (callee.type !== "MemberExpression") return null;
  const objName = callee.object?.type === "Identifier" ? callee.object.name : "";
  if ((objName === "res" || objName === "response") && callee.property?.name === "send") {
    return node.arguments[0];
  }
  return null;
}

/** The argument a DOM/response sink would echo back, or null when the node is not one of those sinks. */
function xssSinkArgument(node: any): any {
  if (node.type === "AssignmentExpression") return innerHtmlAssignment(node);
  if (node.type !== "CallExpression") return null;
  return documentWriteArgument(node) ?? responseSendArgument(node);
}

// Detect XSS via innerHTML, document.write, res.send with unsanitized user input
export async function detectXSS(content: string): Promise<{ line: number; column: number } | null> {
  return detectFirst(content, (node) => {
    const target = xssSinkArgument(node);
    if (!target) return false;
    // Unsafe when the echoed value is built from fragments, or is a variable.
    return isDynamicString(target) || target.type === "Identifier";
  });
}

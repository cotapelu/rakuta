/**
 * codebase.complexity AST walker and decision counting.
 *
 * Extracted from complexity.ts to satisfy quality gate
 * (max-lines-per-function: 20, max-depth: 3).
 */

type AnyNode = {
  type?: string;
  body?: AnyNode;
  operator?: string;
  cases?: AnyNode[];
  [key: string]: unknown;
};

export function walk(node: unknown, visitor: (n: AnyNode, parent?: AnyNode) => void, parent?: AnyNode): void {
  if (!node || typeof node !== "object") return;
  visitor(node as AnyNode, parent);
  walkChildren(node as AnyNode, visitor);
}

function walkChildren(obj: AnyNode, visitor: (n: AnyNode, parent?: AnyNode) => void): void {
  for (const key of Object.keys(obj)) {
    const child = obj[key];
    if (!child || typeof child !== "object") continue;
    if (Array.isArray(child)) {
      for (const entry of child) walk(entry as AnyNode, visitor);
    } else {
      walk(child as AnyNode, visitor);
    }
  }
}

const DECISION_HANDLERS: Record<string, (node: AnyNode) => number> = {
  IfStatement: () => 1,
  ConditionalExpression: () => 1,
  SwitchStatement: (n: AnyNode) => Math.max(0, (((n as AnyNode)["cases"] as AnyNode[]) ?? []).length - 1),
  ForStatement: () => 1,
  WhileStatement: () => 1,
  DoWhileStatement: () => 1,
  LogicalExpression: (n: AnyNode) => {
    const op = (n as AnyNode).operator;
    return op === "&&" || op === "||" ? 1 : 0;
  },
  CatchClause: () => 1,
  FunctionExpression: handleFunctionDecision,
  ArrowFunctionExpression: handleFunctionDecision,
  FunctionDeclaration: handleFunctionDecision,
};

function handleFunctionDecision(node: AnyNode): number {
  const body = node.body;
  if (body) return countDecisions(body);
  return 0;
}

export function countForNode(node: AnyNode): number {
  const handler = DECISION_HANDLERS[node.type as string];
  return handler ? handler(node) : 0;
}

export function countDecisions(node: AnyNode): number {
  let count = 0;
  walk(node, (n: AnyNode) => {
    count += countForNode(n);
  });
  return count;
}

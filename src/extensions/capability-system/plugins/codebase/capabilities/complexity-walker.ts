/**
 * codebase.complexity AST walker and decision counting.
 *
 * Extracted from complexity.ts to satisfy quality gate
 * (max-lines-per-function: 20, max-depth: 3).
 */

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

const DECISION_HANDLERS: Record<string, (node: any) => number> = {
  IfStatement: () => 1,
  ConditionalExpression: () => 1,
  SwitchStatement: (n: any) => Math.max(0, n.cases.length - 1),
  ForStatement: () => 1,
  WhileStatement: () => 1,
  DoWhileStatement: () => 1,
  LogicalExpression: (n: any) => (n.operator === "&&" || n.operator === "||") ? 1 : 0,
  CatchClause: () => 1,
  FunctionExpression: handleFunctionDecision,
  ArrowFunctionExpression: handleFunctionDecision,
  FunctionDeclaration: handleFunctionDecision,
};

function handleFunctionDecision(node: any): number {
  if (node.body) return countDecisions(node.body);
  return 0;
}

export function countForNode(node: any): number {
  const handler = DECISION_HANDLERS[node.type];
  return handler ? handler(node) : 0;
}

export function countDecisions(node: any): number {
  let count = 0;
  walk(node, (n: any) => {
    count += countForNode(n);
  });
  return count;
}

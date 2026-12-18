/**
 * codebase.complexity Halstead metrics collection and computation.
 *
 * Extracted from complexity.ts to satisfy quality gate
 * (max-lines-per-function: 20, max-depth: 3).
 */

import { type HalsteadCounts, HALSTEAD_OPERATORS, HALSTEAD_KEYWORDS, HALSTEAD_BUGS_DIVISOR, MI_BASE, MI_LOG_VOLUME_COEF, MI_CYCLOMATIC_COEF, MI_LOC_COEF } from "./complexity-core.js";

export function addOperator(counts: HalsteadCounts, op: string) {
  if (HALSTEAD_OPERATORS.includes(op) || HALSTEAD_KEYWORDS.includes(op)) {
    counts.operators.set(op, (counts.operators.get(op) || 0) + 1);
  }
}

export function addOperand(counts: HalsteadCounts, operand: string) {
  if (operand && !["true", "false", "null", "undefined"].includes(operand)) {
    counts.operands.set(operand, (counts.operands.get(operand) || 0) + 1);
  }
}

export function handleCallExpression(node: any, counts: HalsteadCounts) {
  if (node.callee.type === "Identifier") {
    addOperand(counts, node.callee.name);
  } else if (node.callee.type === "MemberExpression") {
    if (node.callee.property.type === "Identifier") {
      addOperand(counts, node.callee.property.name);
    }
  }
  node.arguments?.forEach((arg: any) => {
    if (arg.type === "Identifier") addOperand(counts, arg.name);
  });
}

export function handleVariableDeclarator(node: any, counts: HalsteadCounts) {
  if (node.id.type === "Identifier") {
    addOperand(counts, node.id.name);
  }
}

export function handleMemberExpression(node: any, counts: HalsteadCounts) {
  if (node.property.type === "Identifier") {
    addOperand(counts, node.property.name);
  }
}

export function handleLiteral(node: any, counts: HalsteadCounts) {
  const val = node.value !== undefined ? String(node.value) : "<template>";
  addOperand(counts, val);
}

export function halsteadHandlers(): Map<string, (node: any, counts: HalsteadCounts) => void> {
  return new Map([
    ["CallExpression", (node, c) => handleCallExpression(node, c)],
    ["VariableDeclarator", (node, c) => handleVariableDeclarator(node, c)],
    ["MemberExpression", (node, c) => handleMemberExpression(node, c)],
  ]);
}

export function visitHalstead(node: any, counts: HalsteadCounts) {
  if (node.operator) addOperator(counts, node.operator);
  if (node.left && node.left.type === "Identifier") addOperand(counts, node.left.name);
  if (node.right && node.right.type === "Identifier") addOperand(counts, node.right.name);

  if (node.type === "Literal" || node.type === "TemplateLiteral") {
    handleLiteral(node, counts);
    return;
  }
  halsteadHandlers().get(node.type)?.(node, counts);
}

export function collectHalstead(node: any, counts: HalsteadCounts) {
  // Import walker inline to avoid circular dep
  function walk(n: any, visitor: (n: any, parent?: any) => void, parent?: any) {
    if (!n || typeof n !== "object") return;
    visitor(n, parent);
    for (const key in n) {
      if (n[key] && typeof n[key] === "object") {
        if (Array.isArray(n[key])) {
          n[key].forEach((child: any) => walk(child, visitor, n));
        } else {
          walk(n[key], visitor, n);
        }
      }
    }
  }
  walk(node, (n) => visitHalstead(n, counts));
}

export function computeHalstead(counts: HalsteadCounts): any {
  const n1 = counts.operators.size;
  const n2 = counts.operands.size;
  let N1 = 0, N2 = 0;
  counts.operators.forEach((v) => (N1 += v));
  counts.operands.forEach((v) => (N2 += v));

  const vocabulary = n1 + n2;
  const length = N1 + N2;
  const volume = length * Math.log2(vocabulary) || 0;
  const difficulty = (n1 / 2) * (N2 / n2) || 0;
  const effort = difficulty * volume;
  const bugs = volume / HALSTEAD_BUGS_DIVISOR;

  return { n1, n2, N1, N2, vocabulary, length, volume, difficulty, effort, bugs };
}

export function computeMaintainabilityIndex(volume: number, cyclomatic: number, lines: number): number {
  const lnVolume = Math.log(volume) || 0;
  const lnLoc = Math.log(lines) || 0;
  const raw = MI_BASE - MI_LOG_VOLUME_COEF * lnVolume - MI_CYCLOMATIC_COEF * cyclomatic - MI_LOC_COEF * lnLoc;
  return Math.max(0, Math.min(100, raw));
}

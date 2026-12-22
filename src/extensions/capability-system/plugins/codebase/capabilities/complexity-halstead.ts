/**
 * codebase.complexity Halstead metrics collection and computation.
 *
 * Extracted from complexity.ts to satisfy quality gate
 * (max-lines-per-function: 20, max-depth: 3).
 */

function toStringSafe(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value)
}

import type { AstNode } from "./analyze-ast-handlers.ts";
import { type HalsteadCounts, HALSTEAD_OPERATORS, HALSTEAD_KEYWORDS, HALSTEAD_BUGS_DIVISOR, MI_BASE, MI_LOG_VOLUME_COEF, MI_CYCLOMATIC_COEF, MI_LOC_COEF } from "./complexity-core.js";

export function addOperator(counts: HalsteadCounts, op: string): void {
  if (HALSTEAD_OPERATORS.includes(op) || HALSTEAD_KEYWORDS.includes(op)) {
    counts.operators.set(op, (counts.operators.get(op) ?? 0) + 1);
  }
}

export function addOperand(counts: HalsteadCounts, operand: string): void {
  if (operand && !["true", "false", "null", "undefined"].includes(operand)) {
    counts.operands.set(operand, (counts.operands.get(operand) ?? 0) + 1);
  }
}

function addCallExpressionOperands(node: AstNode, counts: HalsteadCounts): void {
  const callee = node.callee as AstNode | undefined;
  addCallExpressionCallee(callee, counts);
  for (const arg of node.arguments ?? []) {
    const argument = arg as AstNode;
    if (isIdentifierNode(argument)) {
      addOperand(counts, argument.name);
    }
  }
}

function addCallExpressionCallee(callee: AstNode | undefined, counts: HalsteadCounts): void {
  if (callee?.type === "Identifier" && typeof callee.name === "string") {
    addOperand(counts, callee.name);
    return;
  }
  if (callee?.type === "MemberExpression") {
    const property = callee.property as AstNode | undefined;
    if (property?.type === "Identifier" && typeof property.name === "string") {
      addOperand(counts, property.name);
    }
  }
}

function isIdentifierNode(node: AstNode | undefined): node is AstNode & { name: string } {
  return node?.type === "Identifier" && typeof (node as AnyNode).name === "string";
}

export function handleCallExpression(node: AstNode, counts: HalsteadCounts): void {
  addCallExpressionOperands(node, counts);
}

export function handleVariableDeclarator(node: AstNode, counts: HalsteadCounts): void {
  const id = node.id as AstNode | undefined;
  if (id?.type === "Identifier" && typeof id.name === "string") {
    addOperand(counts, id.name);
  }
}

export function handleMemberExpression(node: AstNode, counts: HalsteadCounts): void {
  const property = node.property as AstNode | undefined;
  if (property?.type === "Identifier" && typeof property.name === "string") {
    addOperand(counts, property.name);
  }
}

export function handleLiteral(node: AstNode, counts: HalsteadCounts): void {
  const val = node.value !== undefined ? toStringSafe(node.value) : "<template>";
  addOperand(counts, val);
}

export function halsteadHandlers(): Map<string, (node: AstNode, counts: HalsteadCounts) => void> {
  return new Map([
    ["CallExpression", (node, c) => handleCallExpression(node, c)],
    ["VariableDeclarator", (node, c) => handleVariableDeclarator(node, c)],
    ["MemberExpression", (node, c) => handleMemberExpression(node, c)],
  ]);
}

export function visitHalstead(node: AstNode, counts: HalsteadCounts): void {
  const n = node as AnyNode;
  const op = n.operator;
  if (typeof op === "string") addOperator(counts, op);
  const left = n.left;
  if (left?.type === "Identifier" && typeof left.name === "string") {
    addOperand(counts, left.name);
  }
  const right = n.right;
  if (right?.type === "Identifier" && typeof right.name === "string") {
    addOperand(counts, right.name);
  }

  const type = n.type;
  if (type === "Literal" || type === "TemplateLiteral") {
    handleLiteral(node, counts);
    return;
  }
  if (type) {
    halsteadHandlers().get(type)?.(node, counts);
  }
}

function walk(n: AstNode, visitor: (n: AstNode) => void): void {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- n nullish guard intentional
  if (!n || typeof n !== "object") return;
  visitor(n);
  walkChildren(n as AnyNode, visitor);
}

function walkChildren(obj: AnyNode, visitor: (n: AstNode) => void): void {
  for (const key of Object.keys(obj)) {
    const child = obj[key];
    if (child && typeof child === "object") {
      walkAstOrArray(child as AstNode | AstNode[], visitor);
    }
  }
}

function walkAstOrArray(node: AstNode | AstNode[], visitor: (n: AstNode) => void): void {
  if (Array.isArray(node)) {
    for (const entry of node) walk(entry, visitor);
  } else {
    walk(node, visitor);
  }
}

export function collectHalstead(node: AstNode, counts: HalsteadCounts): void {
  walk(node, (n) => visitHalstead(n, counts));
}

export function computeHalstead(counts: HalsteadCounts): { n1: number; n2: number; N1: number; N2: number; vocabulary: number; length: number; volume: number; difficulty: number; effort: number; bugs: number } {
  const n1 = counts.operators.size;
  const n2 = counts.operands.size;
  let N1 = 0;
  let N2 = 0;
  for (const v of counts.operators.values()) N1 += v;
  for (const v of counts.operands.values()) N2 += v;

  const vocabulary = n1 + n2;
  const length = N1 + N2;
  const volume = length * Math.log2(vocabulary);
  const difficulty = (n1 / 2) * (N2 / n2);
  const effort = difficulty * volume;
  const bugs = volume / HALSTEAD_BUGS_DIVISOR;

  return { n1, n2, N1, N2, vocabulary, length, volume, difficulty, effort, bugs };
}

export function computeMaintainabilityIndex(volume: number, cyclomatic: number, lines: number): number {
  const lnVolume = Math.log(volume);
  const lnLoc = Math.log(lines);
  const raw = MI_BASE - MI_LOG_VOLUME_COEF * lnVolume - MI_CYCLOMATIC_COEF * cyclomatic - MI_LOC_COEF * lnLoc;
  return Math.max(0, Math.min(100, raw));
}

type AnyNode = {
  operator?: string;
  left?: AnyNode;
  right?: AnyNode;
  type?: string;
  value?: unknown;
  callee?: AnyNode;
  arguments?: AnyNode[];
  property?: AnyNode;
  id?: AnyNode;
  name?: string;
  async?: boolean;
  cases?: AnyNode[];
  [key: string]: unknown;
};

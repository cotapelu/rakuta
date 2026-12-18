/**
 * Quality Budget measurement library (Gate 5 support).
 *
 * Measures, per function: source line span and cyclomatic complexity, using
 * the TypeScript compiler API — a real dependency of this package. The old
 * implementation shelled out to `npx eslint`, which cannot run in this
 * toolchain (`vp lint` is Oxlint-based and Oxlint does not implement the
 * `complexity`/`max-lines-per-function` rules), so the gate either crashed on
 * empty output or — worse — would have reported "0 violations" that meant
 * "0 rules". Measuring directly removes that class of false assurance
 * (FULL.md §28.1: a verdict must be exit code or parsed structure, never
 * substring match on tool output).
 *
 * Pure functions only — no filesystem, no process spawning — so the gate's
 * verdict can be unit-tested, including planted violations (positive control).
 */

import ts from 'typescript';

/** Business-logic functions must stay within this many lines (FULL.md §7). */
export const FUNCTION_LINE_LIMIT = 25;
/** Cyclomatic complexity ceiling (FULL.md §7). */
export const COMPLEXITY_LIMIT = 10;

/** One measured function. */
export interface FunctionMetric {
  file: string;
  name: string;
  line: number;
  /** Inclusive line span of the function node. */
  lines: number;
  /** Cyclomatic complexity: 1 + number of decision points. */
  complexity: number;
}

function functionName(node: ts.Node, sourceFile: ts.SourceFile): string {
  const fn = node as ts.SignatureDeclaration;
  const simpleName = simpleFunctionName(fn);
  if (simpleName) return simpleName;
  const parentName = parentVariableName(node);
  if (parentName) return parentName;
  return '<anonymous@' + (sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1) + '>';
}

function simpleFunctionName(fn: ts.SignatureDeclaration): string | null {
  if (fn.name && ts.isIdentifier(fn.name)) return fn.name.text;
  if (fn.name && ts.isStringLiteralLike(fn.name)) return fn.name.text;
  return null;
}

function parentVariableName(node: ts.Node): string | null {
  const parent = node.parent;
  if (!parent) return null;
  if (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent)) {
    if (ts.isIdentifier(parent.name)) return parent.name.text;
  }
  if (ts.isPropertyDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  if (ts.isBinaryExpression(parent) && ts.isIdentifier(parent.left)) return parent.left.text;
  return null;
}

function isFunctionLike(node: ts.Node): boolean {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isGetAccessor(node) ||
    ts.isSetAccessor(node)
  );
}

/** Decision points that add one to cyclomatic complexity. */
function decisionPoints(fn: ts.Node): number {
  let points = 1;
  const visit = (node: ts.Node): void => {
    if (isDecisionStatement(node)) points += 1;
    if (isLogicalBinaryExpression(node)) points += 1;
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(fn, visit);
  return points;
}

function isDecisionStatement(node: ts.Node): boolean {
  return (
    ts.isIfStatement(node) ||
    ts.isForStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isWhileStatement(node) ||
    ts.isDoStatement(node) ||
    ts.isCatchClause(node) ||
    ts.isConditionalExpression(node) ||
    ts.isCaseClause(node)
  );
}

function isLogicalBinaryExpression(node: ts.Node): boolean {
  if (!ts.isBinaryExpression(node)) return false;
  const kind = node.operatorToken.kind;
  return (
    kind === ts.SyntaxKind.AmpersandAmpersandToken ||
    kind === ts.SyntaxKind.BarBarToken ||
    kind === ts.SyntaxKind.QuestionQuestionToken
  );
}

function collectMetrics(sourceFile: ts.SourceFile, filePath: string): FunctionMetric[] {
  const metrics: FunctionMetric[] = [];
  const visit = (node: ts.Node): void => {
    if (isFunctionLike(node)) {
      const start = sourceFile.getLineAndCharacterOfPosition(node.getStart());
      const end = sourceFile.getLineAndCharacterOfPosition(node.getEnd());
      const fnName = functionName(node, sourceFile);
      metrics.push({
        file: filePath,
        name: fnName,
        line: start.line + 1,
        lines: end.line - start.line + 1,
        complexity: decisionPoints(node),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return metrics;
}

/** Measures every function-like node in one source file. */
export function analyzeSource(filePath: string, content: string): FunctionMetric[] {
  const sourceFile = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.Latest,
    /* setParentNodes */ true,
    filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  return collectMetrics(sourceFile, filePath);
}

/** Measures a set of in-memory files (path -> content). */
export function analyzeFiles(files: Map<string, string>): FunctionMetric[] {
  const metrics: FunctionMetric[] = [];
  for (const [path, content] of files) {
    metrics.push(...analyzeSource(path, content));
  }
  return metrics;
}

/** The functions that violate the budget ceilings. */
export function violations(metrics: FunctionMetric[]): FunctionMetric[] {
  return metrics.filter((m) => m.lines > FUNCTION_LINE_LIMIT || m.complexity > COMPLEXITY_LIMIT);
}
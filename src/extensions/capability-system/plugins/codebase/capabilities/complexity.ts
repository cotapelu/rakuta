#!/usr/bin/env node
/**
 * codebase.complexity capability
 *
 * Computes code complexity metrics: cyclomatic complexity, Halstead metrics,
 * maintainability index, and other quality indicators for a file.
 */

import { Type } from "typebox";
import { promises as fs } from "fs";
import { join } from "path";
// import { fileURLToPath } from "url"; // unused
import { parseInWorker } from "./parser-worker.js";


// __filename unused

// Halstead metrics constants (industry approximations)
const HALSTEAD_BUGS_DIVISOR = 3000;
const BUGS_DECIMAL_PLACES = 3;
const VOLUME_DECIMAL_PLACES = 0;
// Maintainability Index constants
const MI_BASE = 171;
const MI_LOG_VOLUME_COEF = 5.2;
const MI_CYCLOMATIC_COEF = 0.23;
const MI_LOC_COEF = 16.2;
const MI_MIN = 0;
const MI_MAX = 100;

// Simple walker
function walk(node: any, visitor: (n: any, parent?: any) => void, parent?: any) {
  if (!node || typeof node !== 'object') return;
  visitor(node, parent);
  for (const key in node) {
    if (node[key] && typeof node[key] === 'object') {
      if (Array.isArray(node[key])) {
        node[key].forEach((child: any) => walk(child, visitor, node));
      } else {
        walk(node[key], visitor, node);
      }
    }
  }
}

// Count decision points for cyclomatic complexity
function handleFunctionDecision(node: any): number {
  if (node.body) {
    return countDecisions(node.body);
  }
  return 0;
}

const DECISION_HANDLERS: Record<string, (node: any) => number> = {
  IfStatement: () => 1,
  ConditionalExpression: () => 1,
  SwitchStatement: (n: any) => Math.max(0, n.cases.length - 1),
  ForStatement: () => 1,
  WhileStatement: () => 1,
  DoWhileStatement: () => 1,
  LogicalExpression: (n: any) => (n.operator === '&&' || n.operator === '||') ? 1 : 0,
  CatchClause: () => 1,
  FunctionExpression: handleFunctionDecision,
  ArrowFunctionExpression: handleFunctionDecision,
  FunctionDeclaration: handleFunctionDecision,
};

function countForNode(node: any): number {
  const handler = DECISION_HANDLERS[node.type];
  return handler ? handler(node) : 0;
}

function countDecisions(node: any): number {
  let count = 0;
  walk(node, (n: any) => {
    count += countForNode(n);
  });
  return count;
}

// Collect operators and operands for Halstead metrics
const HALSTEAD_OPERATORS = ['=', '==', '===', '!=', '!==', '<', '>', '<=', '>=', '+', '-', '*', '/', '%', '&', '|', '^', '&&', '||', '!', '??', '?:', '=>', '...', '++', '--', '<<', '>>', '>>>'];
const HALSTEAD_KEYWORDS = ['if', 'else', 'switch', 'case', 'default', 'for', 'while', 'do', 'break', 'continue', 'return', 'throw', 'try', 'catch', 'finally', 'function', 'class', 'var', 'let', 'const', 'new', 'this', 'super', 'typeof', 'instanceof', 'void', 'delete', 'in', 'of', 'as', 'from', 'export', 'import', 'default', 'extends', 'implements', 'interface', 'type', 'enum', 'public', 'private', 'protected', 'static', 'readonly', 'abstract', 'async', 'await'];

interface HalsteadCounts {
  operators: Map<string, number>;
  operands: Map<string, number>;
}

function addOperator(counts: HalsteadCounts, op: string) {
  if (HALSTEAD_OPERATORS.includes(op) || HALSTEAD_KEYWORDS.includes(op)) {
    counts.operators.set(op, (counts.operators.get(op) || 0) + 1);
  }
}

function addOperand(counts: HalsteadCounts, operand: string) {
  if (operand && !['true', 'false', 'null', 'undefined'].includes(operand)) {
    counts.operands.set(operand, (counts.operands.get(operand) || 0) + 1);
  }
}

function handleCallExpression(node: any, counts: HalsteadCounts) {
  if (node.callee.type === 'Identifier') {
    addOperand(counts, node.callee.name);
  } else if (node.callee.type === 'MemberExpression') {
    if (node.callee.property.type === 'Identifier') {
      addOperand(counts, node.callee.property.name);
    }
  }
  node.arguments?.forEach((arg: any) => {
    if (arg.type === 'Identifier') addOperand(counts, arg.name);
  });
}

function handleVariableDeclarator(node: any, counts: HalsteadCounts) {
  if (node.id.type === 'Identifier') {
    addOperand(counts, node.id.name);
  }
}

function handleMemberExpression(node: any, counts: HalsteadCounts) {
  if (node.property.type === 'Identifier') {
    addOperand(counts, node.property.name);
  }
}

function handleLiteral(node: any, counts: HalsteadCounts) {
  const val = node.value !== undefined ? String(node.value) : '<template>';
  addOperand(counts, val);
}

/** Node shapes that carry Halstead operators/operands, and their handlers. */
function halsteadHandlers(): Map<string, (node: any, counts: HalsteadCounts) => void> {
  return new Map<string, (node: any, counts: HalsteadCounts) => void>([
    ['CallExpression', (node, c) => handleCallExpression(node, c)],
    ['VariableDeclarator', (node, c) => handleVariableDeclarator(node, c)],
    ['MemberExpression', (node, c) => handleMemberExpression(node, c)],
  ]);
}

function visitHalstead(node: any, counts: HalsteadCounts) {
  // Operators
  if (node.operator) addOperator(counts, node.operator);
  if (node.left && node.left.type === 'Identifier') addOperand(counts, node.left.name);
  if (node.right && node.right.type === 'Identifier') addOperand(counts, node.right.name);

  // Node-specific constructs. `handleLiteral` covers both literal forms.
  if (node.type === 'Literal' || node.type === 'TemplateLiteral') {
    handleLiteral(node, counts);
    return;
  }
  halsteadHandlers().get(node.type)?.(node, counts);
}

function collectHalstead(node: any, counts: HalsteadCounts) {
  walk(node, (n) => visitHalstead(n, counts));
}

// Halstead metrics calculations
function computeHalstead(counts: HalsteadCounts): any {
  const n1 = counts.operators.size;
  const n2 = counts.operands.size;
  let N1 = 0, N2 = 0;
  counts.operators.forEach(v => N1 += v);
  counts.operands.forEach(v => N2 += v);

  const vocabulary = n1 + n2;
  const length = N1 + N2;
  const volume = length * Math.log2(vocabulary) || 0;
  const difficulty = (n1 / 2) * (N2 / n2) || 0;
  const effort = difficulty * volume;
  const bugs = volume / HALSTEAD_BUGS_DIVISOR; // industry approximation

  return { n1, n2, N1, N2, vocabulary, length, volume, difficulty, effort, bugs };
}

// Maintainability Index (MI) calculation
// Original MI = 171 - 5.2 * ln(volume) - 0.23 * cyclomatic - 16.2 * ln(loc)
// We'll use simplified version per maintainability
function computeMaintainabilityIndex(volume: number, cyclomatic: number, lines: number): number {
  const lnVolume = Math.log(volume) || 0;
  const lnLoc = Math.log(lines) || 0;
  const raw = MI_BASE - MI_LOG_VOLUME_COEF * lnVolume - MI_CYCLOMATIC_COEF * cyclomatic - MI_LOC_COEF * lnLoc;
  // Clamp to 0-100 range
  return Math.max(MI_MIN, Math.min(MI_MAX, raw));
}

interface ComplexityResult {
  file: string;
  exists: boolean;
  language: "ts" | "tsx" | "js" | "jsx" | "unknown";
  lines: number;
  functions: number;
  cyclomatic: number;
  halstead: {
    volume: number;
    difficulty: number;
    effort: number;
    bugs: number;
  };
  maintainability: number;
  error?: string;
}

export const schema = Type.Object({
  file: Type.String({ description: "File path to analyze (relative to cwd)" })
});

// Off-thread: a syntax error or a very large file must not stall the event
// loop (and the TUI with it) while the parser runs on it.
async function parseAST(content: string): Promise<any> {
  return parseInWorker(content);
}

function countFunctionsAndCyclomatic(ast: any): { functions: number; cyclomatic: number } {
  let functions = 0;
  let cyclomatic = 0;
  walk(ast, (node: any) => {
    if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
      functions++;
      cyclomatic++;
      if (node.body) {
        cyclomatic += countDecisions(node.body);
      }
    }
  });
  return { functions, cyclomatic };
}

/** The Halstead fields the report carries, from the computed metrics. */
function reportHalstead(h: { volume: number; difficulty: number; effort: number; bugs: number }) {
  return { volume: h.volume, difficulty: h.difficulty, effort: h.effort, bugs: h.bugs };
}

function analyzeComplexity(file: string, language: "ts" | "tsx" | "js" | "jsx" | "unknown", lines: number, ast: any): ComplexityResult {
  const { functions, cyclomatic } = countFunctionsAndCyclomatic(ast);
  const halsteadCounts: HalsteadCounts = { operators: new Map(), operands: new Map() };
  collectHalstead(ast, halsteadCounts);
  const halstead = computeHalstead(halsteadCounts);
  const maintainability = computeMaintainabilityIndex(halstead.volume, cyclomatic, lines);
  return {
    file,
    exists: true,
    language,
    lines,
    functions,
    cyclomatic,
    halstead: reportHalstead(halstead),
    maintainability: Math.round(maintainability * 10) / 10
  };
}

/** The file's text, line count and language, or the not-found envelope. */
async function loadAnalysisInput(
  cwd: string,
  requested: string,
): Promise<{ content: string; lines: number; language: AnalysisLanguage } | { error: any }> {
  const filePath = join(cwd, requested);
  try { await fs.access(filePath); } catch {
    return {
      error: {
        content: [{ type: "text" as const, text: `File not found: ${requested}` }],
        isError: true,
        details: { file: requested, exists: false },
      },
    };
  }
  const content = await fs.readFile(filePath, "utf-8");
  return { content, lines: content.split('\n').length, language: detectLanguage(requested) };
}

export async function execute(params: { file: string }, ctx: any): Promise<any> {
  const input = await loadAnalysisInput(ctx.cwd || process.cwd(), params.file);
  if ('error' in input) return input.error;

  let ast;
  try {
    ast = await parseAST(input.content);
  } catch (err: any) {
    return { content: [{ type: "text" as const, text: `Parse error: ${err.message}` }], isError: true, details: { file: params.file, error: err.message } };
  }

  const result = analyzeComplexity(params.file, input.language, input.lines, ast);
  return { content: [{ type: "text" as const, text: formatOutput(result) }], isError: false, details: result };
}

/** The language a file is analysed as. */
type AnalysisLanguage = "ts" | "tsx" | "js" | "jsx" | "unknown";

function detectLanguage(filename: string): AnalysisLanguage {
  if (filename.endsWith('.tsx')) return 'tsx';
  if (filename.endsWith('.ts')) return 'ts';
  if (filename.endsWith('.jsx')) return 'jsx';
  if (filename.endsWith('.js')) return 'js';
  return 'unknown';
}

function formatOutput(r: ComplexityResult): string {
  return `
📄 File: ${r.file}
📏 Lines: ${r.lines}
🔤 Language: ${r.language}
📦 Functions: ${r.functions}

🌀 Cyclomatic Complexity: ${r.cyclomatic} (${complexityRating(r.cyclomatic)})

📊 Halstead Metrics:
   Volume: ${r.halstead.volume.toFixed(VOLUME_DECIMAL_PLACES)}
   Difficulty: ${r.halstead.difficulty.toFixed(VOLUME_DECIMAL_PLACES)}
   Effort: ${r.halstead.effort.toFixed(VOLUME_DECIMAL_PLACES)}
   Estimated Bugs: ${r.halstead.bugs.toFixed(BUGS_DECIMAL_PLACES)}

🛠️ Maintainability Index: ${r.maintainability} (${miRating(r.maintainability)})
`.trim();
}

export function complexityRating(cc: number): string {
  if (cc <= COMPLEXITY_LOW) return 'Low (simple)';
  if (cc <= COMPLEXITY_MODERATE) return 'Moderate';
  if (cc <= COMPLEXITY_HIGH) return 'High (complex)';
  return 'Very High (risky)';
}

export function miRating(mi: number): string {
  if (mi >= MI_EXCELLENT) return 'Excellent';
  if (mi >= MI_GOOD) return 'Good';
  if (mi >= MI_FAIR) return 'Fair';
  return 'Poor';
}

const COMPLEXITY_LOW = 10;
const COMPLEXITY_MODERATE = 20;
const COMPLEXITY_HIGH = 50;
const MI_EXCELLENT = 85;
const MI_GOOD = 65;
const MI_FAIR = 40;

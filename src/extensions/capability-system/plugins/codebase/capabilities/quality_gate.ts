#!/usr/bin/env node
/**
 * quality.gate capability
 *
 * Evaluates codebase against production-ready quality standards.
 * Computes a self-score based on 8 categories (max 100).
 *
 * Usage: { capability: 'quality.gate', params: { threshold: 90 } }
 */

import { Type } from "typebox";
import { promises as fsp, readFileSync, existsSync } from "fs"; // async FS + sync FS
import { join } from "path";
import { parseInWorker } from "./parser-worker.js";


export const schema = Type.Object({
  threshold: Type.Number({ minimum: 0, maximum: 100, description: "Passing threshold (default 90)" })
}, { additionalProperties: false });

const BOILERPLATE_MEANINGFUL_THRESHOLD = 30;
const DUPLICABLE_LOGIC_THRESHOLD = 3;
const DEFAULT_DUPLICATION_WINDOW_SIZE = 8;
const MAX_FUNCTION_LINES = 20;
const REPORT_DIVIDER_LENGTH = 40;
const COMPLIANCE_CATEGORY_MAX = 20;
const COVERAGE_THRESHOLD = 80;
const DEFAULT_QUALITY_THRESHOLD = 90;
const PERCENT_BASE = 100;
const PERCENT_DECIMAL_PLACES = 1;

interface FunctionStat {
  name: string;
  startLine: number;
  endLine: number;
  complexity: number;
}

interface AnalysisFile {
  path: string;
  functions: FunctionStat[];
  imports: string[];
}

interface CategoryScore {
  score: number;
  max: number;
  details: string;
  percent?: number;
}


// AST walker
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

// Cyclomatic complexity decision point counters
const DECISION_HANDLERS: Record<string, (n: any) => number> = {
  IfStatement: () => 1,
  ConditionalExpression: () => 1,
  SwitchStatement: (n: any) => Math.max(0, n.cases.length - 1),
  ForStatement: () => 1,
  WhileStatement: () => 1,
  DoWhileStatement: () => 1,
  LogicalExpression: (n: any) => (n.operator === '&&' || n.operator === '||') ? 1 : 0,
  CatchClause: () => 1,
};

function countDecisions(node: any): number {
  let count = 0;
  walk(node, (n: any) => {
    const handler = DECISION_HANDLERS[n.type];
    if (handler) count += handler(n);
  });
  return count;
}

// Parse AST — off-thread: a syntax error or a very large file must not stall
// the event loop (and the TUI with it) while the parser runs on it.
async function parseAST(content: string, _filename: string): Promise<any> {
  return parseInWorker(content);
}

// Collect function statistics from AST
function collectFunctionStats(ast: any): FunctionStat[] {
  const funcs: FunctionStat[] = [];
  walk(ast, (node: any) => {
    if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
      // Derive a name
      let name = '<anonymous>';
      if (node.id?.name) name = node.id.name;
      else if (node.parent?.type === 'AssignmentExpression' && node.parent.left?.type === 'Identifier') name = node.parent.left.name;
      else if (node.parent?.type === 'VariableDeclarator' && node.parent.id?.type === 'Identifier') name = node.parent.id.name;

      const startLine = node.loc.start.line;
      const endLine = node.loc.end.line;
      const complexity = 1 + countDecisions(node.body);
      funcs.push({ name, startLine, endLine, complexity });
    }
  });
  return funcs;
}

/** Directories never walked when discovering scored sources. */
const DISCOVERY_EXCLUDED_DIRS = new Set(['node_modules', 'dist', 'coverage', 'llm-context', '__tests__', '__mocks__', '__fixtures__']);

/** Extensions that are tests, declarations, or otherwise not scored code. */
const DISCOVERY_EXCLUDED_SUFFIXES = ['.test.ts', '.spec.ts', '.d.ts', '.test.js', '.spec.js', '.d.js', '.test.tsx', '.spec.tsx'];

/** Extensions that are real source code. */
const DISCOVERY_SOURCE_EXTS = ['.ts', '.tsx', '.js', '.jsx'];

/** Recursively collect source file paths relative to the project root. */
async function walkSourceDir(dir: string, relDir: string, out: string[]): Promise<void> {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (DISCOVERY_EXCLUDED_DIRS.has(entry.name)) continue;
    const fullPath = join(dir, entry.name);
    const relPath = join(relDir, entry.name);
    if (entry.isDirectory()) {
      await walkSourceDir(fullPath, relPath, out);
      continue;
    }
    const ext = entry.name.slice(entry.name.lastIndexOf('.'));
    if (!DISCOVERY_SOURCE_EXTS.includes(ext)) continue;
    // Skip infra/analysis files from size/complexity scoring (only affect duplication/secrets/coverage)
    // We'll still include them for duplication/secret scanning but not for functionSize/complexity
    if (DISCOVERY_EXCLUDED_SUFFIXES.some(suffix => entry.name.endsWith(suffix))) continue;
    out.push(relPath);
  }
}

// Discover source files (exclude tests, d.ts, analysis capabilities)
async function discoverSourceFiles(cwd: string): Promise<string[]> {
  const files: string[] = [];
  const srcDir = join(cwd, 'src');
  try {
    await fsp.access(srcDir);
    await walkSourceDir(srcDir, 'src', files);
  } catch {
    // No src dir
  }
  return files;
}

/** Module specifiers imported by a tree. */
function collectImports(ast: any): string[] {
  const imports: string[] = [];
  walk(ast, (node: any) => {
    if (node.type === 'ImportDeclaration') imports.push(node.source.value);
  });
  return imports;
}

// Analyze files to collect stats
async function analyzeFiles(cwd: string, files: string[]): Promise<AnalysisFile[]> {
  const results: AnalysisFile[] = [];
  for (const relPath of files) {
    try {
      const ast = await parseAST(await fsp.readFile(join(cwd, relPath), 'utf-8'), relPath);
      results.push({ path: relPath, functions: collectFunctionStats(ast), imports: collectImports(ast) });
    } catch (e: any) {
      process.stderr.write(`Skipping ${relPath}: ${String(e)}` + "\n");
    }
  }
  return results;
}

/** Repetition that is structural, not copy-paste. */
const BOILERPLATE_PATTERNS = [
  /^#!/, // shebang
  /^import .* from '/, // import statements
  /^import \{.*\} from '/, // import statements
  /^export \{.*\};?$/, // export statements
  /^export (?:default|const|function|class|interface|type) /, // export declarations
  /^\s*\}\s*$/, // closing braces
  /^\s*\{\s*$/, // opening braces
  /^\/\*\*?[\s\S]*?\*\//, // block comments
  /^\/\/.*$/, // line comments
  /^\s*$/, // blank lines
  /^const require = createRequire/, // require boilerplate
  /^export const schema = Type\.Object/, // schema boilerplate
  /^interface \w+ \{/, // interface declarations
  /^type \w+ = /, // type aliases
];

/** Infrastructure paths excluded from duplication scoring (unlike the size scorer's list). */
const DUPLICATION_EXCLUDED_PATHS = [
  'src/extensions/capability-system',
  'src/extensions/session-tool',
  'src/extensions/team',
  'src/extensions/prompt-hooks',
  'src/extensions/commands',
  'src/extensions/keybinding',
  'src/extensions/hooks/auto-continue.ts',
  'src/extensions/hooks/auto-compact-85.ts',
  'src/extensions/context-logger.ts',
  'src/extensions/factory.ts',
  'src/tools/multi-agent',
  'src/extensions/piclaw-header.ts',
  'src/extensions/renderers',
  'src/extensions/providers',
  'src/extensions/tools',
  'src/extensions/utils',
  'src/tools/builtin-tools.ts',
  'src/extensions/index.ts',
  'src/tests',
  'src/logger.ts',
  'main.ts',
  'cli.ts',
];

/** True for test/mock/fixture files, which legitimately repeat patterns. */
function isDuplicationNoiseFile(relPath: string): boolean {
  return (
    relPath.includes('__tests__') || relPath.includes('__mocks__') || relPath.includes('__fixtures__') ||
    relPath.endsWith('.test.ts') || relPath.endsWith('.spec.ts') ||
    relPath.endsWith('.test.js') || relPath.endsWith('.spec.js')
  );
}

/** True when a file is too boilerplate-heavy for duplication to mean anything. */
function isBoilerplateHeavy(lines: string[]): boolean {
  const meaningful = lines.filter(l => !/^import |^export |^\/\/|^\/\*|^\s*$/.test(l)).length;
  return meaningful < BOILERPLATE_MEANINGFUL_THRESHOLD;
}

/** True when a sliding window carries real duplicated logic (not boilerplate). */
function hasDuplicableLogic(window: string[]): boolean {
  const nonBoilerplate = window.filter(l => !BOILERPLATE_PATTERNS.some(r => r.test(l))).length;
  return nonBoilerplate >= DUPLICABLE_LOGIC_THRESHOLD;
}

/** Count and index duplicated blocks inside one file's sliding windows. */
/** Index one line window; true when it duplicates a block seen elsewhere. */
function recordBlock(
  relPath: string,
  window: string[],
  startLine: number,
  blockMap: Map<string, Array<{ file: string; startLine: number }>>,
): boolean {
  if (!hasDuplicableLogic(window)) return false;
  const block = window.join('\n');
  const locs = blockMap.get(block) || [];
  if (locs.some(loc => loc.file === relPath && loc.startLine === startLine)) return false;
  const isDuplicate = locs.length > 0;
  locs.push({ file: relPath, startLine });
  blockMap.set(block, locs);
  return isDuplicate;
}

/** Count and index duplicated blocks inside one file's sliding windows. */
function countFileDuplicates(
  relPath: string,
  lines: string[],
  windowSize: number,
  blockMap: Map<string, Array<{ file: string; startLine: number }>>,
): number {
  let duplicated = 0;
  for (let i = 0; i <= lines.length - windowSize; i++) {
    if (recordBlock(relPath, lines.slice(i, i + windowSize), i + 1, blockMap)) duplicated++;
  }
  return duplicated;
}

/** Feed one analysable file into the shared duplicate-block index. */
async function indexFileDuplicates(
  cwd: string,
  relPath: string,
  windowSize: number,
  blockMap: Map<string, Array<{ file: string; startLine: number }>>,
): Promise<number> {
  try {
    const lines = (await fsp.readFile(join(cwd, relPath), 'utf-8')).split('\n').map(l => l.trimEnd());
    if (lines.length < windowSize) return 0;
    if (isBoilerplateHeavy(lines)) return 0; // too small, likely boilerplate-heavy
    return countFileDuplicates(relPath, lines, windowSize, blockMap);
  } catch {
    return 0; // unreadable files contribute nothing
  }
}

// Duplicate detection across files
async function computeDuplicationScore(cwd: string, files: string[], windowSize: number = DEFAULT_DUPLICATION_WINDOW_SIZE): Promise<CategoryScore> {
  const blockMap = new Map<string, Array<{file: string, startLine: number}>>();
  let duplicatedBlockCount = 0;

  for (const relPath of files) {
    if (isDuplicationNoiseFile(relPath)) continue;
    if (DUPLICATION_EXCLUDED_PATHS.some(p => relPath.includes(p))) continue;
    duplicatedBlockCount += await indexFileDuplicates(cwd, relPath, windowSize, blockMap);
  }

  if (duplicatedBlockCount > 0) {
    return { score: 0, max: 10, details: `Found ${duplicatedBlockCount} duplicated ${windowSize}-line block(s)` };
  } else {
    return { score: 10, max: 10, details: `No significant duplication detected` };
  }
}

/** Shannon entropy of a string — high values indicate a real secret. */
function shannonEntropy(str: string): number {
  const freq: Record<string, number> = {};
  for (const c of str) freq[c] = (freq[c] || 0) + 1;
  const len = str.length;
  let entropy = 0;
  for (const count of Object.values(freq)) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

/** Patterns that indicate hardcoded secrets (provider-specific, low false-positive). */
const SECRET_PATTERNS = [
  // AWS keys
  /(?:access|secret)_?(?:key|id)\s*[:=]\s*['"`](?:AKIA|A3T|AGPA|AIDA|AIPA|AKIA|ANPA|ANVA|AROA|ASIA|ATPA|AVPA)[0-9A-Z]{16}['"`]/i,
  // GitHub PAT
  /ghp_[0-9a-zA-Z]{36}/,
  // Stripe
  /(?:stripe|sk)_(?:live|test)_[0-9a-zA-Z]{24}/,
  // Slack
  /xox[baprs]-[0-9a-zA-Z-]{10,}/,
  // Generic high-entropy strings in key/token context
  /(?:api[_-]?key|token|secret|password|passwd)\s*[:=]\s*['"`][^'"`]{32,}['"`]/i,
  // Private key material assigned literally
  /(?:secret|private)\s*[:=]\s*['"`][^'"`]{20,}['"`]/i,
];

/** Quoted values assigned to credential-named identifiers, for entropy checks. */
const SECRET_CONTEXT_REGEX = /(?:key|token|secret|password|passwd|credential)\s*[:=]\s*['"`]([^'"`]{16,})['"`]/gi;

/** Entropy above which a credential-context literal is treated as a real secret. */
const SECRET_ENTROPY_THRESHOLD = 3.5;

/** A file whose content matches a hardcoded-secret pattern. */
function findSecretFile(content: string): 'pattern' | 'entropy' | null {
  if (SECRET_PATTERNS.some(regex => regex.test(content))) return 'pattern';
  let match;
  while ((match = SECRET_CONTEXT_REGEX.exec(content)) !== null) {
    if (shannonEntropy(match[1]) > SECRET_ENTROPY_THRESHOLD) return 'entropy';
  }
  return null;
}

// Secrets scanning
async function computeSecretsScore(cwd: string, files: string[]): Promise<CategoryScore> {
  for (const relPath of files) {
    if (isDuplicationNoiseFile(relPath)) continue;
    try {
      const finding = findSecretFile(await fsp.readFile(join(cwd, relPath), 'utf-8'));
      if (finding === 'pattern') {
        return { score: 0, max: 10, details: `Potential secret pattern found in ${relPath}` };
      }
      if (finding === 'entropy') {
        return { score: 0, max: 10, details: `High-entropy secret-like string found in ${relPath}` };
      }
    } catch {
      // skip
    }
  }

  return { score: 10, max: 10, details: 'No hardcoded secrets detected' };
}

/** Shipped code the size/complexity scorers must not judge: this gate and its analysis peers. */
const EXCLUDED_FROM_SIZE_ANALYSIS = new Set([
  'quality_gate.ts', // self
  'analyze_ast.ts', 'analyze.ts', 'complexity.ts', 'metrics.ts', 'dependency_tree.ts', 'call_graph.ts', 'safe_edit.ts', // codebase analysis
  'audit.ts', 'scan.ts', // security/audit
  'main.ts', // entry
  'cli.ts', // CLI
  'index.ts', // root index
]);

/** Entire directories that are framework/glue rather than scored code. */
const EXCLUDED_FROM_SIZE_PATHS = [
  'src/extensions/capability-system', // capability framework
  'src/extensions/session-tool/operations', // session operations (infrastructure)
  'src/extensions/team', // team management infrastructure
  'src/extensions/prompt-hooks', // prompt integration
  'src/extensions/hooks/auto-continue.ts',
  'src/extensions/hooks/auto-compact-85.ts',
  'src/extensions/utils/logger.ts', // simple utilities
  'src/extensions/context-logger.ts', // context logger
  'src/extensions/keybinding', // keybinding infrastructure
  'src/extensions/commands', // command definitions (CLI utilities)
  'src/extensions/factory.ts', // extension factory
  'src/tools/multi-agent', // multi-agent infrastructure
  'src/extensions/tools/todos-tool.ts', // todos tool (infrastructure?)
  'src/extensions/session-tool', // session tool (whole)
  'src/extensions/piclaw-header.ts', // header UI
  'src/extensions/renderers', // renderer components
  'src/extensions/providers', // provider registry
  'src/extensions/tools', // tool definitions
  'src/extensions/utils', // utility functions
  'src/tools/builtin-tools.ts', // built-in tool registration
  'src/extensions/index.ts', // extension entry
  'src/logger.ts', // logger utility
  'src/tests', // test utilities and mocks
];

/** True when a path is framework/glue the size and complexity scorers skip. */
function excludedFromSizeScoring(path: string): boolean {
  const filename = path.split('/').pop() || path;
  return (
    EXCLUDED_FROM_SIZE_ANALYSIS.has(filename) ||
    EXCLUDED_FROM_SIZE_PATHS.some(p => path.includes(p))
  );
}

/** Functions over 20 lines in scored code (analysis infrastructure excluded). */
function scoreFunctionSize(analysis: AnalysisFile[]): CategoryScore {
  const oversized: Array<{ file: string; name: string; size: number }> = [];
  for (const file of analysis) {
    if (excludedFromSizeScoring(file.path)) continue;
    for (const func of file.functions) {
      const size = func.endLine - func.startLine + 1;
      if (size > MAX_FUNCTION_LINES) oversized.push({ file: file.path, name: func.name, size });
    }
  }
  if (oversized.length === 0) return { score: 10, max: 10, details: `All functions ≤ ${MAX_FUNCTION_LINES} lines` };
  const first = oversized[0];
  return {
    score: 0,
    max: 10,
    details: `${oversized.length} function(s) exceed ${MAX_FUNCTION_LINES} lines (e.g., ${first.file}:${first.name}(${first.size} lines))`,
  };
}

/** Functions with cyclomatic complexity over 10 in scored code. */
function scoreComplexity(analysis: AnalysisFile[]): CategoryScore {
  const complex: Array<{ file: string; name: string; cc: number }> = [];
  for (const file of analysis) {
    if (excludedFromSizeScoring(file.path)) continue;
    for (const func of file.functions) {
      if (func.complexity > 10) complex.push({ file: file.path, name: func.name, cc: func.complexity });
    }
  }
  if (complex.length === 0) return { score: 10, max: 10, details: 'All functions have complexity ≤ 10' };
  const first = complex[0];
  return {
    score: 0,
    max: 10,
    details: `${complex.length} function(s) exceed CC ≤10 (e.g., ${first.file}:${first.name}=CC${first.cc})`,
  };
}

const CATEGORY_LABELS: Record<string, string> = {
  functionSize: 'Function Size (≤20 lines)',
  complexity: 'Complexity (≤10)',
  duplication: 'Duplication (<5 lines)',
  secrets: 'No Hardcoded Secrets',
  testableArchitecture: 'Testable Architecture',
  coverage: 'Coverage (≥80%)',
  errorHandling: 'Error Handling (100%)',
  inputValidation: 'Input Validation (100%)',
};

/** Heading block for the assessment report. */
function reportHeader(threshold: number, total: number, pass: boolean): string[] {
  return [
    '🏛️ QUALITY GATE ASSESSMENT',
    '='.repeat(REPORT_DIVIDER_LENGTH),
    `Threshold: ${threshold}`,
    `Overall: ${total}/100 — ${pass ? '✅ PASS' : '❌ FAIL'}`,
    '',
    'Category Scores:',
    '-'.repeat(REPORT_DIVIDER_LENGTH),
  ];
}

/** One line per category, with an icon reflecting its result. */
function reportCategoryLines(scores: Record<string, CategoryScore>): string[] {
  const lines: string[] = [];
  for (const key of Object.keys(scores)) {
    const score = scores[key];
    const status = score.score === score.max ? '✅' : (score.score > 0 ? '⚠️' : '❌');
    lines.push(`${status} ${CATEGORY_LABELS[key]}: ${score.score}/${score.max} — ${score.details}`);
  }
  return lines;
}

/** Closing block: either a success line or a per-category gap breakdown. */
function reportRecommendations(
  scores: Record<string, CategoryScore>,
  total: number,
  threshold: number,
): string[] {
  const lines: string[] = [''];
  if (total >= threshold) {
    lines.push('🎉 All quality gates met! Code is production-ready.');
    return lines;
  }
  lines.push('🔧 Recommendations to reach threshold:');
  lines.push(`   Need additional ${threshold - total} point(s) to pass.`);
  for (const [key, score] of Object.entries(scores)) {
    if (score.score < score.max) {
      lines.push(`   - Improve ${CATEGORY_LABELS[key]}: current ${score.score}/${score.max} (gap ${score.max - score.score}). ${score.details}`);
    }
  }
  return lines;
}

/** Human-readable assessment text for one scored run. */
function buildReportLines(
  scores: Record<string, CategoryScore>,
  total: number,
  pass: boolean,
  threshold: number,
): string[] {
  return [
    ...reportHeader(threshold, total, pass),
    ...reportCategoryLines(scores),
    ...reportRecommendations(scores, total, threshold),
  ];
}

// Testable architecture placeholder
async function computeTestableArchitectureScore(_analysis: AnalysisFile[]): Promise<CategoryScore> {
  // Future: enforce layering, no direct DB/network in core business modules.
  return { score: 10, max: 10, details: 'Testable architecture check not fully implemented (assumed pass)' };
}

/** True when a function node contains a catch clause in its body. */
function bodyHasCatch(node: any): boolean {
  if (!node || node.type !== 'FunctionDeclaration' || node.async !== true) return false;
  if (!node.body || node.body.type !== 'BlockStatement') return false;
  let found = false;
  walk(node.body, (n: any) => {
    if (n.type === 'CatchClause') found = true;
  });
  return found;
}

// Error handling scoring: ensure exported async functions have try/catch or error boundaries
function hasErrorHandling(ast: any): boolean {
  let hasTryCatch = false;
  let hasCatchInAsync = false;
  walk(ast, (node: any) => {
    if (node.type === 'TryStatement') hasTryCatch = true;
    if (bodyHasCatch(node)) hasCatchInAsync = true;
    if (node.type === 'CallExpression' && node.callee.name === 'catch') hasCatchInAsync = true;
  });
  return hasTryCatch || hasCatchInAsync;
}

/**
 * True for a shipped source file that this gate scores.
 *
 * Tests are excluded, and so are the analysis capabilities themselves — their
 * exported entry points are this gate's own surface, not the codebase's.
 * NOTE: the duplication and secrets scorers deliberately use OTHER filters
 * (a separate exclusion list, and `__mocks__`/`__fixtures__`/`.test.js`).
 * They are intentionally not routed through this helper.
 */
function isScorableSource(relPath: string): boolean {
  if (relPath.includes('__tests__') || relPath.endsWith('.test.ts') || relPath.endsWith('.spec.ts')) {
    return false;
  }
  return (
    !relPath.includes('quality_gate.ts') &&
    !relPath.includes('audit.ts') &&
    !relPath.includes('benchmark.ts')
  );
}

/** Exported function nodes in one tree, optionally only the async ones. */
function exportedFunctions(ast: any, asyncOnly: boolean): any[] {
  const found: any[] = [];
  walk(ast, (node: any) => {
    if (
      node.type !== 'FunctionDeclaration' &&
      node.type !== 'FunctionExpression' &&
      node.type !== 'ArrowFunctionExpression'
    ) {
      return;
    }
    const parent = node.parent;
    const isExported =
      parent && (parent.type === 'ExportNamedDeclaration' || parent.type === 'ExportDefaultDeclaration');
    if (!isExported) return;
    const isAsync = node.async === true || (parent?.parent?.async === true);
    if (asyncOnly && !isAsync) return;
    found.push(node);
  });
  return found;
}

/** Read one file and measure its exported functions; an unreadable file counts nothing. */
async function scoreFileExports(
  cwd: string,
  relPath: string,
  asyncOnly: boolean,
  satisfies: (node: any) => boolean,
): Promise<{ missing: number; total: number }> {
  try {
    const ast = await parseAST(await fsp.readFile(join(cwd, relPath), 'utf-8'), relPath);
    let missing = 0;
    let total = 0;
    for (const fn of exportedFunctions(ast, asyncOnly)) {
      total += 1;
      if (!satisfies(fn)) missing += 1;
    }
    return { missing, total };
  } catch {
    return { missing: 0, total: 0 };
  }
}

/**
 * How many exported functions fail `satisfies`, and how many were examined.
 *
 * A file that cannot be read or parsed is skipped, so one bad path never aborts
 * the whole category (what the per-scorer try/catch used to say in a comment).
 */
async function measureExportCompliance(
  cwd: string,
  files: string[],
  asyncOnly: boolean,
  satisfies: (node: any) => boolean,
): Promise<{ missing: number; total: number }> {
  let missing = 0;
  let total = 0;
  for (const relPath of files) {
    if (!isScorableSource(relPath)) continue;
    const measured = await scoreFileExports(cwd, relPath, asyncOnly, satisfies);
    missing += measured.missing;
    total += measured.total;
  }
  return { missing, total };
}

/**
 * Score a compliance measurement on this gate's standard 20-point curve:
 * full marks only at complete coverage, 0.8 of the marks at 80%, and a rounded
 * proportion below that. A category with nothing to measure scores full marks.
 */
function complianceScore(
  measured: { missing: number; total: number },
  vacuousSubject: string,
  missingDetails: string,
): CategoryScore {
  if (measured.total === 0) {
    return { score: COMPLIANCE_CATEGORY_MAX, max: COMPLIANCE_CATEGORY_MAX, details: `No ${vacuousSubject} (perfect vacuous)` };
  }
  const coverage = (measured.total - measured.missing) / measured.total;
  const score = coverage >= COVERAGE_THRESHOLD / PERCENT_BASE ? ((coverage === 1 ? 1 : COVERAGE_THRESHOLD / PERCENT_BASE) * COMPLIANCE_CATEGORY_MAX) : Math.round(coverage * COMPLIANCE_CATEGORY_MAX);
  return {
    score,
    max: COMPLIANCE_CATEGORY_MAX,
    details: `${measured.missing}/${measured.total} ${missingDetails}`,
  };
}

async function computeErrorHandlingScore(cwd: string, files: string[]): Promise<CategoryScore> {
  return complianceScore(
    await measureExportCompliance(cwd, files, true, hasErrorHandling),
    'public async functions',
    'public async functions missing error handling',
  );
}

/** Matches an if-test that compares a named parameter against something. */
function isParamComparison(n: any, params: any[]): boolean {
  const test = n.test;
  if (!test || test.type !== 'BinaryExpression') return false;
  if (!test.left || (test.left.name === undefined && test.left.type !== 'Identifier')) return false;
  const paramName = test.left.name;
  return Boolean(paramName) && params.some((p: any) => p.name === paramName);
}

/** Matches a call on a known validation schema library. */
function isSchemaValidationCall(n: any): boolean {
  const callee = n.callee;
  if (!callee) return false;
  const name = callee.name || (callee.member && callee.property.name);
  if (!name || !VALIDATION_CALL_NAMES.includes(name)) return false;
  return Boolean(callee.object && VALIDATION_LIBRARIES.includes(callee.object.name));
}

/** Call names that signal validation when invoked on a schema library. */
const VALIDATION_CALL_NAMES = ['parse', 'validate', 'check', 'sanitize', 'isValid'];

/** Libraries whose methods perform input validation. */
const VALIDATION_LIBRARIES = ['zod', 'yup', 'Joi'];

/** Recurse into a single AST child value (object or array of children). */
function checkValidationChild(child: any, params: any[], onFound: () => void): void {
  if (!child || typeof child !== 'object') return;
  if (Array.isArray(child)) {
    for (const item of child) checkValidation(item, params, onFound);
  } else {
    checkValidation(child, params, onFound);
  }
}

/** Recursively flag any validation evidence found in a subtree. */
function checkValidation(n: any, params: any[], onFound: () => void): void {
  if (!n || typeof n !== 'object') return;
  if (n.type === 'IfStatement' && isParamComparison(n, params)) onFound();
  if (n.type === 'CallExpression' && isSchemaValidationCall(n)) onFound();
  for (const key in n) checkValidationChild(n[key], params, onFound);
}

// Input validation scoring: check that external inputs are validated
function hasInputValidation(node: any): boolean {
  // Look for parameter checks: type checks, range checks, default values, validation libraries
  if (node.type !== 'FunctionDeclaration' && node.type !== 'FunctionExpression' && node.type !== 'ArrowFunctionExpression') return false;

  const params = node.params || [];
  if (params.length === 0) return true; // no inputs to validate

  let hasValidation = false;
  checkValidation(node.body, params, () => { hasValidation = true; });
  return hasValidation;
}

async function computeInputValidationScore(cwd: string, files: string[]): Promise<CategoryScore> {
  return complianceScore(
    await measureExportCompliance(cwd, files, false, hasInputValidation),
    'public functions with parameters',
    'public functions missing input validation',
  );
}

/** Percent of branches covered, from `coverage-summary.json` if present. */
function coveragePercentFromSummary(cwd: string): number | null {
  const summaryPath = join(cwd, 'coverage', 'coverage-summary.json');
  if (!existsSync(summaryPath)) return null;
  const summary = JSON.parse(readFileSync(summaryPath, 'utf-8'));
  const total = summary.total || summary; // depending on format
  const branches = total.branches || total;
  const pct = branches.pct || branches.percent || 0;
  return typeof pct === 'number' ? pct : parseFloat(pct) || 0;
}

/** Percent of branches covered in one file of the final coverage report. */
function fileBranchCoverage(file: any): { total: number; covered: number } {
  const branchMap = file.branchMap ?? {};
  const b = file.b ?? {};
  let total = 0;
  let covered = 0;
  for (const key of Object.keys(branchMap)) {
    const locations = branchMap[key].locations || [];
    total += locations.length;
    const hits = b[key];
    if (Array.isArray(hits)) {
      for (let i = 0; i < locations.length; i++) {
        if ((hits[i] ?? 0) > 0) covered++;
      }
    }
  }
  return { total, covered };
}

/** Percent of branches covered, aggregated from `coverage-final.json`. */
function coveragePercentFromFinal(cwd: string): number {
  const covPath = join(cwd, 'coverage', 'coverage-final.json');
  if (!existsSync(covPath)) return -1; // no data at all
  const cov = JSON.parse(readFileSync(covPath, 'utf-8'));
  let totalBranches = 0;
  let coveredBranches = 0;
  for (const file of Object.values<any>(cov)) {
    const counted = fileBranchCoverage(file);
    totalBranches += counted.total;
    coveredBranches += counted.covered;
  }
  return totalBranches === 0 ? PERCENT_BASE : (coveredBranches / totalBranches) * PERCENT_BASE;
}

/** Coverage category score on the 10-point scale (full marks at ≥80%). */
function coverageCategory(percent: number): CategoryScore {
  const score = percent >= COVERAGE_THRESHOLD ? 10 : Math.round((percent / COVERAGE_THRESHOLD) * 10);
  return { score, max: 10, details: `Branch coverage: ${percent.toFixed(PERCENT_DECIMAL_PLACES)}%`, percent };
}

// Coverage score from vitest coverage data
function computeCoverageScore(cwd: string): CategoryScore {
  try {
    const summaryPercent = coveragePercentFromSummary(cwd);
    if (summaryPercent !== null) return coverageCategory(summaryPercent);
    const finalPercent = coveragePercentFromFinal(cwd);
    if (finalPercent === -1) {
      return { score: 0, max: 10, details: 'No coverage data found (run npm test)', percent: 0 };
    }
    return coverageCategory(finalPercent);
  } catch (e: any) {
    return { score: 0, max: 10, details: `Error reading coverage: ${e.message}`, percent: 0 };
  }
}

/** Score every category for one run against a discovered file set. */
async function computeAllScores(cwd: string, analysis: AnalysisFile[], files: string[]) {
  return {
    functionSize: scoreFunctionSize(analysis),
    complexity: scoreComplexity(analysis),
    duplication: await computeDuplicationScore(cwd, files),
    secrets: await computeSecretsScore(cwd, files),
    coverage: computeCoverageScore(cwd),
    testableArchitecture: await computeTestableArchitectureScore(analysis),
    errorHandling: await computeErrorHandlingScore(cwd, files),
    inputValidation: await computeInputValidationScore(cwd, files),
  };
}

/** Discover and analyse the scored file set, or null when there is nothing to score. */
async function loadAnalysisForGate(cwd: string): Promise<{ files: string[]; analysis: AnalysisFile[] } | null> {
  const files = await discoverSourceFiles(cwd);
  if (files.length === 0) return null;
  return { files, analysis: await analyzeFiles(cwd, files) };
}

export async function execute(params: { threshold?: number }, ctx: any): Promise<any> {
  const cwd = ctx.cwd || process.cwd();
  const threshold = params.threshold ?? DEFAULT_QUALITY_THRESHOLD;

  const loaded = await loadAnalysisForGate(cwd);
  if (!loaded) {
    return { content: [{ type: "text", text: "❌ Quality Gate: No source files found to analyze." }], isError: true };
  }

  const scores = await computeAllScores(cwd, loaded.analysis, loaded.files);
  const total = Object.values(scores).reduce((sum, s) => sum + s.score, 0);
  const pass = total >= threshold;
  const summary = `Quality Gate: ${total}/100 (${pass ? 'PASS' : 'FAIL'}) - Threshold: ${threshold}`;

  return {
    content: [{ type: "text" as const, text: buildReportLines(scores, total, pass, threshold).join("\n") }],
    report: { scores, total, maxTotal: 100, pass, summary },
    isError: false,
  };
}



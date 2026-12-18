/**
 * codebase.complexity analysis orchestration and result assembly.
 *
 * Extracted from complexity.ts to satisfy quality gate
 * (max-lines-per-function: 20, max-depth: 3).
 */

import { join } from "path";
import * as fs from "fs/promises";
import { type ComplexityResult, type AnalysisLanguage, COMPLEXITY_LOW, COMPLEXITY_MODERATE, COMPLEXITY_HIGH, MI_EXCELLENT, MI_GOOD, MI_FAIR, BUGS_DECIMAL_PLACES } from "./complexity-core.js";
import { countDecisions } from "./complexity-walker.js";
import { collectHalstead, computeHalstead, computeMaintainabilityIndex } from "./complexity-halstead.js";

export function countFunctionsAndCyclomatic(ast: any): { functions: number; cyclomatic: number } {
  let functions = 0;
  let cyclomatic = 0;
  walkAst(ast, (node: any) => {
    if (isFunctionNode(node.type)) {
      functions++;
      cyclomatic++;
      if (node.body) cyclomatic += countDecisions(node.body);
    }
  });
  return { functions, cyclomatic };
}

function walkAst(n: any, visitor: (n: any, parent?: any) => void, parent?: any) {
  if (!n || typeof n !== "object") return;
  visitor(n, parent);
  for (const key in n) {
    if (n[key] && typeof n[key] === "object") {
      if (Array.isArray(n[key])) {
        n[key].forEach((child: any) => walkAst(child, visitor, n));
      } else {
        walkAst(n[key], visitor, n);
      }
    }
  }
}

function isFunctionNode(type: string): boolean {
  return type === "FunctionDeclaration" || type === "FunctionExpression" || type === "ArrowFunctionExpression";
}

export function reportHalstead(h: { volume: number; difficulty: number; effort: number; bugs: number }) {
  return { volume: h.volume, difficulty: h.difficulty, effort: h.effort, bugs: h.bugs };
}

export function analyzeComplexity(file: string, language: AnalysisLanguage, lines: number, ast: any): ComplexityResult {
  const { functions, cyclomatic } = countFunctionsAndCyclomatic(ast);
  const halsteadCounts: { operators: Map<string, number>; operands: Map<string, number> } = { operators: new Map(), operands: new Map() };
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
    maintainability: Math.round(maintainability * 10) / 10,
  };
}

export async function loadAnalysisInput(cwd: string, requested: string): Promise<{ content: string; lines: number; language: AnalysisLanguage } | { error: any }> {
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
  return { content, lines: content.split("\n").length, language: detectLanguage(requested) };
}

export function detectLanguage(filename: string): AnalysisLanguage {
  if (filename.endsWith(".tsx")) return "tsx";
  if (filename.endsWith(".ts")) return "ts";
  if (filename.endsWith(".jsx")) return "jsx";
  if (filename.endsWith(".js")) return "js";
  return "unknown";
}

export function complexityRating(cc: number): string {
  if (cc <= COMPLEXITY_LOW) return "Low (simple)";
  if (cc <= COMPLEXITY_MODERATE) return "Moderate";
  if (cc <= COMPLEXITY_HIGH) return "High (complex)";
  return "Very High (risky)";
}

export function miRating(mi: number): string {
  if (mi >= MI_EXCELLENT) return "Excellent";
  if (mi >= MI_GOOD) return "Good";
  if (mi >= MI_FAIR) return "Fair";
  return "Poor";
}

export function formatOutput(r: ComplexityResult): string {
  return [
    `📄 File: ${r.file}`,
    `📏 Lines: ${r.lines}`,
    `🔤 Language: ${r.language}`,
    `📦 Functions: ${r.functions}`,
    "",
    `🌀 Cyclomatic Complexity: ${r.cyclomatic} (${complexityRating(r.cyclomatic)})`,
    "",
    `📊 Halstead Metrics:`,
    `   Volume: ${r.halstead.volume.toFixed(0)}`,
    `   Difficulty: ${r.halstead.difficulty.toFixed(0)}`,
    `   Effort: ${r.halstead.effort.toFixed(0)}`,
    `   Estimated Bugs: ${r.halstead.bugs.toFixed(BUGS_DECIMAL_PLACES)}`,
    "",
    `🛠️ Maintainability Index: ${r.maintainability} (${miRating(r.maintainability)})`,
  ].join("\n");
}

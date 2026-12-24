/**
 * codebase.analyze_ast language detection, parsing, and internal execution.
 *
 * Extracted from analyze_ast.ts to satisfy quality gate
 * (max-lines-per-function: 20, max-depth: 3).
 */

import { promises as fs } from "fs";
import { parseInWorker } from "./parser-worker.js";
import { walk, type AnalysisResult } from "./analyze-ast-core.js";
import { createVisitor } from "./analyze-ast-visitor.js";

export function detectLanguage(fileName: string): "ts" | "tsx" | "js" | "jsx" | "unknown" {
  const ext = fileName.split(".").pop()?.toLowerCase();
  if (ext === "ts") return "ts";
  if (ext === "tsx") return "tsx";
  if (ext === "js") return "js";
  if (ext === "jsx") return "jsx";
  return "unknown";
}

export function buildSummary(params: { file: string }, lines: number, language: string, result: AnalysisResult): string {
  return [
    `📄 File: ${params.file}`,
    `📏 Lines: ${lines}`,
    `🔤 Language: ${language}`,
    "",
    `📥 Imports (${result.imports.length}):`,
    ...result.imports.map((imp, i) => `  ${i + 1}. ${imp.importClause !== '' ? imp.importClause + " " : ""}from "${imp.moduleSpecifier}"`),
    "",
    `📤 Exports (${result.exports.length}):`,
    ...result.exports.map((exp, i) => `  ${i + 1}. ${exp.type} ${exp.name ?? ""}${exp.aliases !== undefined ? " as " + exp.aliases.join(", ") : ""}`),
    "",
    `🔧 Symbols (${result.symbols.length}):`,
    ...result.symbols.map((sym, i) => `  ${i + 1}. ${sym.kind} ${sym.name} (line ${sym.line})`),
  ].join("\n");
}

export async function parseAST(content: string): Promise<unknown> {
  return await parseInWorker(content);
}

export async function executeInternal(filePath: string, file: string, language: "ts" | "tsx" | "js" | "jsx" | "unknown"): Promise<{ result: AnalysisResult; summary: string }> {
  const content = await fs.readFile(filePath, "utf-8");
  const lines = content.split("\n").length;
  const result: AnalysisResult = {
    file,
    exists: true,
    language,
    lines,
    imports: [],
    exports: [],
    symbols: [],
  };
  const ast = await parseAST(content);
  walk(ast, createVisitor(result));
  const summary = buildSummary({ file }, lines, language, result);
  return { result, summary };
}

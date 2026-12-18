/**
 * codebase.analyze_ast AST visitor factory.
 *
 * Extracted from analyze_ast.ts to satisfy quality gate
 * (max-lines-per-function: 20, max-depth: 3).
 */

import type { AnalysisResult } from "./analyze-ast-core.js";
import { handleImport, handleExportNamed, handleExportDefault, handleExportAll } from "./analyze-ast-handlers.js";
import { handleFunctionDeclaration, handleClassDeclaration, handleVariableDeclarator, handleTSTypeAlias, handleTSInterface, handleTSEnum } from "./analyze-ast-symbols.js";

/** Every node type this analyser reacts to, and the handler it dispatches to. */
export function astHandlers(result: AnalysisResult): Map<string, (node: any, parent?: any) => void> {
  return new Map<string, (node: any, parent?: any) => void>([
    ["ImportDeclaration", (node) => handleImport(node, result)],
    ["ExportNamedDeclaration", (node) => handleExportNamed(node, result)],
    ["ExportDefaultDeclaration", (node) => handleExportDefault(node, result)],
    ["ExportAllDeclaration", (node) => handleExportAll(node, result)],
    ["FunctionDeclaration", (node) => handleFunctionDeclaration(node, result)],
    ["ClassDeclaration", (node) => handleClassDeclaration(node, result)],
    ["VariableDeclarator", (node, parent) => handleVariableDeclarator(node, parent, result)],
    ["TSTypeAliasDeclaration", (node) => handleTSTypeAlias(node, result)],
    ["TSInterfaceDeclaration", (node) => handleTSInterface(node, result)],
    ["TSEnumDeclaration", (node) => handleTSEnum(node, result)],
  ]);
}

export function createVisitor(result: AnalysisResult) {
  const handlers = astHandlers(result);
  return (node: any, parent?: any) => {
    handlers.get(node.type)?.(node, parent);
  };
}

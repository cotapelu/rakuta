/**
 * codebase.analyze_ast AST visitor factory.
 *
 * Extracted from analyze_ast.ts to satisfy quality gate
 * (max-lines-per-function: 20, max-depth: 3).
 */

import type { AnalysisResult } from "./analyze-ast-core.js";
import type { ASTNode } from "./analyze-ast-symbols.js";
import { handleImport, handleExportNamed, handleExportDefault, handleExportAll } from "./analyze-ast-handlers.js";
import { handleFunctionDeclaration, handleClassDeclaration, handleVariableDeclarator, handleTSTypeAlias, handleTSInterface, handleTSEnum } from "./analyze-ast-symbols.js";

type AstNode = {
  type: string;
  [key: string]: unknown;
};

/** Every node type this analyser reacts to, and the handler it dispatches to. */
export function astHandlers(result: AnalysisResult): Map<string, (node: AstNode, parent?: AstNode) => void> {
  return new Map<string, (node: AstNode, parent?: AstNode) => void>([
    ["ImportDeclaration", (node) => handleImport(node, result)],
    ["ExportNamedDeclaration", (node) => handleExportNamed(node, result)],
    ["ExportDefaultDeclaration", (node) => handleExportDefault(node, result)],
    ["ExportAllDeclaration", (node) => handleExportAll(node, result)],
    ["FunctionDeclaration", (node) => handleFunctionDeclaration(node as ASTNode, result)],
    ["ClassDeclaration", (node) => handleClassDeclaration(node as ASTNode, result)],
    ["VariableDeclarator", (node, parent) => handleVariableDeclarator(node as ASTNode, parent as ASTNode | undefined, result)],
    ["TSTypeAliasDeclaration", (node) => handleTSTypeAlias(node as ASTNode, result)],
    ["TSInterfaceDeclaration", (node) => handleTSInterface(node as ASTNode, result)],
    ["TSEnumDeclaration", (node) => handleTSEnum(node as ASTNode, result)],
  ]);
}

export function createVisitor(result: AnalysisResult): (node: AstNode, parent?: AstNode) => void {
  const handlers = astHandlers(result);
  return (node: AstNode, parent?: AstNode) => {
    handlers.get(node.type)?.(node, parent);
  };
}

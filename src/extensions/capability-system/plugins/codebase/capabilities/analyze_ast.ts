/**
 * codebase.analyze_ast capability
 *
 * Deep analysis using @typescript-eslint/parser to extract accurate symbols,
 * imports, exports, and type information from TypeScript/JavaScript.
 *
 * More accurate than regex-based analyze but slower.
 *
 * Split from the original 364-line God Object into focused modules:
 *   analyze-ast-core.ts   - Types, schema, walker, addSymbol
 *   analyze-ast-handlers.ts - Import/export/symbol handlers
 *   analyze-ast-symbols.ts - Symbol collectors
 *   analyze-ast-visitor.ts - Visitor factory
 *   analyze-ast-io.ts     - Language detection, parseAST, executeInternal, buildSummary
 *   analyze-ast-security.ts - resolveAnalysisTarget, targetExists
 */

import { executeInternal } from "./analyze-ast-io.js";
import { resolveAnalysisTarget, targetExists } from "./analyze-ast-security.js";
import { schema } from "./analyze-ast-core.js";
export { schema };
export type { AnalysisResult, ImportInfo, ExportInfo, SymbolDef } from "./analyze-ast-core.js";

export async function execute(params: { file: string }, ctx: any): Promise<any> {
  const cwd = ctx.cwd || process.cwd();

  // Path traversal protection
  const target = resolveAnalysisTarget(cwd, params.file);
  if ("error" in target) return target.error;
  if (!(await targetExists(target.filePath))) {
    return { content: [{ type: "text" as const, text: `File not found: ${params.file}` }], isError: true, details: { file: params.file, exists: false } };
  }

  const { detectLanguage } = await import("./analyze-ast-io.js");
  const language = detectLanguage(params.file);

  try {
    const { result, summary } = await executeInternal(target.filePath, params.file, language);
    return { content: [{ type: "text" as const, text: summary }], details: result, isError: false };
  } catch (err: any) {
    return { content: [{ type: "text" as const, text: `Parse error: ${err.message}` }], isError: true, details: { file: params.file, error: err.message } };
  }
}

export default { execute, schema };

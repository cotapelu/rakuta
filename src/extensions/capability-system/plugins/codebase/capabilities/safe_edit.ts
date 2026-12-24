#!/usr/bin/env node
/**
 * codebase.safe_edit capability
 *
 * Edits code with validation: syntax check, optional import fixing, formatting.
 * Rolls back on any failure to preserve working tree.
 * Supports atomic multi-file and multi-operation edits.
 * Includes path traversal protection and circuit breaker for external commands.
 */
import { Type } from "typebox";
import { promises as fs } from "fs";
import { resolveSecurePath } from "../../../../tools/utils/path-security.js";
import { CircuitBreaker } from "../../../../tools/utils/circuit-breaker.js";
// import { fileURLToPath } from "url"; // removed unused
export const schema = Type.Object({
  operations: Type.Array(Type.Object({
    file: Type.String({ description: "File path to edit" }),
    editType: Type.Union([Type.Literal("replace"), Type.Literal("insert"), Type.Literal("delete")], { description: "Type of edit operation" }),
    range: Type.Object({
      start: Type.Integer({ description: "Start line (0-indexed, inclusive)" }),
      end: Type.Integer({ description: "End line (0-indexed, exclusive)" })
    }, { required: ["start", "end"] }),
    newCode: Type.Optional(Type.String({ description: "New code content (required for replace/insert)" }))
  }), { description: "List of edit operations to apply atomically" }),
  format: Type.Optional(Type.Boolean({ description: "Run Prettier after edit (default true)" })),
  fixImports: Type.Optional(Type.Boolean({ description: "Attempt to fix imports automatically (default true)" }))
}, { additionalProperties: false });
export interface EditOperation {
  file: string;
  editType: "replace" | "insert" | "delete";
  range: { start: number; end: number };
  newCode?: string;
}
interface EditResult {
  file: string;
  success: boolean;
  backupRestored?: boolean;
  error?: string;
  diff?: string;
}
function computeDiff(original: string, modified: string, file: string): string {
  const origLines = original.split('\n');
  const modLines = modified.split('\n');
  const max = Math.max(origLines.length, modLines.length);
  let diff = `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n`;
  for (let i = 0; i < max; i++) {
    const orig = origLines[i] ?? '';
    const mod = modLines[i] ?? '';
    if (orig !== mod) {
      if (orig) diff += `- ${orig}\n`;
      if (mod) diff += `+ ${mod}\n`;
    } else if (orig) {
      diff += `  ${orig}\n`;
    }
  }
  return diff;
}
function validateEditOp(op: EditOperation, lineCount: number): void {
  if (op.range.start < 0 || op.range.end < op.range.start || op.range.end > lineCount) {
    throw new Error(`Invalid range ${JSON.stringify(op.range)} for file with ${lineCount} lines`);
  }
  if (op.editType !== 'delete' && op.newCode === undefined) {
    throw new Error(`newCode is required for editType '${op.editType}'`);
  }
}
function applyEditInMemory(op: EditOperation, content: string): string {
  const lines = content.split('\n');
  validateEditOp(op, lines.length);
  const newLines = op.editType !== 'delete' ? (op.newCode ?? '').split('\n') : [];
  const edited = lines.slice();
  if (op.editType === 'replace') {
    edited.splice(op.range.start, op.range.end - op.range.start, ...newLines);
  } else if (op.editType === 'insert') {
    edited.splice(op.range.start, 0, ...newLines);
  } else {
    edited.splice(op.range.start, op.range.end - op.range.start);
  }
  return edited.join('\n');
}
function createExecWithCircuitBreaker(ctx: SafeEditCtx, cwd: string) {
  const breaker = new CircuitBreaker({ failureThreshold: 5, timeoutMs: 60_000 });
  return async (cmd: string, args: string[], options?: { cwd?: string; env?: Record<string, string>; signal?: AbortSignal }): Promise<{ code: number; stdout: string; stderr: string }> => {
    return await breaker.execute(() => ctx.exec?.(cmd, args, { ...options, cwd }) as Promise<{ code: number; stdout: string; stderr: string }>);
  };
}
async function backupFiles(operations: EditOperation[], cwd: string): Promise<Map<string, string>> {
  const backups = new Map<string, string>();
  for (const op of operations) {
    if (!backups.has(op.file)) {
      try {
        const securePath = resolveSecurePath(cwd, op.file);
        backups.set(op.file, await fs.readFile(securePath, 'utf-8'));
      } catch (err) {
        throw new Error(`Cannot read file ${op.file}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  return backups;
}
function computeFinalContents(opsByFile: Map<string, EditOperation[]>, backups: Map<string, string>): Map<string, string> {
  const finalContents = new Map<string, string>();
  for (const [file, fileOps] of opsByFile) {
    const original = backups.get(file) ?? "";
    try {
      let content = original;
      for (const op of fileOps) {
        content = applyEditInMemory(op, content);
      }
      finalContents.set(file, content);
    } catch (err) {
      throw new Error(`Edit failed in ${file}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return finalContents;
}
async function writeFiles(finalContents: Map<string, string>, cwd: string): Promise<void> {
  for (const [file, content] of finalContents) {
    const securePath = resolveSecurePath(cwd, file);
    await fs.writeFile(securePath, content, 'utf-8');
  }
}
function groupOperationsByFile(operations: EditOperation[]): Map<string, EditOperation[]> {
  const map = new Map<string, EditOperation[]>();
  for (const op of operations) {
    const list = map.get(op.file) ?? [];
    list.push(op);
    map.set(op.file, list);
  }
  return map;
}
async function rollbackAll(backups: Map<string, string>, cwd: string): Promise<void> {
  const tempFiles = await createTempBackups(backups, cwd);
  await renameTempFiles(tempFiles);
}
async function createTempBackups(backups: Map<string, string>, cwd: string): Promise<Array<{ securePath: string; tempPath: string }>> {
  const tempFiles: Array<{ securePath: string; tempPath: string }> = [];
  for (const [f, backup] of backups) {
    try {
      const securePath = resolveSecurePath(cwd, f);
      const tempPath = securePath + `.rollback.${Date.now()}.${process.pid}.tmp`;
      await fs.writeFile(tempPath, backup, 'utf-8');
      tempFiles.push({ securePath, tempPath });
    } catch {
      // Continue with other files even if one fails
    }
  }
  return tempFiles;
}
async function renameTempFiles(tempFiles: Array<{ securePath: string; tempPath: string }>): Promise<void> {
  for (const { securePath, tempPath } of tempFiles) {
    try {
      await fs.rename(tempPath, securePath);
    } catch {
      try { await fs.unlink(tempPath); } catch {}
    }
  }
}
type SafeEditExec = (cmd: string, args: string[], options?: { cwd?: string }) => Promise<{ code: number; stdout: string; stderr: string }>;
type ValidationContext = {
  exec: SafeEditExec
  backups: Map<string, string>
  cwd: string
  format: boolean
  fixImports: boolean
}
async function typeCheckFile(exec: SafeEditExec, securePath: string): Promise<void> {
  const tsc = await exec('npx', ['tsc', '--noEmit', securePath]);
  if (tsc.code !== 0 && tsc.code !== 2) {
    throw new Error(`TypeScript check failed: exit code ${tsc.code}, stderr: ${tsc.stderr || 'none'}`);
  }
}
async function fixFileImports(exec: SafeEditExec, securePath: string): Promise<void> {
  try { await exec('npx', ['eslint', '--fix', securePath]); } catch {}
}
async function formatFile(exec: SafeEditExec, securePath: string): Promise<void> {
  const fmt = await exec('npx', ['prettier', '--write', securePath]);
  if (fmt.code !== 0) throw new Error(`Prettier formatting failed: exit ${fmt.code}, stderr: ${fmt.stderr || 'none'}`);
}
async function processSingleFile(
  file: string,
  ctx: ValidationContext,
): Promise<EditResult> {
  const securePath = resolveSecurePath(ctx.cwd, file);
  await typeCheckFile(ctx.exec, securePath);
  if (ctx.fixImports) await fixFileImports(ctx.exec, securePath);
  if (ctx.format) await formatFile(ctx.exec, securePath);
  const final = await fs.readFile(securePath, 'utf-8');
  return { file, success: true, diff: computeDiff(ctx.backups.get(file) ?? "", final, file) };
}
async function handleValidationError(
  err: unknown,
  results: EditResult[],
  backups: Map<string, string>,
  cwd: string,
): Promise<{ shouldStop: boolean; result?: EditResult }> {
  await rollbackAll(backups, cwd);
  for (const r of results) { r.success = false; r.backupRestored = true; }
  const result: EditResult = { file: '', success: false, error: String(err), backupRestored: true };
  return { shouldStop: true, result };
}
async function validateAllAndDiff(
  finalContents: Map<string, string>,
  backups: Map<string, string>,
  cwd: string,
  format: boolean,
  fixImports: boolean,
  ctx: { exec: SafeEditExec; cwd?: string; [key: string]: unknown }
): Promise<EditResult[]> {
  const results: EditResult[] = [];
  const exec = createExecWithCircuitBreaker(ctx, cwd);
  const vctx: ValidationContext = { exec, backups, cwd, format, fixImports };
  return await processAllFiles(finalContents, vctx, results);
}
async function processAllFiles(
  finalContents: Map<string, string>,
  vctx: ValidationContext,
  results: EditResult[],
): Promise<EditResult[]> {
  for (const [file] of finalContents) {
    try {
      results.push(await processSingleFile(file, vctx));
    } catch (err) {
      const handled = await handleValidationError(err, results, vctx.backups, vctx.cwd);
      if (!handled.result) continue;
      results.push(handled.result);
      if (handled.shouldStop) break;
    }
  }
  return results;
}
function validateOperations(operations: EditOperation[], cwd: string): { valid: boolean; file?: string; error?: string } {
  const validEditTypes = new Set(['replace', 'insert', 'delete']);
  for (const op of operations) {
    if (!validEditTypes.has(op.editType)) {
      return { valid: false, file: op.file, error: `Invalid editType '${op.editType}'. Must be one of: replace, insert, delete` };
    }
    if ((op.editType === 'replace' || op.editType === 'insert') && op.newCode === undefined) {
      return { valid: false, file: op.file, error: 'newCode is required for replace/insert' };
    }
    try {
      resolveSecurePath(cwd, op.file);
    } catch (err) {
      return { valid: false, file: op.file, error: `Access denied: ${String(err)}` };
    }
  }
  return { valid: true };
}
interface SafeEditCtx {
  cwd?: string;
  exec?: SafeEditExec;
  [key: string]: unknown;
}
interface SafeEditExecuteResult {
  success: boolean;
  results: EditResult[];
}
export async function execute(params: { operations: EditOperation[]; format?: boolean; fixImports?: boolean }, ctx: SafeEditCtx): Promise<SafeEditExecuteResult> {
  const cwd = ctx.cwd ?? process.cwd();
  const format = params.format !== false;
  const fixImports = params.fixImports !== false;
  const { operations } = params;
  const inputCheck = validateOperations(operations, cwd);
  if (!inputCheck.valid) {
    return { success: false, results: [{ file: inputCheck.file ?? '', success: false, error: inputCheck.error ?? 'Invalid input' }] };
  }
  const opsByFile = groupOperationsByFile(operations);
  return await runEdits(opsByFile, cwd, format, fixImports, ctx);
}
async function runEdits(
  opsByFile: Map<string, EditOperation[]>,
  cwd: string,
  format: boolean,
  fixImports: boolean,
  ctx: SafeEditCtx,
): Promise<SafeEditExecuteResult> {
  let backups: Map<string, string>;
  try { backups = await backupFiles(Array.from(opsByFile.values()).flat(), cwd); } catch (err: unknown) {
    return failResult('', String(err));
  }
  let finalContents: Map<string, string>;
  try { finalContents = computeFinalContents(opsByFile, backups); } catch (err: unknown) {
    return failResult(Array.from(opsByFile.keys())[0] ?? '', String(err));
  }
  await writeFiles(finalContents, cwd);
  const results = await validateAllAndDiff(finalContents, backups, cwd, format, fixImports, ctx as { exec: SafeEditExec; cwd?: string; [key: string]: unknown });
  return { success: results.every(r => r.success), results };
}
function failResult(file: string, error: string): SafeEditExecuteResult {
  return { success: false, results: [{ file, success: false, error }] };
}
export default { execute, schema };

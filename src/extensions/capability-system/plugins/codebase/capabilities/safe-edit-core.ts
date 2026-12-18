/**
 * codebase.safe_edit core types, schema, and diff computation.
 *
 * Extracted from safe_edit.ts to satisfy quality gate (max-lines: 300).
 */

import { Type } from "typebox";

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

export interface EditResult {
  file: string;
  success: boolean;
  backupRestored?: boolean;
  error?: string;
  diff?: string;
}

export function computeDiff(original: string, modified: string, file: string): string {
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

export function validateEditOp(op: EditOperation, lineCount: number): void {
  if (op.range.start < 0 || op.range.end < op.range.start || op.range.end > lineCount) {
    throw new Error(`Invalid range ${JSON.stringify(op.range)} for file with ${lineCount} lines`);
  }
  if (op.editType !== 'delete' && op.newCode === undefined) {
    throw new Error(`newCode is required for editType '${op.editType}'`);
  }
}

export function applyEditInMemory(op: EditOperation, content: string): string {
  const lines = content.split('\n');
  validateEditOp(op, lines.length);
  const newLines = op.editType !== 'delete' ? op.newCode!.split('\n') : [];
  const edited = lines.slice();
  if (op.editType === 'replace') {
    edited.splice(op.range.start, op.range.end - op.range.start, ...newLines);
  } else if (op.editType === 'insert') {
    edited.splice(op.range.start, 0, ...newLines);
  } else if (op.editType === 'delete') {
    edited.splice(op.range.start, op.range.end - op.range.start);
  } else {
    throw new Error('Unknown editType');
  }
  return edited.join('\n');
}

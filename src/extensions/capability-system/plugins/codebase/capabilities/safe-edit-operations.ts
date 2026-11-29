/**
 * The pure edit core of `codebase.safe_edit`.
 *
 * Everything in this module is a string transform or a guard that throws *before*
 * a file is touched — which is the whole point of `safe_edit`: `execute` backs up,
 * applies these in memory, validates, and only then writes. So the ordering of
 * these operations, and which malformed ones are refused, is what keeps a bad
 * range from corrupting a user's working tree.
 *
 * Extracted from `safe_edit.ts` (240 lines) so the capability file is the
 * backup/write/validate/rollback orchestration only. The `EditOperation` type
 * lives here because every function consumes it.
 *
 * @module pi-extension/capability-system/codebase/safe-edit-operations.js
 */

export interface EditOperation {
  file: string;
  editType: "replace" | "insert" | "delete";
  range: { start: number; end: number };
  newCode?: string;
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

export function groupOperationsByFile(operations: EditOperation[]): Map<string, EditOperation[]> {
  const map = new Map<string, EditOperation[]>();
  for (const op of operations) {
    const list = map.get(op.file) || [];
    list.push(op);
    map.set(op.file, list);
  }
  return map;
}

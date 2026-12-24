#!/usr/bin/env node

/**
 * Git Status Command
 *
 * Shows git status in structured format.
 * Category: git
 */

import { Type } from "typebox";
import { Text } from "@earendil-works/pi-tui";
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";

export const metadata = {
  name: "git.status",
  category: "git",
  description: "Show git working tree status (staged, unstaged, untracked files)",
  longDescription: `
Shows the current git status with branch information and file changes.
The output is parsed and structured for easy consumption by AI agents.

This command is equivalent to 'git status --porcelain --branch' but formats the output.
  `.trim(),
  examples: [
    "master_tool({ command: 'git.status', args: {} })",
    "master_tool({ command: 'git.status', args: { porcelain: true } })"
  ],
  tags: ["git", "vcs", "read-only"],
  permissions: ["exec:git"]
};

export const schema = Type.Object({
  porcelain: Type.Optional(Type.Boolean({ description: "Use porcelain format (default: true)" }))
}, { additionalProperties: false });

const STATUS_CODE_LENGTH = 2;
const FILE_PATH_OFFSET = 3;

interface GitStatusResult {
  branch: string;
  staged: string[];
  unstaged: string[];
  untracked: string[];
  totalFiles: number;
}

function parseBranch(lines: string[]): string {
  const branchLine = lines.find((l: string) => l.startsWith('## '));
  if (branchLine === undefined) return '(unknown)';
  const afterOffset = branchLine.slice(FILE_PATH_OFFSET);
  const beforeEllipsis = afterOffset.split('...')[0];
  return beforeEllipsis !== undefined ? beforeEllipsis.trim() : '(unknown)';
}

function processEntries(lines: string[]): { staged: string[]; unstaged: string[]; untracked: string[] } {
  const staged: string[] = [];
  const unstaged: string[] = [];
  const untracked: string[] = [];
  for (const line of lines) {
    if (line.startsWith('##')) continue;
    const code = line.slice(0, STATUS_CODE_LENGTH);
    const file = line.slice(FILE_PATH_OFFSET);
    if (code === '??') {
      untracked.push(file);
    } else if (code.startsWith(' ')) {
      unstaged.push(`${code} ${file}`);
    } else {
      staged.push(`${code} ${file}`);
    }
  }
  return { staged, unstaged, untracked };
}

/** Run git status through the tool context. */
async function runGitStatus(
  cwd: string,
  signal: AbortSignal | undefined,
  ctx: ExtensionContext | undefined
): Promise<{ code: number; stdout: string; stderr: string }> {
  const exec = (ctx as { exec?: (cmd: string, args: string[], opts: { cwd: string; signal?: AbortSignal }) => Promise<{ code: number; stdout: string; stderr: string }> } | undefined)?.exec;
  return await exec?.('git', ['status', '--porcelain', '--branch'], { cwd, ...(signal !== undefined ? { signal } : {}) })
    ?? { code: 0, stdout: "", stderr: "" };
}

/** The structured data of a working tree. */
function buildStatusData(lines: string[]): GitStatusResult {
  const branch = parseBranch(lines);
  const { staged, unstaged, untracked } = processEntries(lines);
  return {
    branch,
    staged,
    unstaged,
    untracked,
    totalFiles: staged.length + unstaged.length + untracked.length
  };
}

/** The human readable output of a working tree. */
function buildOutput(data: GitStatusResult): string {
  return [
    `Branch: ${data.branch}`,
    `Staged: ${data.staged.length}`,
    ...(data.staged.length > 0 ? data.staged.map(f => `  ${f}`) : []),
    `Unstaged: ${data.unstaged.length}`,
    ...(data.unstaged.length > 0 ? data.unstaged.map(f => `  ${f}`) : []),
    `Untracked: ${data.untracked.length}`,
    ...(data.untracked.length > 0 ? data.untracked.map(f => `  ${f}`) : [])
  ].filter(Boolean).join('\n');
}

/** The result of a successful git call. */
function successResult(data: GitStatusResult) {
  return {
    code: 0,
    stdout: buildOutput(data),
    stderr: "",
    data
  };
}

/** The result of a failed git call. */
function failedResult(result: { code: number; stdout: string; stderr: string }) {
  return {
    code: result.code,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

/** The result of a thrown error. */
function errorResult(message: string) {
  return {
    code: 1,
    stdout: "",
    stderr: `git status error: ${message}`,
  };
}

export async function execute(
  _args: { porcelain?: boolean },
  cwd: string,
  signal?: AbortSignal,
  ctx?: ExtensionContext
): Promise<{ code: number; stdout: string; stderr: string; data?: GitStatusResult }> {
  try {
    const result = await runGitStatus(cwd, signal, ctx);
    if (result.code !== 0) return failedResult(result);
    return successResult(buildStatusData(result.stdout.trim().split('\n').filter(Boolean)));
  } catch (error: unknown) {
    return errorResult(error instanceof Error ? error.message : String(error));
  }
}

/** The maximum number of files listed per section. */
const MAX_LISTED_FILES = 5;

/** One section of the renderer (staged, unstaged or untracked). */
function renderFileSection(
  lines: string[],
  theme: Theme,
  label: string,
  color: "success" | "warning" | "muted" | "accent" | "text",
  files: string[]
): void {
  if (files.length === 0) return;
  lines.push(theme.fg(color, `${label} (${files.length}):`));
  for (const f of files.slice(0, MAX_LISTED_FILES)) {
    lines.push(`  ${theme.fg("text", f)}`);
  }
  if (files.length > MAX_LISTED_FILES) {
    lines.push(theme.fg("dim", `  ...and ${files.length - MAX_LISTED_FILES} more`));
  }
}

// Optional: Custom renderer
export function renderResult(result: { code: number; stdout: string; stderr: string; data?: GitStatusResult }, _options: unknown, theme: Theme): Text {
  if (result.code !== 0) return renderResultError(result, theme);
  const data = result.data;
  if (data === undefined) return renderResultNoData(result, theme);
  return new Text(buildResultLines(theme, data).join("\n"));
}

function renderResultError(result: { code: number; stdout: string; stderr: string; data?: GitStatusResult }, theme: Theme): Text {
  return new Text(theme.fg("error", `❌ ${result.stderr}`));
}

function renderResultNoData(result: { code: number; stdout: string; stderr: string; data?: GitStatusResult }, theme: Theme): Text {
  return new Text(theme.fg("text", result.stdout));
}

function buildResultLines(theme: Theme, data: GitStatusResult): string[] {
  const lines: string[] = [];
  lines.push(theme.fg("accent", `📊 Git Status: ${data.branch}`));
  lines.push("");

  renderFileSection(lines, theme, "Staged", "success", data.staged);
  renderFileSection(lines, theme, "Unstaged", "warning", data.unstaged);
  renderFileSection(lines, theme, "Untracked", "muted", data.untracked);

  if (data.totalFiles === 0) {
    lines.push(theme.fg("success", "✓ Working tree clean"));
  }

  return lines;
}

export default { metadata, schema, execute, renderResult };

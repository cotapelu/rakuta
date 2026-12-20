#!/usr/bin/env node
/**
 * Git Status Renderer
 */

import { Text } from "@earendil-works/pi-tui";
import type { Theme, ThemeColor } from "@earendil-works/pi-coding-agent";

interface GitStatusDetails {
  branch?: string;
  staged?: string[];
  unstaged?: string[];
  untracked?: string[];
}

interface GitStatusResult {
  isError: boolean;
  details?: GitStatusDetails;
  content?: { type: string; text: string }[];
}

function renderError(result: GitStatusResult, theme: Theme): Text {
  return new Text(theme.fg("error" as ThemeColor, (result.details as GitStatusDetails & { error?: string })?.error || "Unknown error"), 0, 0)
}

function renderBranch(branch: string | undefined, theme: Theme): string {
  return `Branch: ${theme.fg("muted" as ThemeColor, branch || "unknown")}`
}

function renderCategory(
  label: string,
  files: string[],
  emptyStyle: string,
  itemStyle: string,
  itemIcon: string,
  theme: Theme,
  _options?: unknown,
): string[] {
  const countLine = `${label}: ${theme.fg((files.length > 0 ? emptyStyle : "text") as ThemeColor, `${files.length}`)}`
  const itemLines = files.length > 0
    ? files.map((f) => `  ${theme.fg(itemStyle as ThemeColor, itemIcon)} ${f}`)
    : []
  return [countLine, ...itemLines]
}

export function renderResult(result: GitStatusResult, _options: unknown, theme: Theme): Text {
  if (result.isError) return renderError(result, theme)

  const { branch, staged = [], unstaged = [], untracked = [] } = result.details || {}

  const lines = [
    theme.fg("accent", "📋 Git Status").bold(),
    "",
    renderBranch(branch, theme),
    ...renderCategory("Staged", staged, "success", "success", "✓", theme),
    ...renderCategory("Unstaged", unstaged, "warning", "warning", "✗", theme),
    ...renderCategory("Untracked", untracked, "dim", "dim", "?", theme),
  ].filter(Boolean)

  return new Text(lines.join('\n'), 0, 0)
}

export default { renderResult };

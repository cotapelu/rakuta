#!/usr/bin/env node
/**
 * Git Status Renderer
 */

import { Text } from "@earendil-works/pi-tui";

function renderError(result: any, theme: any): Text {
  return new Text(theme.fg("error", result.details?.error || "Unknown error"), 0, 0)
}

function renderBranch(branch: string | undefined, theme: any): string {
  return `Branch: ${theme.fg("muted", branch || "unknown")}`
}

function renderCategory(
  label: string,
  files: string[],
  emptyStyle: string,
  itemStyle: string,
  itemIcon: string,
  theme: any,
): string[] {
  const countLine = `${label}: ${theme.fg(files.length > 0 ? emptyStyle : "text", `${files.length}`)}`
  const itemLines = files.length > 0
    ? files.map((f) => `  ${theme.fg(itemStyle, itemIcon)} ${f}`)
    : []
  return [countLine, ...itemLines]
}

export function renderResult(result: any, options: any, theme: any): Text {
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

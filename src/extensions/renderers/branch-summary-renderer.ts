#!/usr/bin/env node

/**
 * Branch Summary Renderer
 *
 * Beautiful UI for branch_summary entries.
 * Shows branch point, summary, and branch tree structure.
 */

import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";

const SECTION_DIVIDER_LENGTH = 40;

interface BranchSummaryDetails {
  fromId: string;
  summary: string;
  details?: unknown;
}

/** The summary block, when the entry carries one. */
function pushSummary(lines: string[], details: BranchSummaryDetails, theme: Theme): void {
  if (!details.summary) return;
  lines.push("");
  lines.push(theme.fg("text", details.summary));
}

/** The "From entry" line, when the entry names its parent. */
function pushFromId(lines: string[], details: BranchSummaryDetails, theme: Theme): void {
  if (!details.fromId) return;
  lines.push(`\nFrom entry: ${theme.fg("accent", details.fromId)}`);
}

/** The extra context block, stringified when it is not already a string. */
function pushDetails(lines: string[], details: BranchSummaryDetails, theme: Theme): void {
  if (!details.details) return;
  lines.push("\nAdditional context:");
  const detailStr = typeof details.details === 'string'
    ? details.details
    : JSON.stringify(details.details, null, 2);
  lines.push(theme.fg("dim", detailStr));
}

/** The rendered text for one branch_summary message. */
function renderBranchSummary(details: BranchSummaryDetails, theme: Theme): Text {
  const lines: string[] = [];

  lines.push(theme.fg("accent", "🌿 Branch Summary").bold());
  pushSummary(lines, details, theme);
  pushFromId(lines, details, theme);
  pushDetails(lines, details, theme);

  // Visual separator
  lines.push("\n" + theme.fg("border", "─".repeat(SECTION_DIVIDER_LENGTH)));

  return new Text(lines.join("\n"));
}

/**
 * Register the branch summary renderer.
 */
export function registerBranchSummaryRenderer(api: ExtensionAPI): void {
  if (typeof api.registerMessageRenderer !== 'function') {
    return;
  }

  api.registerMessageRenderer("branch_summary", (_msg: unknown, _options: unknown, theme: Theme) => {
    const details = (_msg as { details?: unknown }).details as BranchSummaryDetails | undefined;
    if (!details) {
      return new Text("🌿 Branch point");
    }
    return renderBranchSummary(details, theme);
  });
}

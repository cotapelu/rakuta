#!/usr/bin/env node
/**
 * Quality Gate report generation logic.
 *
 * Extracted from quality_gate.ts to satisfy quality gate (max-lines: 300).
 */

import type { CategoryScore } from "./gate-types.js";

const REPORT_DIVIDER_LENGTH = 40;

export const CATEGORY_LABELS: Record<string, string> = {
  functionSize: "Function Size (≤20 lines)",
  complexity: "Complexity (≤10)",
  duplication: "Duplication (<5 lines)",
  secrets: "No Hardcoded Secrets",
  testableArchitecture: "Testable Architecture",
  coverage: "Coverage (≥80%)",
  errorHandling: "Error Handling (100%)",
  inputValidation: "Input Validation (100%)",
};

/** Heading block for the assessment report. */
export function reportHeader(threshold: number, total: number, pass: boolean): string[] {
  return [
    "🏛️ QUALITY GATE ASSESSMENT",
    "=".repeat(REPORT_DIVIDER_LENGTH),
    `Threshold: ${threshold}`,
    `Overall: ${total}/100 — ${pass ? "✅ PASS" : "❌ FAIL"}`,
    "",
    "Category Scores:",
    "-".repeat(REPORT_DIVIDER_LENGTH),
  ];
}

/** One line per category, with an icon reflecting its result. */
export function reportCategoryLines(scores: Record<string, CategoryScore>): string[] {
  const lines: string[] = [];
  for (const key of Object.keys(scores)) {
    const score = scores[key];
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- score nullish guard intentional
    if (!score) continue;
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- score nullish fallbacks intentional
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- score nullish fallbacks intentional
    const s = score.score ?? 0;
    const m = score.max ?? 0;
    const status = s === m ? "✅" : s > 0 ? "⚠️" : "❌";
    lines.push(`${status} ${CATEGORY_LABELS[key]}: ${s}/${m} — ${score.details}`);
  }
  return lines;
}

/** Closing block: either a success line or a per-category gap breakdown. */
export function reportRecommendations(
  scores: Record<string, CategoryScore>,
  total: number,
  threshold: number,
): string[] {
  const lines: string[] = [""];
  if (total >= threshold) {
    lines.push("🎉 All quality gates met! Code is production-ready.");
    return lines;
  }
  lines.push("🔧 Recommendations to reach threshold:");
  lines.push(`   Need additional ${threshold - total} point(s) to pass.`);
  lines.push(...gapLines(scores));
  return lines;
}

function gapLines(scores: Record<string, CategoryScore>): string[] {
  const lines: string[] = [];
  for (const [key, score] of Object.entries(scores)) {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- score nullish fallbacks intentional
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- score nullish fallbacks intentional
    const s = score.score ?? 0;
    const m = score.max ?? 0;
    if (s < m) {
      lines.push(
        `   - Improve ${CATEGORY_LABELS[key]}: current ${s}/${m} (gap ${m - s}). ${score.details}`,
      );
    }
  }
  return lines;
}

/** Human-readable assessment text for one scored run. */
export function buildReportLines(
  scores: Record<string, CategoryScore>,
  total: number,
  pass: boolean,
  threshold: number,
): string[] {
  return [...reportHeader(threshold, total, pass), ...reportCategoryLines(scores), ...reportRecommendations(scores, total, threshold)];
}

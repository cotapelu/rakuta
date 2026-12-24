#!/usr/bin/env node
/**
 * quality.gate capability
 *
 * Evaluates codebase against production-ready quality standards.
 * Computes a self-score based on 8 categories (max 100).
 *
 * Usage: { capability: 'quality.gate', params: { threshold: 90 } }
 *
 * Refactored from 846-line God Object into focused modules:
 *   gate-types.ts        - Types and interfaces
 *   gate-parse.ts        - AST parsing abstraction
 *   gate-ast.ts          - AST walker, complexity, validation detection
 *   gate-discovery.ts    - Source file discovery and exclusion
 *   gate-duplication.ts  - Duplication detection
 *   gate-secrets.ts      - Secrets scanning
 *   gate-scoring.ts      - Function size, complexity, compliance scoring
 *   gate-coverage.ts     - Coverage scoring
 *   gate-report.ts       - Report generation
 */

import { Type } from "typebox";
import { discoverSourceFiles } from "./gate-discovery.js";
import type { AnalysisFile } from "./gate-types.js";
import {
  analyzeFiles,
  computeAllScores,
} from "./gate-scoring.js";
import { buildReportLines } from "./gate-report.js";

export const schema = Type.Object({
  threshold: Type.Number({ minimum: 0, maximum: 100, description: "Passing threshold (default 90)" })
}, { additionalProperties: false });

const DEFAULT_QUALITY_THRESHOLD = 90;

/** Discover and analyse the scored file set, or null when there is nothing to score. */
async function loadAnalysis(cwd: string): Promise<{ files: string[]; analysis: AnalysisFile[] } | null> {
  const files = await discoverSourceFiles(cwd);
  if (files.length === 0) return null;
  return { files, analysis: await analyzeFiles(cwd, files) };
}

interface GateCtx {
  cwd?: string;
  [key: string]: unknown;
}

interface GateResult {
  content: { type: string; text: string }[];
  isError?: boolean;
  details?: unknown;
  total?: number;
  pass?: boolean;
  threshold?: number;
}

export async function execute(params: { threshold?: number }, ctx: GateCtx): Promise<GateResult> {
  const cwd = ctx.cwd ?? process.cwd();
  const threshold = params.threshold ?? DEFAULT_QUALITY_THRESHOLD;

  const loaded = await loadAnalysis(cwd);
  if (loaded === null) {
    return { content: [{ type: "text", text: "❌ Quality Gate: No source files found to analyze." }], isError: true };
  }

  const scores = await computeAllScores(cwd, loaded.analysis, loaded.files);
  const total = Object.values(scores).reduce((sum, s) => sum + s.score, 0);
  const pass = total >= threshold;
  const summary = `Quality Gate: ${total}/100 (${pass ? "PASS" : "FAIL"}) - Threshold: ${threshold}`;

  return {
    content: [{ type: "text" as const, text: buildReportLines(scores, total, pass, threshold).join("\n") }],
    details: { scores, total, maxTotal: 100, pass, summary },
    isError: false,
  };
}

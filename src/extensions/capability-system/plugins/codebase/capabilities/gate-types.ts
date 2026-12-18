#!/usr/bin/env node
/**
 * Quality Gate shared types and interfaces.
 *
 * Extracted from quality_gate.ts to satisfy quality gate (max-lines: 300).
 */

export interface FunctionStat {
  name: string;
  startLine: number;
  endLine: number;
  complexity: number;
}

export interface AnalysisFile {
  path: string;
  functions: FunctionStat[];
  imports: string[];
}

export interface CategoryScore {
  score: number;
  max: number;
  details: string;
  percent?: number;
}

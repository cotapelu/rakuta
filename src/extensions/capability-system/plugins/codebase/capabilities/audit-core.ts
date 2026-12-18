#!/usr/bin/env node
/**
 * system.audit core types, schema, and constants.
 *
 * Extracted from audit.ts (403 lines) to satisfy quality gate
 * (max-lines: 300, max-lines-per-function: 20).
 */

import { Type } from "typebox";

export const schema = Type.Object({
  includeTests: Type.Boolean({ description: "Generate test cases for each finding (default true)" })
}, { additionalProperties: false });

export const PERCENT_BASE = 100;
export const AUDIT_REPORT_DIVIDER_LENGTH = 50;
export const HEADER_DIVIDER_LENGTH = 50;
export const AUDIT_TIMEOUT_MS = 30000;
export const HIGH_RISK_THRESHOLD = 3;
export const CHECKLIST_PASS_SCORE = 90;

export const FIX_TIME_MAP: Record<string, number> = { P0: 5, P1: 3, P2: 1, P3: 0.5 };
export const SOURCE_EXTS = ['.ts', '.tsx', '.js', '.jsx'];
export const EXCLUDE_DIRS = new Set(['node_modules', 'dist', 'coverage', 'llm-context', '__tests__', '__mocks__', '__fixtures__']);
export const EXCLUDE_EXTS = ['.test.ts', '.spec.ts', '.d.ts', '.test.js', '.spec.js', '.d.js'];

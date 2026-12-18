/**
 * codebase.complexity core types, schema, and constants.
 *
 * Extracted from complexity.ts (335 lines) to satisfy quality gate
 * (max-lines: 300).
 */

import { Type } from "typebox";

export const schema = Type.Object({
  file: Type.String({ description: "File path to analyze (relative to cwd)" }),
});

// Halstead metrics constants (industry approximations)
export const HALSTEAD_BUGS_DIVISOR = 3000;
export const BUGS_DECIMAL_PLACES = 3;
export const VOLUME_DECIMAL_PLACES = 0;
// Maintainability Index constants
export const MI_BASE = 171;
export const MI_LOG_VOLUME_COEF = 5.2;
export const MI_CYCLOMATIC_COEF = 0.23;
export const MI_LOC_COEF = 16.2;
export const MI_MIN = 0;
export const MI_MAX = 100;

export interface HalsteadCounts {
  operators: Map<string, number>;
  operands: Map<string, number>;
}

export interface ComplexityResult {
  file: string;
  exists: boolean;
  language: "ts" | "tsx" | "js" | "jsx" | "unknown";
  lines: number;
  functions: number;
  cyclomatic: number;
  halstead: {
    volume: number;
    difficulty: number;
    effort: number;
    bugs: number;
  };
  maintainability: number;
  error?: string;
}

export type AnalysisLanguage = "ts" | "tsx" | "js" | "jsx" | "unknown";

export const COMPLEXITY_LOW = 10;
export const COMPLEXITY_MODERATE = 20;
export const COMPLEXITY_HIGH = 50;
export const MI_EXCELLENT = 85;
export const MI_GOOD = 65;
export const MI_FAIR = 40;

export const HALSTEAD_OPERATORS = ['=', '==', '===', '!=', '!==', '<', '>', '<=', '>=', '+', '-', '*', '/', '%', '&', '|', '^', '&&', '||', '!', '??', '?:', '=>', '...', '++', '--', '<<', '>>', '>>>'];
export const HALSTEAD_KEYWORDS = ['if', 'else', 'switch', 'case', 'default', 'for', 'while', 'do', 'break', 'continue', 'return', 'throw', 'try', 'catch', 'finally', 'function', 'class', 'var', 'let', 'const', 'new', 'this', 'super', 'typeof', 'instanceof', 'void', 'delete', 'in', 'of', 'as', 'from', 'export', 'import', 'default', 'extends', 'implements', 'interface', 'type', 'enum', 'public', 'private', 'protected', 'static', 'readonly', 'abstract', 'async', 'await'];

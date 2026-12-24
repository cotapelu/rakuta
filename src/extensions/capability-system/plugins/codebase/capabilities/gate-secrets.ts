#!/usr/bin/env node
/**
 * Quality Gate secrets scanning logic.
 *
 * Extracted from quality_gate.ts to satisfy quality gate (max-lines: 300).
 */

import { promises as fsp } from "fs";
import { join } from "path";
import type { CategoryScore } from "./gate-types.js";
import { isDuplicationNoiseFile } from "./gate-discovery.js";

const SECRET_ENTROPY_THRESHOLD = 3.5;

/** Patterns that indicate hardcoded secrets (provider-specific, low false-positive). */
export const SECRET_PATTERNS = [
  // AWS keys
  /(?:access|secret)_?(?:key|id)\s*[:=]\s*['"`](?:AKIA|A3T|AGPA|AIDA|AIPA|AKIA|ANPA|ANVA|AROA|ASIA|ATPA|AVPA)[0-9A-Z]{16}['"`]/i,
  // GitHub PAT
  /ghp_[0-9a-zA-Z]{36}/,
  // Stripe
  /(?:stripe|sk)_(?:live|test)_[0-9a-zA-Z]{24}/,
  // Slack
  /xox[baprs]-[0-9a-zA-Z-]{10,}/,
  // Generic high-entropy strings in key/token context
  /(?:api[_-]?key|token|secret|password|passwd)\s*[:=]\s*['"`][^'"`]{32,}['"`]/i,
  // Private key material assigned literally
  /(?:secret|private)\s*[:=]\s*['"`][^'"`]{20,}['"`]/i,
];

/** Quoted values assigned to credential-named identifiers, for entropy checks. */
export const SECRET_CONTEXT_REGEX = /(?:key|token|secret|password|passwd|credential)\s*[:=]\s*['"`]([^'"`]{16,})['"`]/gi;

/** Shannon entropy of a string — high values indicate a real secret. */
export function shannonEntropy(str: string): number {
  const freq: Record<string, number> = {};
  for (const c of str) freq[c] = (freq[c] ?? 0) + 1;
  const len = str.length;
  let entropy = 0;
  for (const count of Object.values(freq)) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

/** A file whose content matches a hardcoded-secret pattern. */
export function findSecretFile(content: string): "pattern" | "entropy" | null {
  if (SECRET_PATTERNS.some((regex) => regex.test(content))) return "pattern";
  let match: RegExpExecArray | null;
  while ((match = SECRET_CONTEXT_REGEX.exec(content)) !== null) {
    if (shannonEntropy(match[1] ?? "") > SECRET_ENTROPY_THRESHOLD) return "entropy";
  }
  return null;
}

/** Compute secrets score across files. */
export async function computeSecretsScore(
  cwd: string,
  files: string[],
): Promise<CategoryScore> {
  for (const relPath of files) {
    if (isDuplicationNoiseFile(relPath)) continue;
    const finding = await scanFileSecrets(cwd, relPath);
    if (finding !== null) return finding;
  }
  return { score: 10, max: 10, details: "No hardcoded secrets detected" };
}

async function scanFileSecrets(cwd: string, relPath: string): Promise<CategoryScore | null> {
  try {
    const finding = findSecretFile(await fsp.readFile(join(cwd, relPath), "utf-8"));
    if (finding === "pattern") {
      return { score: 0, max: 10, details: `Potential secret pattern found in ${relPath}` };
    }
    if (finding === "entropy") {
      return { score: 0, max: 10, details: `High-entropy secret-like string found in ${relPath}` };
    }
  } catch {
    // skip
  }
  return null;
}

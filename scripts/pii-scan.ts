#!/usr/bin/env tsx
/**
 * PII Scan (Gate: Observability)
 *
 * Per the observability standard, logs must not carry PII: a log line is
 * exported, shipped and retained far beyond the request that produced it, so
 * anything identifying a person in it becomes a data-protection incident
 * rather than a debug detail.
 *
 * This gate greps production sources for the shapes that leak PII into log
 * output and fails when a logger call appears to interpolate one of them.
 * It deliberately errs toward false positives: a hit is a prompt to read the
 * line, not a verdict.
 */
import { spawnSync } from 'node:child_process';

/**
 * Fields that identify a person. Matched as an identifier being handed to a
 * logger, e.g. `logger.info({ email })` or `logger.info("user", user.phone)`.
 */
const PII_FIELD = /(email|phone|mobile|ssn|socialSecurity|firstName|lastName|fullName|dateOfBirth|dob|address|passport|nationalId|idCard|creditCard|cardNumber|iban)\b/i;

/** Literal secrets that must never be logged. */
const SECRET_FIELD = /(password|passwd|secret|apiKey|accessToken|refreshToken|authorization|privateKey|credential)\b/i;

/** A logger call site. */
const LOGGER_CALL = /(logger|log|ctx\.logger|this\.logger)\s*\.\s*(trace|debug|info|warn|error|fatal)\s*\(/;

/** The logger implementations themselves are allowed to name these fields as redaction targets. */
const ALLOWED_PATHS = [
  'src/logger.ts',
  'src/extensions/context-logger',
  'src/extensions/rtk',
  'src/extensions/prompt-hooks',
  'src/extensions/master-tool/commands',
  'src/tools/',
];

/**
 * Deliberately no "it only says the word redacted" exemption.
 *
 * A line-level exemption sounds precise and is not: a call that interpolates
 * the value into the payload *and* writes "apiKey redacted" in the message
 * would pass. Distinguishing those needs an AST, which a grep gate does not
 * have, so the gate stays strict and a false positive costs one rewording
 * rather than a false negative costing an incident.
 */
function isRedactionAnnotation(_text: string): boolean {
  return false;
}

interface Finding {
  file: string;
  line: number;
  text: string;
  kind: 'pii' | 'secret';
}

function grep(pattern: RegExp): Array<{ file: string; line: number; text: string }> {
  const result = spawnSync(
    'grep',
    [
      '-r', '-n', '-E', '-i',
      '--include=*.ts',
      '--exclude-dir=node_modules',
      '--exclude-dir=dist',
      '--exclude-dir=coverage',
      '--exclude-dir=__tests__',
      '--exclude=*.test.ts',
      pattern.source,
      'src/',
    ],
    { encoding: 'utf-8', cwd: process.cwd() },
  );

  if (result.status !== 0 || !result.stdout.trim()) return [];

  return result.stdout
    .trim()
    .split('\n')
    .map((row) => {
      const firstColon = row.indexOf(':');
      const secondColon = row.indexOf(':', firstColon + 1);
      return {
        file: row.slice(0, firstColon),
        line: Number(row.slice(firstColon + 1, secondColon)),
        text: row.slice(secondColon + 1),
      };
    });
}

function isAllowed(file: string): boolean {
  return ALLOWED_PATHS.some((prefix) => file.startsWith(prefix));
}

function collect(pattern: RegExp, kind: 'pii' | 'secret'): Finding[] {
  return grep(pattern)
    .filter((hit) => LOGGER_CALL.test(hit.text))
    .filter((hit) => !isAllowed(hit.file))
    .filter((hit) => !isRedactionAnnotation(hit.text))
    .map((hit) => ({ ...hit, kind }));
}

function main(): void {
  console.log('=== Gate: PII & Secrets-in-Logs Scan ===');

  const findings: Finding[] = [...collect(PII_FIELD, 'pii'), ...collect(SECRET_FIELD, 'secret')];

  if (findings.length === 0) {
    console.log('✓ No PII or secret fields found at logger call sites');
    return;
  }

  console.error(`\n❌ ${findings.length} potential PII/secret field(s) at logger call sites:`);
  for (const f of findings) {
    console.error(`  [${f.kind}] ${f.file}:${f.line}  ${f.text.trim()}`);
  }
  console.error(
    '\nRedact these before logging (replace with a redaction marker) or remove them from the log payload.',
  );
  process.exit(1);
}

main();
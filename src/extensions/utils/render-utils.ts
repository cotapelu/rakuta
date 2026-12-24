#!/usr/bin/env node

/**
 * Render Utilities
 *
 * Shared helper functions for creating styled TUI Text components
 * and styled strings to reduce duplication across renderers.
 */

import type { Theme } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";

/**
 * Render an error message with error color styling.
 */
export function renderError(theme: Theme, message: string): Text {
  return new Text(theme.fg("error", message), 0, 0);
}

/**
 * Render a success message with success color styling.
 */
export function renderSuccess(theme: Theme, message: string): Text {
  return new Text(theme.fg("success", message), 0, 0);
}

/**
 * Render a muted/dimmed message.
 */
export function renderMuted(theme: Theme, message: string): Text {
  return new Text(theme.fg("muted", message), 0, 0);
}

/**
 * Render an accent-colored message.
 */
export function renderAccent(theme: Theme, message: string): Text {
  return new Text(theme.fg("accent", message), 0, 0);
}

/**
 * Render a warning-colored message.
 */
export function renderWarning(theme: Theme, message: string): Text {
  return new Text(theme.fg("warning", message), 0, 0);
}

/**
 * Sanitize user-provided text for safe terminal rendering.
 *
 * Strips every ANSI/VT escape sequence — CSI, OSC, DCS/APC/PM/SOS blocks and
 * two-character escapes — plus stray C0 control bytes and DEL, while keeping
 * tab, newline and carriage return. The block forms are matched *with* their
 * payload and terminator: consuming only the introducer would leave the
 * payload on screen, which is not a strip.
 */
// eslint-disable-next-line max-lines-per-function
export function sanitizeForTerminal(text: string): string {
  if (typeof text !== 'string') return '';
  return stripControlChars(stripTwoCharEscapes(stripCsiSequences(stripOscBlocks(text))));
}

function stripOscBlocks(text: string): string {
  // String-terminated blocks FIRST: OSC (ESC ]), DCS (ESC P), APC (ESC _),
  // PM (ESC ^), SOS (ESC X). The payload runs to BEL or ST (ESC \), and the
  // terminator is part of the match, so neither survives.
  // eslint-disable-next-line no-control-regex -- ANSI escape sequences are intentional
  return text.replace(/\x1b[\]P^X_][\s\S]*?(?:\x07|\x1b\\|$)/g, "");
}

function stripCsiSequences(text: string): string {
  // CSI: ESC [ ... final byte.
  return text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
}

function stripTwoCharEscapes(text: string): string {
  // Two-character escapes (ESC 7, ESC 8, ESC c, ESC D, ... ). The ESC-\\
  // pair was already consumed by the block rule above, so it never reaches
  // here and a DCS payload cannot be truncated into visible text.
  return text.replace(/\x1b[0-Za-z\\-_]/g, "");
}

function stripControlChars(text: string): string {
  // A lone ESC with nothing to pair with is still a control byte.
  // Remaining C0 controls except tab (0x09), newline (0x0a), CR (0x0d),
  // plus DEL (0x7f).
  return text.replace(/\x1b/g, "").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
}

/**
 * Sanitize an error message to avoid leaking internal paths.
 * Replaces absolute paths with relative or basename only.
 */
export function sanitizeErrorMessage(msg: string, cwd?: string): string {
  if (typeof msg !== 'string') return String(msg);
  let result = msg;
  if (cwd) {
    // Replace absolute cwd prefix (with or without trailing slash) with './'
    const normalizedCwd = cwd.replace(/\/$/, "");
    result = result.replace(new RegExp(normalizedCwd.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/?', 'g'), './');
  }
  // Replace common absolute path patterns (Unix) with the basename. The leading
  // boundary check keeps a relative 'src/a.ts' intact: the pattern must match
  // at a path boundary, not the tail of one.
  result = result.replace(/(^|[\s"'`([])\/([a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+\.(ts|js|tsx|jsx|json|mjs|cjs|md)\b/g, (_match, boundary: string, _dirs: string, _ext: string) => {
    const whole = _match.trim();
    const base = whole.slice(whole.lastIndexOf('/') + 1);
    return `${boundary}${base}`;
  });
  return result;
}

/**
 * Inline styled string helpers for embedding in larger text blocks.
 * These return the styled string directly (no Text wrapper).
 */
export function styleError(theme: Theme, message: string): string {
  return theme.fg("error", message);
}

export function styleSuccess(theme: Theme, message: string): string {
  return theme.fg("success", message);
}

export function styleMuted(theme: Theme, message: string): string {
  return theme.fg("muted", message);
}

export function styleAccent(theme: Theme, message: string): string {
  return theme.fg("accent", message);
}

export function styleWarning(theme: Theme, message: string): string {
  return theme.fg("warning", message);
}

export function styleText(theme: Theme, message: string): string {
  return theme.fg("text", message);
}

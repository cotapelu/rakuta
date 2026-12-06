#!/usr/bin/env node

/**
 * Render Utilities
 *
 * Shared helper functions for creating styled TUI Text components
 * and styled strings to reduce duplication across renderers.
 */

import { Text } from "@earendil-works/pi-tui";

/**
 * Render an error message with error color styling.
 */
export function renderError(theme: any, message: string): Text {
  return new Text(theme.fg("error", message), 0, 0);
}

/**
 * Render a success message with success color styling.
 */
export function renderSuccess(theme: any, message: string): Text {
  return new Text(theme.fg("success", message), 0, 0);
}

/**
 * Render a muted/dimmed message.
 */
export function renderMuted(theme: any, message: string): Text {
  return new Text(theme.fg("muted", message), 0, 0);
}

/**
 * Render an accent-colored message.
 */
export function renderAccent(theme: any, message: string): Text {
  return new Text(theme.fg("accent", message), 0, 0);
}

/**
 * Render a warning-colored message.
 */
export function renderWarning(theme: any, message: string): Text {
  return new Text(theme.fg("warning", message), 0, 0);
}

/**
 * Inline styled string helpers for embedding in larger text blocks.
 * These return the styled string directly (no Text wrapper).
 */
export function styleError(theme: any, message: string): string {
  return theme.fg("error", message);
}

export function styleSuccess(theme: any, message: string): string {
  return theme.fg("success", message);
}

export function styleMuted(theme: any, message: string): string {
  return theme.fg("muted", message);
}

export function styleAccent(theme: any, message: string): string {
  return theme.fg("accent", message);
}

export function styleWarning(theme: any, message: string): string {
  return theme.fg("warning", message);
}

export function styleText(theme: any, message: string): string {
  return theme.fg("text", message);
}

/**
 * Sanitize user-provided text for safe terminal rendering.
 *
 * Strips ANSI escape sequences to prevent terminal injection: a tool result, an
 * error message or a filename can carry a CSI or OSC sequence that repaints the
 * terminal — clear-screen, cursor repositions, a rewritten window title — and a
 * renderer that passes it through would let the data under it drive the TUI.
 */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;

/** OSC / DCS / APC / PM / SOS: introducer, payload, BEL- or ST-terminated. */
// eslint-disable-next-line no-control-regex
const STRING_ESCAPE = /\x1B[\]P^_X][^\x07\x1B]*(?:\x07|\x1B\\)/g;

/** CSI: ESC [ parameter bytes, intermediate bytes, final byte. */
// eslint-disable-next-line no-control-regex
const CSI_ESCAPE = /\x1B\[[0-?]*[ -/]*[@-~]/g;

/** Any other two-character escape: ESC 7 save-cursor, ESC c reset, ESC D, ESC E. */
// eslint-disable-next-line no-control-regex
const PAIRED_ESCAPE = /\x1B[0-~]/g;

export function sanitizeForTerminal(text: string): string {
  if (typeof text !== "string") return "";
  return text
    // Order matters: strip introduced blocks before the catch-all, so the
    // payload does not get eaten by the two-character rule.
    .replace(STRING_ESCAPE, "")
    .replace(CSI_ESCAPE, "")
    .replace(PAIRED_ESCAPE, "")
    .replace(CONTROL_CHARS, "");
}

/**
 * Sanitize an error message to avoid leaking internal paths.
 *
 * Replaces the working directory prefix with "./" and reduces remaining
 * absolute paths of the source files this project handles to their basename, so
 * an error shown to a user names the file rather than the whole machine layout.
 */
export function sanitizeErrorMessage(msg: string, cwd?: string): string {
  if (typeof msg !== "string") return String(msg);
  let result = msg;
  if (cwd) {
    // Replace absolute cwd prefix with './'
    result = result.replace(new RegExp(cwd.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "/?", "g"), "./");
  }
  // Reduce remaining ABSOLUTE source paths to their basename. The lookbehind
  // matters: without it the pattern also matches the tail of a relative path
  // ('src/a.ts' → the '/' of '/a.ts'), which eats the separator and yields
  // 'srca.ts'. Only a slash preceded by a boundary starts an absolute path.
  result = result.replace(
    /(?<![a-zA-Z0-9_./-])\/([a-zA-Z0-9_./-]+\.(ts|js|tsx|jsx|json))/g,
    (_match, path: string) => {
      const parts = path.split("/");
      return parts[parts.length - 1]; // basename only
    }
  );
  return result;
}

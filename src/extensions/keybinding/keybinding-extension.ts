#!/usr/bin/env node

/**
 * Keybinding Extension
 *
 * Enables user-defined keyboard shortcuts for slash commands.
 * Configuration: add `keybindings` to ~/.piclaw/config.json, e.g.
 * {
 *   "keybindings": {
 *     "team": "t",
 *     "settings": "s",
 *     "copy": "c",
 *     "providers": "p",
 *     "tree": "ctrl+r"
 *   }
 * }
 *
 * Shortcuts are active only in TUI mode and when the agent is idle.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { existsSync, readFileSync } from "fs";
import { join, dirname } from "path";
import { homedir } from "os";
import { logger } from "../../logger.js";

const AGENT_DIR = getAgentDir();
const CONFIG_DIR_NAME = dirname(AGENT_DIR).split(/[/\\]/).pop() || ".pi";

function loadKeybindings(): Record<string, string> {
  const configPath = join(homedir(), CONFIG_DIR_NAME, "config.json");
  if (!existsSync(configPath)) {
    return {};
  }
  try {
    const content = readFileSync(configPath, "utf-8");
    const config = JSON.parse(content);
    return config.keybindings || {};
  } catch (e) {
    logger.error("[KeybindingExtension] Failed to load config:", e);
    return {};
  }
}

/**"
 * Decode the modifier field of a CSI sequence into the tokens a binding spells.
 *
 * CSI encodes modifiers as `n` where `m = n - 1`, a 3-bit mask: 4 = ctrl,
 * 2 = alt, 1 = shift. The field is optional, so an absent or unparseable one
 * means "no modifier" rather than an error.
 */
function decodeModifiers(mod?: string): string[] {
  if (!mod) return [];
  const num = parseInt(mod, 10);
  if (isNaN(num)) return [];
  const m = num - 1;
  const mods: string[] = [];
  if (m & 4) mods.push("ctrl");
  if (m & 2) mods.push("alt");
  if (m & 1) mods.push("shift");
  return mods;
}

/** CSI `~`-terminated key numbers that name a function key. */
const TILDE_KEY_MAP: Record<string, string> = {
  "15": "f5",
  "17": "f6",
  "18": "f7",
  "19": "f8",
  "20": "f9",
  "21": "f10",
  "23": "f11",
  "24": "f12",
};

/**
 * Normalize a raw terminal byte sequence into the canonical key string a
 * binding is spelled with.
 *
 * `buildKeyToCmd` lower-cases the user's config, but the config may name keys a
 * single byte cannot carry: arrows, F1-F12, PageUp/Down, ctrl/alt/shift
 * combinations. Without this decode, those bindings are accepted and then never
 * match, because a terminal sends them as escape sequences rather than as the
 * characters the config spells.
 *
 * Returns `null` for a sequence that carries no key the extension can act on,
 * so the caller passes it to the terminal unchanged.
 */
export function normalizeTerminalKey(data: string): string | null {
  if (data.length === 1) {
    const code = data.charCodeAt(0);
    if (code === 27) return null; // escape, ignore
    if (code >= 1 && code <= 26) {
      const letter = String.fromCharCode(code + 96);
      return `ctrl+${letter}`;
    }
    return data.toLowerCase();
  }

  if (!data.startsWith("\x1b")) return null;

  // SS3 function keys F1-F4
  if (data.length === 3 && data[1] === "O") {
    const ss3Map: Record<string, string> = { P: "f1", Q: "f2", R: "f3", S: "f4" };
    const key = ss3Map[data[2]];
    if (key) return key;
  }

  // CSI sequences
  const csi = data.slice(2); // strip \x1b[
  // Simple arrows
  const simpleArrow: Record<string, string> = { A: "up", B: "down", C: "right", D: "left" };
  if (simpleArrow[csi]) return simpleArrow[csi];

  const m = csi.match(/^(\d+)?(?:(;)(\d+))?([A-Za-z~])$/);
  if (!m) return null;
  const keyNum = m[1];
  const mod = m[3];
  const final = m[4];
  let base: string | null = null;
  if (final === "A") base = "up";
  else if (final === "B") base = "down";
  else if (final === "C") base = "right";
  else if (final === "D") base = "left";
  else if (final === "H") base = "home";
  else if (final === "F") base = "end";
  else if (final === "~" && keyNum !== undefined && TILDE_KEY_MAP[keyNum]) base = TILDE_KEY_MAP[keyNum];
  if (base) {
    const mods = decodeModifiers(mod);
    if (mods.length > 0) return `${mods.join("+")}+${base}`;
    return base;
  }

  return null;
}

function buildKeyToCmd(bindings: Record<string, string>): Map<string, string> {
  const keyToCmd = new Map<string, string>();
  for (const [cmd, key] of Object.entries(bindings)) {
    if (typeof key === "string" && key.length > 0) {
      const normalized = key.toLowerCase();
      keyToCmd.set(normalized, cmd);
    }
  }
  return keyToCmd;
}

function handleInputData(api: ExtensionAPI, data: string, keyToCmd: Map<string, string>, ctx: ExtensionContext): { consume: boolean } | undefined {
  if (!ctx.isIdle() || !ctx.hasUI) return;
  // Decode the sequence before matching: a binding spelled `f5`, `up` or
  // `ctrl+alt+left` arrives as an escape sequence, not as those characters.
  const received = normalizeTerminalKey(data);
  if (received === null) return;
  const cmd = keyToCmd.get(received);
  if (!cmd) return;
  try {
    api.sendUserMessage(`/${cmd}`);
  } catch (err: any) {
    ctx.ui.notify(`Failed to execute ${cmd}: ${err?.message || "unknown error"}`, 'error');
  }
  return { consume: true };
}

export function registerKeybindingExtension(api: ExtensionAPI): void {
  api.on('session_start', async (_event, ctx: ExtensionContext) => {
    const bindings = loadKeybindings();
    const keyToCmd = buildKeyToCmd(bindings);
    if (keyToCmd.size === 0) return;
    const unsubscribe = ctx.ui.onTerminalInput((data) => handleInputData(api, data, keyToCmd, ctx));
    api.on('session_shutdown', () => unsubscribe());
  });
}

#!/usr/bin/env node

/**
 * Keybinding Extension
 *
 * Enables user-defined keyboard shortcuts for slash commands.
 * Configuration: add `keybindings` to ~/.pi/config.json, e.g.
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

import { type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";
import { promises as fsp } from "node:fs";
import { join, dirname } from "path";
import { homedir } from "os";
import { createLogger } from '../utils/logger.js';

// Key modifier bit masks (bitfield: ctrl=4, alt=2, shift=1)
const MOD_CTRL = 4;
const MOD_ALT = 2;
const MOD_SHIFT = 1;

// Control character codes
const ESC_KEY_CODE = 27;
const MIN_CTRL_CHAR_CODE = 1;
const MAX_CTRL_CHAR_CODE = 26;
const CTRL_CHAR_OFFSET = 96;
const SS3_KEY_LENGTH = 3;

// Regex match group indices
const MATCH_KEYNUM_INDEX = 1;
const MATCH_MOD_INDEX = 2;
const MATCH_FINAL_INDEX = 3;
const CSI_DATA_INDEX = 1;

// The dot-directory is derived from the SDK's own agent dir: its parent is the
// config directory. Importing a `CONFIG_DIR_NAME` constant couples this module
// to an export that is absent from some SDK builds (finding N-100).

// eslint-disable-next-line node/no-sync -- sync fs used for config file reads at module scope
const CONFIG_DIR_NAME = () => dirname(getAgentDir()).split(/[/\\]/).pop() ?? ".pi";

async function loadKeybindings(): Promise<Record<string, string>> {
  const configPath = join(homedir(), CONFIG_DIR_NAME(), "config.json");
  try {
    await fsp.access(configPath);
    const content = await fsp.readFile(configPath, "utf-8");
    const config = JSON.parse(content) as { keybindings?: Record<string, string> };
    return config.keybindings ?? {};
  } catch (e) {
    log.warn("Failed to load config:", e);
    return {};
  }
}

function decodeModifiers(mod?: string): string[] {
  if (!mod) return [];
  const num = parseInt(mod, 10);
  if (isNaN(num)) return [];
  const m = num - 1;
  const mods: string[] = [];
  if ((m & MOD_CTRL) !== 0) mods.push("ctrl");
  if ((m & MOD_ALT) !== 0) mods.push("alt");
  if ((m & MOD_SHIFT) !== 0) mods.push("shift");
  return mods;
}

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

function normalizeSingleChar(data: string): string | null {
  const code = data.charCodeAt(0);
  if (code === ESC_KEY_CODE) return null; // escape, ignore
  if (code >= MIN_CTRL_CHAR_CODE && code <= MAX_CTRL_CHAR_CODE) {
    const letter = String.fromCharCode(code + CTRL_CHAR_OFFSET);
    return `ctrl+${letter}`;
  }
  return data.toLowerCase();
}

function normalizeSS3Key(data: string): string | null {
  const ss3Map: Record<string, string> = { P: 'f1', Q: 'f2', R: 'f3', S: 'f4' };
  return ss3Map[data[2] ?? ''] ?? null;
}

function mapFinalToBase(final: string, keyNum: string | undefined): string | null {
  const simpleArrow: Record<string, string> = { A: 'up', B: 'down', C: 'right', D: 'left' };
  if (simpleArrow[final]) return simpleArrow[final];
  if (final === 'H') return 'home';
  if (final === 'F') return 'end';
  if (final === '~' && keyNum && TILDE_KEY_MAP[keyNum]) return TILDE_KEY_MAP[keyNum] ?? null;
  return null;
}

function normalizeCSIKey(csi: string): string | null {
  const simpleArrow: Record<string, string> = { A: 'up', B: 'down', C: 'right', D: 'left' };
  if (simpleArrow[csi]) return simpleArrow[csi];

  const m = csi.match(/^(\d+)?(?:;(\d+))?([A-Za-z~])$/);
  if (!m) return null;

  const keyNum = m[MATCH_KEYNUM_INDEX];
  const mod = m[MATCH_MOD_INDEX];
  const final = m[MATCH_FINAL_INDEX];
  if (final === undefined) return null;
  const base = mapFinalToBase(final, keyNum);
  if (!base) return null;

  const mods = decodeModifiers(mod);
  if (mods.length > 0) return `${mods.join('+')}+${base}`;
  return base;
}

export function normalizeTerminalKey(data: string): string | null {
  if (data.length === 1) return normalizeSingleChar(data);
  if (!data.startsWith('\x1b')) return null;

  // SS3 function keys F1-F4
  if (data.length === SS3_KEY_LENGTH && data[CSI_DATA_INDEX] === 'O') return normalizeSS3Key(data);

  // CSI sequences
  const csi = data.slice(2); // strip \x1b[
  return normalizeCSIKey(csi);
}

function buildKeyToCmdMap(bindings: Record<string, string>): Map<string, string> {
  const keyToCmd = new Map<string, string>();
  for (const [cmd, key] of Object.entries(bindings)) {
    if (typeof key === 'string' && key.length > 0) {
      keyToCmd.set(key.toLowerCase(), cmd);
    }
  }
  return keyToCmd;
}

function registerInputListener(
  keyToCmd: Map<string, string>,
  api: ExtensionAPI,
  ctx: ExtensionContext,
): () => void {
  const unsubscribe = ctx.ui.onTerminalInput((data) => {
    const result = handleTerminalInput(keyToCmd, api, ctx, data);
    return result;
  });
  return unsubscribe;
}

/** Xử lý một sự kiện input terminal. Trả về { consume: true } nếu đã xử lý. */
function handleTerminalInput(
  keyToCmd: Map<string, string>,
  api: ExtensionAPI,
  ctx: ExtensionContext,
  data: unknown,
): { consume: boolean } | undefined {
  if (!ctx.isIdle() || !ctx.hasUI) {
    return undefined;
  }
  const normalizedReceived = normalizeTerminalKey(data as string);
  if (!normalizedReceived) {
    return undefined;
  }
  // BẮT BUỘC phải có modifier ctrl+shift mới kích hoạt lệnh slash.
  // Tránh nhấn nhầm phím đơn (c, t, s, p…) khi đang gõ văn bản bình thường.
  // Các tổ hợp này không trùng với reserved keybinding của lib pi-coding-agent.
  const parts = normalizedReceived.split('+');
  const hasCtrl = parts.includes('ctrl');
  const hasShift = parts.includes('shift');
  if (!hasCtrl || !hasShift) {
    return undefined;
  }
  const cmd = keyToCmd.get(normalizedReceived);
  if (!cmd) {
    return undefined;
  }
  return executeTerminalCmd(api, ctx, cmd);
}

function executeTerminalCmd(api: ExtensionAPI, ctx: ExtensionContext, cmd: string): { consume: boolean } | undefined {
  try {
    api.sendUserMessage(`/${cmd}`);
  } catch (err: unknown) {
    ctx.ui.notify(`Failed to execute ${cmd}: ${(err as Error).message || 'unknown error'}`, 'error');
  }
  return { consume: true };
}

export function registerKeybindingExtension(api: ExtensionAPI): void {
  api.on('session_start', async (_event, ctx: ExtensionContext) => {
    const bindings = await loadKeybindings();
    const keyToCmd = buildKeyToCmdMap(bindings);

    if (keyToCmd.size === 0) {
      return;
    }

    const unsubscribe = registerInputListener(keyToCmd, api, ctx);

    api.on('session_shutdown', () => {
      unsubscribe();
    });
  });
}


const log = createLogger('keybinding');

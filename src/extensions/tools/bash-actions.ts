#!/usr/bin/env node
/**
 * Bash Action - Minimal, powerful.
 * Two actions: shell (arbitrary bash) + glob (find files).
 *
 * The public facade: the executor class lives in bash-executor.ts and the tool
 * layer (prompt contract, meta commands, renderers, built-in actions,
 * registration) in bash-tool.ts, so this module re-exports both and imports
 * neither of them back. Extracted in Cycles 32 (tool layer) and 35 (executor).
 */

import type { BashAction, BashResult } from './bash-action-types.js';
import { BashActionExecutor } from './bash-executor.js';
import {
  createBashActionTool,
  registerBashAction,
  serializeAction,
} from './bash-tool.js';

// The types stay importable from here: external code and tests import them
// from the entry module, and bash-action-types.ts is the single definition.
export type { BashAction, BashResult };

export { BashActionExecutor };

export { createBashActionTool, registerBashAction, serializeAction };

export default {
  registerBashAction,
  BashActionExecutor,
  createBashActionTool,
  serializeAction,
};

// ============================================================================
// 1. IMPORTS
// ============================================================================

import type { ExtensionAPI, ExtensionContext, PromptTemplate } from '@earendil-works/pi-coding-agent';
import { createLogger } from '../utils/logger.js';
import { getBuiltinPrompt, getAllBuiltinPrompts } from './prompts/index.js';
import { createGoalCommand } from './goal-command.js';

const logger = createLogger('PromptHook');

const MAX_PROMPT_ARG_CHARS = 10000;

// ============================================================================
// 2. PUBLIC API
// ============================================================================

/**
 * Main extension factory
 */
export default function(pi: ExtensionAPI): void {
  logger.info('Extension loaded');
  pi.registerCommand('goal', createGoalCommand(pi));
  pi.registerCommand('prompt', createPromptCommand(pi));
}

function createPromptCommand(pi: ExtensionAPI) {
  const prompts = getAllBuiltinPrompts();
  return {
    description: 'Execute a built-in prompt with optional argument substitution. Usage: /prompt <prompt-name> [args...]',
    getArgumentCompletions: (prefix: string) => buildCompletionSuggestions(prompts, prefix),
    handler: async (_argsString: string, ctx: ExtensionContext) => {
      await handlePromptCommand(_argsString, ctx, prompts, pi);
    },
  };
}

function buildCompletionSuggestions(prompts: PromptTemplate[], prefix: string): Array<{ label: string; value: string; description: string }> {
  return prompts
    .filter(p => p.name.startsWith(prefix))
    .map(p => ({
      label: p.name,
      value: p.name,
      description: p.description,
    }));
}

// ============================================================================
// 3. PRIVATE IMPLEMENTATION
// ============================================================================

/**
 * Parses a command line string into arguments, respecting quoted strings.
 * @param input - Raw input string
 * @returns Array of argument strings
 */
export function parseCommandArgs(input: string): string[] {
  const result: string[] = [];
  const regex = /[^\s"']+|"([^"]*)"|'([^']*)'/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(input)) !== null) {
    if (match[1] !== undefined) {
      result.push(match[1]);
    } else if (match[2] !== undefined) {
      result.push(match[2]);
    } else {
      result.push(match[0]);
    }
  }
  return result;
}

/**
 * Sanitize args: strip control characters (keep newlines/tabs) and cap length
 * to prevent injection through prompt templates.
 */
function sanitizePromptArgs(args: string[]): string[] {
  return args.map(arg => {
    if (typeof arg !== 'string') return '';
    // Remove control characters (except newlines/tabs) and limit to 10000 chars
    // eslint-disable-next-line no-control-regex
    return arg.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').slice(0, MAX_PROMPT_ARG_CHARS);
  });
}

/** $1..$N positional args (1-indexed), missing -> empty string. */
function substitutePositional(content: string, args: string[]): string {
  return content.replace(/\$(\d+)/g, (_match, n) => {
    const num = String(n ?? '');
    const index = parseInt(num, 10) - 1;
    const val = args[index];
    return index >= 0 && index < args.length && val !== undefined ? val : '';
  });
}

/** $@ / $ARGUMENTS: every argument joined by spaces. */
function substituteAllArgs(content: string, args: string[]): string {
  return content.replace(/\$(?:@|ARGUMENTS)/g, () => args.join(' '));
}

/** ${N:-default}: arg N if present and non-empty, else the default. */
function substituteDefaults(content: string, args: string[]): string {
  return content.replace(/\$\{(\d+):-(.*?)\}/g, (_match: string, n: string, def: string) => {
    const index = parseInt(n, 10) - 1;
    const arg = args[index];
    return (arg !== undefined && arg !== '') ? arg : def;
  });
}

/** ${@:N} / ${@:N:L}: slice of the argument list (1-indexed, optional length). */
function substituteSlices(content: string, args: string[]): string {
  return content.replace(/\$\{@:(\d+)(?::(\d+))?\}/g, (_match, startStr, lenStr) => {
    const start = parseInt(String(startStr ?? ''), 10) - 1;
    if (start < 0) return '';
    const length = lenStr !== undefined && lenStr !== '' ? parseInt(String(lenStr), 10) : undefined;
    const slice = length !== undefined ? args.slice(start, start + length) : args.slice(start);
    return slice.join(' ');
  });
}

/**
 * Substitutes placeholders in content with provided arguments.
 *
 * Placeholders:
 * - $1, $2, ...: positional args (1-indexed), missing -> empty string
 * - $@ or $ARGUMENTS: all args joined by space
 * - ${N:-default}: arg N if present and non-empty, else default
 * - ${@:N}: slice from N (1-indexed) to end
 * - ${@:N:L}: slice from N with length L
 *
 * @param content - Template content
 * @param args - Argument values
 * @returns Substituted string
 */
export function substitutePromptArgs(content: string, args: string[]): string {
  const sanitizedArgs = sanitizePromptArgs(args);
  return substituteSlices(
    substituteDefaults(
      substituteAllArgs(substitutePositional(content, sanitizedArgs), sanitizedArgs),
      sanitizedArgs,
    ),
    sanitizedArgs,
  );
}

/** Xử lý lệnh /prompt: parse args, tìm prompt, substitute và gửi. */
async function handlePromptCommand(
  argsString: string,
  ctx: ExtensionContext,
  prompts: PromptTemplate[],
  pi: ExtensionAPI
): Promise<void> {
  if (argsString.length === 0) {
    return showPromptUsage(ctx, prompts);
  }
  const parts = argsString.split(/\s+/);
  const promptName = parts[0] ?? '';
  const promptArgs = parts.slice(1);
  const prompt = getBuiltinPrompt(promptName);
  if (prompt === undefined) {
    return showPromptNotFound(ctx, prompts, promptName);
  }
  await executePromptCommand(prompt, promptArgs, pi, ctx);
}

function showPromptUsage(ctx: ExtensionContext, prompts: PromptTemplate[]): void {
  const names = prompts.map(p => p.name).join(', ');
  ctx.ui.notify(`Usage: /prompt <prompt-name> [args...]\nAvailable prompts: ${names}`, 'info');
}

function showPromptNotFound(ctx: ExtensionContext, prompts: PromptTemplate[], promptName: string): void {
  const names = prompts.map(p => p.name).join(', ');
  ctx.ui.notify(`Prompt "${promptName}" not found. Available: ${names}`, 'error');
}

async function executePromptCommand(prompt: PromptTemplate, promptArgs: string[], pi: ExtensionAPI, ctx: ExtensionContext): Promise<void> {
  await Promise.resolve();
  try {
    const content = substitutePromptArgs(prompt.content, promptArgs);
    pi.sendUserMessage(content);
  } catch (err) {
    if (err instanceof Error) {
      ctx.ui.notify(`Error: ${err.message}`, 'error');
    } else {
      ctx.ui.notify(`Unexpected error: ${String(err)}`, 'error');
    }
    return;
  }
  return;
}

import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { createLogger } from '../utils/logger.js';
import { getAllBuiltinPrompts } from './prompts/index.js';
import { createGoalCommand } from './goal-command.js';
import { createPromptCommand } from './prompt-command.js';

const logger = createLogger('PromptHook');

/**
 * Main extension factory
 */
export default function(pi: ExtensionAPI): void {
  logger.info('Extension loaded');

  const prompts = getAllBuiltinPrompts();

  // Command: /goal - reads GOAL.md from project root
  pi.registerCommand('goal', createGoalCommand(pi));

  // Command: /prompt - execute built-in prompts with argument substitution
  pi.registerCommand(
    'prompt',
    createPromptCommand({
      pi,
      prompts,
      parseArgs: parseCommandArgs,
      substituteArgs: substitutePromptArgs,
    }),
  );
}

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
  let result = content;
  result = substitutePositional(result, args);
  result = result.replace(/\$(?:@|ARGUMENTS)/g, () => args.join(' '));
  result = substituteWithDefault(result, args);
  result = substituteSlice(result, args);
  return result;
}

/** Replace $1, $2, ... positional placeholders (1-indexed, missing -> empty string). */
function substitutePositional(content: string, args: string[]): string {
  return content.replace(/\$([0-9]+)/g, (_match, n) => {
    const index = parseInt(String(n ?? ''), 10) - 1;
    return positionalValue(args, index);
  });
}

/** Return the arg at index, or empty string if out of range or undefined. */
function positionalValue(args: string[], index: number): string {
  const val = args[index];
  return index >= 0 && index < args.length && val !== undefined ? val : '';
}

/** Replace ${N:-default} with arg N if present and non-empty, else default. */
function substituteWithDefault(content: string, args: string[]): string {
  return content.replace(/\$\{([0-9]+):-(.*?)\}/g, (_match: string, n: string, def: string) => {
    const index = parseInt(n, 10) - 1;
    const arg = args[index];
    return argValueOrDefault(arg, def);
  });
}

/** Return arg if present and non-empty, else default. */
function argValueOrDefault(arg: string | undefined, def: string): string {
  return arg !== undefined && arg !== '' ? arg : def;
}

/** Replace ${@:N} and ${@:N:L} with a slice of args joined by space. */
function substituteSlice(content: string, args: string[]): string {
  return content.replace(/\$\{@:([0-9]+)(?::([0-9]+))?\}/g, (_match, startStr, lenStr) => {
    const start = parseInt(String(startStr ?? ''), 10) - 1;
    if (start < 0) return '';
    const length = lenStr !== undefined && lenStr !== '' ? parseInt(String(lenStr), 10) : undefined;
    const slice = length !== undefined ? args.slice(start, start + length) : args.slice(start);
    return slice.join(' ');
  });
}

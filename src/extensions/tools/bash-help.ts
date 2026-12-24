/**
 * The bash_action help text: one action's full help, or the general index.
 * Extracted from bash-actions.ts (Cycle 32, P0 God Object burn-down step 3).
 *
 * These functions read the executor's registries but never mutate them, so
 * they are pure formatters over (action, metrics) pairs — testable without an
 * executor at all.
 */

import type { BashAction } from './bash-action-types.js';
import type { Metrics } from './bash-data-structures.js';

const ACTION_NAME_WIDTH = 15;

/** The argument lines of the help of one action. */
export function buildActionArguments(action: BashAction): string[] {
  const schema = action.schema as { properties?: Record<string, unknown>; required?: string[] } | undefined;
  if (!schema?.properties) return [];
  const props = schema.properties;
  const required = schema.required ?? [];
  const lines = ['\nArguments:'];
  for (const [key, prop] of Object.entries(props)) {
    const req = required.includes(key) ? '*' : '';
    const propObj = prop as Record<string, unknown> | undefined;
    const propType = propObj && typeof propObj['type'] === 'string' ? propObj['type'] : 'any';
    const propDesc = prop && typeof prop === 'object' && 'description' in prop ? String(prop.description) : '';
    lines.push(`  ${key}${req} (${propType}): ${propDesc}`);
  }
  return lines;
}

/** The metrics line of the help of one action. */
export function buildActionMetrics(metrics: Metrics | undefined): string[] {
  if (!metrics) return [];
  return [`\nMetrics: runs=${metrics.count}, avg=${Math.round(metrics.avgDuration)}ms, errors=${metrics.errors}`];
}

/** The option lines of the help of one action. */
export function buildActionOptions(action: BashAction): string[] {
  if (!action.options) return [];
  const lines = ['\nOptions:'];
  if (action.options.cache) lines.push(`  Cache: TTL=${action.options.cache.ttl}ms`);
  if (action.options.rateLimit) {
    lines.push(
      `  Rate limit: ${action.options.rateLimit.max}/${action.options.rateLimit.windowMs}ms`
    );
  }
  if (action.options.timeout) lines.push(`  Timeout: ${action.options.timeout}ms`);
  return lines;
}

/** The full help of one action. */
export function buildSingleActionHelp(
  actionName: string,
  action: BashAction,
  metrics: Metrics | undefined
): string {
  const lines: string[] = [`=== ${actionName} ===`, `\nDescription: ${action.description}`];
  lines.push(...buildActionArguments(action));
  lines.push(...buildActionMetrics(metrics));
  lines.push(...buildActionOptions(action));
  return lines.join('\n');
}

/** The index of every action, with run counts. */
export function buildGeneralHelp(
  actions: BashAction[],
  metrics: Map<string, Metrics>
): string {
  let output = `Bash Action (${actions.length} actions):\n\n`;
  for (const action of actions) {
    const m = metrics.get(action.name);
    output += `• ${action.name.padEnd(ACTION_NAME_WIDTH)} ${action.description}`;
    if (m) output += ` [${m.count} runs]`;
    output += '\n';
  }
  output += '\nUse bash_action({ action: "<name>", args: {...} })';
  return output;
}
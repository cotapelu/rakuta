#!/usr/bin/env node
/**
 * master_tool.stats command
 *
 * Returns executor statistics: registered commands, total executions, success rate,
 * command-specific count and average duration, recent errors, cache stats.
 */

import type { CommandMetadata, CommandResult } from '../../types/command-module.js';
import { getRegistry } from '../../master-tool.js';

const MS_PER_SECOND = 1000;
const DURATION_DECIMAL_PLACES = 6;

interface CacheStats {
  size: number;
  hits: number;
  misses: number;
}

interface CommandStat {
  command: string;
  count: number;
  avgDuration: number;
}

interface RecentError {
  command: string;
  error: string;
  count: number;
}

interface Stats {
  registeredCommands: number;
  cacheStats: CacheStats;
  recentErrors: RecentError[];
  totalExecutions: number;
  successRate: number;
  commandStats: CommandStat[];
}

export const metadata: CommandMetadata = {
  name: 'master_tool.stats',
  category: 'master',
  description: 'Show CommandExecutor statistics (executions, success rate, command latency)',
  examples: [
    'master_tool({ command: "master_tool.stats", args: {} })',
    'master_tool({ command: "master_tool.stats", args: { format: "json" } })',
    'master_tool({ command: "master_tool.stats", args: { format: "prometheus" } })'
  ],
  tags: ['observability', 'metrics']
};

export const schema = {
  type: 'object',
  properties: {
    format: { type: 'string', enum: ['text', 'json', 'prometheus'], default: 'text' }
  }
};

function formatPrometheus(stats: Stats): string[] {
  const lines: string[] = [];
  lines.push(...formatExecutions(stats));
  lines.push(...formatErrors(stats));
  lines.push(...formatDurations(stats));
  lines.push(...formatCache(stats));
  lines.push(...formatRegistered(stats));
  return lines;
}

function formatExecutions(stats: Stats): string[] {
  return [
    '# HELP jf_command_executions_total Total number of command executions',
    '# TYPE jf_command_executions_total counter',
    `jf_command_executions_total ${stats.totalExecutions}`,
    ''
  ];
}

function formatErrors(stats: Stats): string[] {
  const lines: string[] = [];
  lines.push('# HELP jf_command_errors_total Total number of command errors');
  lines.push('# TYPE jf_command_errors_total counter');
  for (const e of stats.recentErrors) {
    const error = String(e.error).replace(/['"]/g, '').replace(/\\/g, '/');
    lines.push(`jf_command_errors_total{command="${e.command}",error="${error}"} ${e.count}`);
  }
  lines.push('');
  return lines;
}

function formatDurations(stats: Stats): string[] {
  const lines: string[] = [];
  lines.push('# HELP jf_command_duration_seconds_total Total duration of command executions in seconds');
  lines.push('# TYPE jf_command_duration_seconds_total counter');
  for (const cs of stats.commandStats) {
    const seconds = (cs.count * cs.avgDuration) / MS_PER_SECOND;
    lines.push(`jf_command_duration_seconds_total{command="${cs.command}"} ${seconds.toFixed(DURATION_DECIMAL_PLACES)}`);
  }
  lines.push('');
  return lines;
}

function formatCache(stats: Stats): string[] {
  return [
    '# HELP jf_command_cache_hits_total Number of cache hits',
    '# TYPE jf_command_cache_hits_total counter',
    `jf_command_cache_hits_total ${stats.cacheStats.hits}`,
    '',
    '# HELP jf_command_cache_misses_total Number of cache misses',
    '# TYPE jf_command_cache_misses_total counter',
    `jf_command_cache_misses_total ${stats.cacheStats.misses}`,
    ''
  ];
}

function formatRegistered(stats: Stats): string[] {
  return [
    '# HELP jf_command_registered_total Number of registered commands',
    '# TYPE jf_command_registered_total gauge',
    `jf_command_registered_total ${stats.registeredCommands}`,
    ''
  ];
}

/** The per command statistics lines. */
function formatCommandStats(commandStats: CommandStat[]): string[] {
  return commandStats.map((cs) =>
    `  ${cs.command}: ${cs.count} execs, avg ${cs.avgDuration.toFixed(2)}ms`
  );
}

/** The recent errors of the report. */
function formatRecentErrors(recentErrors: RecentError[]): string[] {
  if (recentErrors.length === 0) return ['  (none)'];
  return recentErrors.map((e) => `  ${e.command}: ${e.count} errors – ${e.error}`);
}

/** The human readable statistics report. */
function formatStats(stats: Stats): string {
  const lines = [
    '📊 CommandExecutor Statistics',
    '',
    `Registered commands: ${stats.registeredCommands}`,
    `Total executions: ${stats.totalExecutions}`,
    `Success rate: ${stats.successRate}%`,
    '',
    'Command Stats (count, avg ms):',
    ...formatCommandStats(stats.commandStats),
    '',
    `Cache: ${stats.cacheStats.size} entries, ${stats.cacheStats.hits} hits, ${stats.cacheStats.misses} misses`,
    '',
    'Recent Errors (top 10):',
    ...formatRecentErrors(stats.recentErrors)
  ];
  return lines.join('\n');
}

/** The statistics in the requested format. */
function formatStatsByFormat(stats: Stats, format: string): string {
  if (format === 'json') return JSON.stringify(stats, null, 2);
  if (format === 'prometheus') return formatPrometheus(stats).join('\n');
  return formatStats(stats);
}

/** The result of a missing registry. */
function unavailableResult(): CommandResult {
  return {
    code: 1,
    stdout: '',
    stderr: 'Command registry not initialized',
    data: { error: 'registry_unavailable' }
  };
}

export async function execute(args: { format?: string }, _cwd: string, _signal: AbortSignal | undefined, _ctx: unknown): Promise<CommandResult> {
  await Promise.resolve();
  try {
    const registry = getRegistry() as { getStats: () => Stats } | null;
    if (registry === null) {
      return unavailableResult();
    }
    const stats: Stats = registry.getStats();
    return { code: 0, stdout: formatStatsByFormat(stats, args.format ?? 'text'), stderr: '' };
  } catch (err: unknown) {
    const errResult: CommandResult = {
      code: 1,
      stdout: '',
      stderr: 'Error retrieving stats: ' + (err instanceof Error ? err.message : String(err)),
      data: { error: 'stats_failed' }
    };
    return errResult;
  }
}

export default { execute, schema, metadata };

#!/usr/bin/env node

/**
 * System Info Command - Simple version
 *
 * Collects basic system information.
 * Category: system
 */

import { Type } from "typebox";
import * as os from "node:os";
import { Text } from "@earendil-works/pi-tui";
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";

const KB_BYTES = 1024;
const MB_BYTES = KB_BYTES * KB_BYTES;
const SECONDS_PER_DAY = 86400;
const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_MINUTE = 60;
const PERCENT_BASE = 100;
const BAR_LENGTH = 20;
const LINE_WIDTH = 40;

export const metadata = {
  name: "system.info",
  category: "system",
  description: "Display basic system information (OS, CPU, memory, Node.js)",
  longDescription: `
Collects system information:
- OS: platform, arch, hostname
- CPU: model, cores
- Memory: total, free, used, usage %
- Node.js: version, uptime
  `.trim(),
  examples: [
    "master_tool({ command: 'system.info', args: {} })",
    "master_tool({ command: 'system.info', args: { detailed: true } })"
  ],
  tags: ["system", "monitoring"],
  permissions: []
};

export const schema = Type.Object({
  detailed: Type.Optional(Type.Boolean({ description: "Include more details" }))
}, { additionalProperties: false });

interface SystemInfo {
  platform: string;
  arch: string;
  hostname: string;
  cpu: {
    model: string;
    cores: number;
  };
  memory: {
    totalMB: number;
    freeMB: number;
    usedMB: number;
    usagePercent: number;
  };
  node: {
    version: string;
    uptime: number; // seconds
  };
}

export async function execute(
  args: { detailed?: boolean },
  _cwd: string,
  _signal?: AbortSignal,
  _ctx?: ExtensionContext
): Promise<{ code: number; stdout: string; stderr: string; data?: SystemInfo }> {
  await Promise.resolve();
  try {
    const info = collectSystemInfo();
    const output = formatOutput(info, args.detailed);
    return { code: 0, stdout: output, stderr: "", data: info };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { code: 1, stdout: "", stderr: `system.info error: ${message}` };
  }
}

/** Thu thập thông tin hệ thống. */
function collectSystemInfo(): SystemInfo {
  const cpus = os.cpus();
  const totalmem = os.totalmem();
  const freemem = os.freemem();
  const usedmem = totalmem - freemem;
  return {
    platform: os.platform(),
    arch: os.arch(),
    hostname: os.hostname(),
    cpu: buildCpuInfo(cpus),
    memory: buildMemoryInfo(totalmem, freemem, usedmem),
    node: {
      version: process.version,
      uptime: os.uptime()
    }
  };
}

function buildCpuInfo(cpus: readonly { model?: string; speed?: number; times?: Record<string, number> }[]): { model: string; cores: number } {
  return {
    model: cpus[0]?.model ?? "Unknown",
    cores: cpus.length
  };
}

function buildMemoryInfo(totalmem: number, freemem: number, usedmem: number): { totalMB: number; freeMB: number; usedMB: number; usagePercent: number } {
  return {
    totalMB: Math.round(totalmem / MB_BYTES),
    freeMB: Math.round(freemem / MB_BYTES),
    usedMB: Math.round(usedmem / MB_BYTES),
    usagePercent: Number(((usedmem / totalmem) * PERCENT_BASE).toFixed(1))
  };
}

function formatOutput(info: SystemInfo, detailed?: boolean): string {
  const lines: string[] = buildSystemInfoLines(info);
  if (detailed !== undefined && detailed) {
    lines.push("", "📊 Detailed:", ...buildDetailedInfoLines(info));
  }
  return lines.join("\n");
}

function buildSystemInfoLines(info: SystemInfo): string[] {
  return [
    "🖥️  System Information",
    "─".repeat(LINE_WIDTH),
    "",
    `OS:     ${info.platform} (${info.arch})`,
    `Host:   ${info.hostname}`,
    `CPU:    ${info.cpu.model}`,
    `        ${info.cpu.cores} cores`,
    `Memory: ${info.memory.usedMB}MB / ${info.memory.totalMB}MB (${info.memory.usagePercent}%)`,
    `Node:   ${info.node.version}`,
    `Uptime: ${formatUptime(info.node.uptime)}`
  ];
}

function buildDetailedInfoLines(info: SystemInfo): string[] {
  return [
    `  Total memory: ${info.memory.totalMB} MB`,
    `  Free memory:  ${info.memory.freeMB} MB`,
    `  Used memory:  ${info.memory.usedMB} MB`
  ];
}

function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / SECONDS_PER_DAY);
  const hours = Math.floor((seconds % SECONDS_PER_DAY) / SECONDS_PER_HOUR);
  const mins = Math.floor((seconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

// Optional custom renderer
export function renderResult(
  result: { code: number; stdout: string; stderr: string; data?: SystemInfo },
  _options: unknown,
  theme: Theme,
): Text {
  if (result.code !== 0) {
    return new Text(theme.fg("error", `❌ ${result.stderr}`));
  }

  const data = result.data;
  if (data === undefined) {
    return new Text(theme.fg("text", result.stdout));
  }

  return new Text(buildSystemInfoLinesTheme(data, theme).join("\n"));
}

/** Xây dựng các dòng hiển thị system info (themed). */
function buildSystemInfoLinesTheme(data: SystemInfo, theme: Theme): string[] {
  const lines: string[] = [];
  lines.push(theme.bold(theme.fg("accent", "🖥️  System Info")));
  lines.push("");
  lines.push(`CPU: ${theme.bold(theme.fg("accent", data.cpu.model))} (${data.cpu.cores} cores)`);

  const memPct = data.memory.usagePercent;
  const memBar = createBar(memPct / PERCENT_BASE, BAR_LENGTH);
  lines.push(`RAM: ${memBar} ${memPct}%`);
  lines.push(`     ${theme.fg("muted", `${data.memory.usedMB}MB / ${data.memory.totalMB}MB`)}`);

  lines.push(`OS:  ${theme.fg("text", `${data.platform} ${data.arch}`)}`);
  lines.push(`Node: ${theme.fg("text", data.node.version)}`);
  lines.push(`Up:   ${formatUptime(data.node.uptime)}`);

  return lines;
}

function createBar(percent: number, length: number): string {
  const filled = Math.round(length * percent);
  const empty = length - filled;
  return "█".repeat(filled) + "░".repeat(empty);
}

export default { metadata, schema, execute, renderResult };

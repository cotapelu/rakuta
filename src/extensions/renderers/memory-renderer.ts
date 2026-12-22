#!/usr/bin/env node
/**
 * Memory Renderer
 *
 * Beautiful UI for memory tool results.
 * Shows memory list, search results, operations.
 */

import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { ICONS } from "../utils/icons.js";
import { styleError } from "../utils/render-utils.js";

const MEMORY_PREVIEW_LENGTH = 60;
const SEARCH_MAX_MEMORIES = 15;

interface Memory {
  id: number;
  text: string;
  tags?: string[];
  created: number;
}

interface MemoryDetails {
  action: string;
  memories: Memory[];
  nextId: number;
  query?: string;
  resultCount?: number;
  target?: Memory;
  deletedId?: number;
  clearedCount?: number;
  error?: string;
}

interface MessageLike {
  content?: Array<{ text?: string } | null> | null;
  details?: unknown;
}

/** Minimal message shape used by the memory renderer. */
function asMessage(msg: unknown): MessageLike {
  return msg as MessageLike;
}

/**
 * Register the memory renderer.
 */
function renderMemoryHeader(theme: Theme): string {
  return theme.fg("accent", "🧠 Memory").bold();
}

function renderMemoryAction(details: MemoryDetails): string | undefined {
  if (details.action !== undefined && details.action !== "") return `Action: ${details.action}`;
  return undefined;
}

function renderMemoryTotal(details: MemoryDetails): string | undefined {
  if (details.memories !== undefined) return `Total: ${details.memories.length} memories`;
  return undefined;
}

function renderContentText(msg: MessageLike): string | undefined {
  const contentText = msg.content?.[0]?.text ?? "";
  if (contentText === "" || contentText.toLowerCase().includes("error")) return undefined;
  return contentText;
}

function renderMemoryError(details: MemoryDetails, theme: Theme): string | undefined {
  if (details.error !== undefined && details.error !== "") return styleError(theme, `❌ ${details.error}`);
  return undefined;
}

function formatMemoryPreview(mem: Memory): string {
  return mem.text.length > MEMORY_PREVIEW_LENGTH ? mem.text.substring(0, MEMORY_PREVIEW_LENGTH) + "..." : mem.text;
}

function formatMemoryTags(mem: Memory, theme: Theme): string {
  if (mem.tags === undefined || mem.tags.length === 0) return "";
  return theme.fg("dim", ` [${mem.tags.join(", ")}]`);
}

function shouldHighlightTag(mem: Memory, query: string): boolean {
  return Boolean(query !== "" && mem.tags !== undefined && mem.tags.some((t) => t.toLowerCase().includes(query.toLowerCase())));
}

function renderSearchMatch(mem: Memory, query: string, theme: Theme): string {
  const icon = shouldHighlightTag(mem, query) ? ICONS.tag : ICONS.memory;
  const id = theme.fg("accent", `#${mem.id}`);
  const preview = formatMemoryPreview(mem);
  const text = theme.fg("text", preview);
  const tags = formatMemoryTags(mem, theme);
  return `  ${icon} ${id} ${text}${tags}`;
}

function renderSearchMatches(details: MemoryDetails, theme: Theme): string[] {
  const query = details.query ?? "";
  const showMemories = details.memories.slice(0, SEARCH_MAX_MEMORIES);
  const lines: string[] = ["\nMatches:"];
  for (const mem of showMemories) {
    lines.push(renderSearchMatch(mem, query, theme));
  }
  if (details.memories.length > SEARCH_MAX_MEMORIES) {
    lines.push(`  ${theme.fg("dim", `...and ${details.memories.length - SEARCH_MAX_MEMORIES} more.`)}`);
  }
  return lines;
}

function renderSingleMemory(details: MemoryDetails, theme: Theme): string[] {
  const mem = details.target;
  if (mem === undefined) return [];
  const date = new Date(mem.created).toLocaleString();
  return [
    "",
    `  ${theme.fg("accent", `Memory #${mem.id}`)}`,
    `  ${theme.fg("text", mem.text)}`,
    mem.tags !== undefined && mem.tags.length > 0 ? `  ${theme.fg("dim", `Tags: ${mem.tags.join(", ")}`)}` : "",
    `  ${theme.fg("dim", `Created: ${date}`)}`,
  ];
}

function addIfNotEmpty(lines: string[], line: string | null | undefined): void {
  if (line !== null && line !== undefined && line !== "") lines.push(line);
}

function addIfNotEmptyPrefixed(lines: string[], line: string | null | undefined, prefix: string = "\n"): void {
  if (line !== null && line !== undefined && line !== "") lines.push(`${prefix}${line}`);
}

function renderSearchSection(lines: string[], details: MemoryDetails, theme: Theme): void {
  if (details.action === "search" && details.resultCount !== undefined && details.resultCount > 0) {
    lines.push(...renderSearchMatches(details, theme));
  }
}

function renderGetSection(lines: string[], details: MemoryDetails, theme: Theme): void {
  if (details.action === "get" && details.target !== undefined) {
    lines.push(...renderSingleMemory(details, theme));
  }
}

function buildMemoryLines(msg: MessageLike, details: MemoryDetails, theme: Theme): string[] {
  const lines: string[] = [renderMemoryHeader(theme)];

  addIfNotEmptyPrefixed(lines, renderMemoryAction(details));
  addIfNotEmpty(lines, renderMemoryTotal(details));
  addIfNotEmptyPrefixed(lines, renderContentText(msg));
  addIfNotEmptyPrefixed(lines, renderMemoryError(details, theme));

  renderSearchSection(lines, details, theme);
  renderGetSection(lines, details, theme);

  return lines.filter(Boolean);
}

export function registerMemoryRenderer(api: ExtensionAPI): void {
  if (typeof api.registerMessageRenderer !== 'function') {
    return;
  }

  api.registerMessageRenderer("memory_result", (msg: unknown, _options: unknown, theme: unknown) => {
    const message = asMessage(msg);
    const details = message.details as MemoryDetails | undefined;
    if (!details) {
      return new Text("🧠 Memory operation");
    }
    return new Text(buildMemoryLines(message, details, theme as Theme).join("\n"));
  });
}

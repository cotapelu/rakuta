#!/usr/bin/env node
// eslint-disable max-lines
/**
 * Top-Tier Renderer - Dùng chung cho mọi tool extension
 *
 * Kết hợp mọi công nghệ đỉnh cao từ pi-tui + pi-coding-agent:
 *  1. Box.applyBg()        -> pad đủ chiều rộng terminal rồi mới tô background
 *  2. TuiMainScreen.doRender() -> '\x1b[2K' clear line trước mỗi dòng mới
 *  3. Box.setBgFn() + bgSample -> detect thay đổi màu nền, invalidate cache
 *  4. sanitizeForTerminal() -> lọc sạch ANSI rác trước khi hiển thị
 *
 * Sử dụng:
 *   import { TopTierRenderComponent, rebuildTopTierComponent,
 *          createTopTierCallRenderer, createTopTierResultRenderer } from "./top-tier-renderer.ts";
 */

import type { AgentToolResult, Theme } from "@earendil-works/pi-coding-agent";
import { Box, Text, truncateToWidth } from "@earendil-works/pi-tui";
import { sanitizeForTerminal } from "./render-utils.ts";

// ========================================================================
// 1. TERMINAL WIDTH & CLEAR LINE
// ========================================================================

const DEFAULT_WIDTH = 80;
const CAPABILITY_PREVIEW_LINES = 5;

/** Lấy chiều rộng terminal hiện tại. */
export function terminalWidth(): number {
  return process.stdout.columns ?? DEFAULT_WIDTH;
}

/** ANSI escape: xóa sạch toàn bộ dòng terminal hiện tại. Giống TuiMainScreen.doRender(). */
export function clearLine(): string {
  return '\x1b[2K';
}

// ========================================================================
// 2. BACKGROUND COLOR THEO TRẠNG THÁI (giống bash/edit)
// ========================================================================

/**
 * Chọn background màu theo trạng thái.
 *
 * Degraded gracefully: một số theme (đặc biệt mock trong test hoặc theme tối giản của
 * extension) chỉ khai báo `fg` mà thiếu `bg`. Trong trường hợp đó renderer rơi về
 * chế độ foreground-only — không ném lỗi, không làm hỏng toàn bộ tool row.
 */
export function statusBgFn(
  theme: Theme,
  isPartial: boolean,
  isError: boolean,
): (t: string) => string {
  if (typeof theme?.bg !== "function") return (t: string) => t;
  if (isPartial) return (t: string) => theme.bg("toolPendingBg", t);
  if (isError) return (t: string) => theme.bg("toolErrorBg", t);
  return (t: string) => theme.bg("toolSuccessBg", t);
}

/**
 * Vẽ một dòng header đã clear line + pad full-width + background.
 * Đây là 핵심 dòng để không bị "gờ sẫm".
 */
export function statusHeaderLine(
  text: string,
  theme: Theme,
  isPartial: boolean,
  isError: boolean,
): string {
  const width = terminalWidth();
  const cleared = clearLine(); // xóa sạch dải màu cũ trên terminal
  const padded = text.padEnd(width, " "); // che hết khoảng trắng bên phải
  const bg = statusBgFn(theme, isPartial, isError);
  return `${cleared}${bg(padded)}`;
}

// ========================================================================
// 3. COMPONENT CHÍNH: Box thay vì Container (giống ToolExecutionComponent)
// ========================================================================

export interface TopTierState {
  startedAt?: number;
  endedAt?: number;
  interval?: NodeJS.Timeout;
  cachedWidth?: number;
  cachedLines?: string[];
  cachedSkipped?: number;
}

export interface TopTierOptions {
  expanded?: boolean;
  isPartial?: boolean;
  isError?: boolean;
  outputPad?: number;
}

/**
 * Component render dùng Box (có bgFn, applyBg, pad full-width, cache)
 * Thay vì Container trần (không có bgFn, không pad, không clear line).
 */
export class TopTierRenderComponent extends Box {
  state: TopTierState = {};

  constructor() {
    // Box đã có bgFn, applyBg, pad full-width, cache (không như Container trần)
    super(1, 1, (text) => text);
  }
}

// ========================================================================
// 4. OUTPUT HELPERS (tái-util từ render-utils.ts)
// ========================================================================

/** Trích xuất text output từ result.content. */
export function extractOutput(result: AgentToolResult<unknown>): string {
  if (result.content === undefined || result.content === null || result.content.length === 0) return "";
  return result.content
    .filter((c: { type: string; text?: string }) => c.type === "text")
    .map((c: { type: string; text?: string }) => c.text ?? "")
    .join("\n")
    .trim();
}

function sanitizeOutputText(output: string): string {
  return sanitizeForTerminal(output);
}

function styleOutputLines(clean: string, theme: Theme): string {
  return clean
    .split("\n")
    .map((line: string) => theme.fg("toolOutput", line))
    .join("\n");
}

/** Render output ra component, đã sanitize + theme.fg toolOutput. */
export function renderOutput(
  component: TopTierRenderComponent,
  output: string,
  options: TopTierOptions,
  theme: Theme,
  state: TopTierState,
): void {
  if (!output) return;
  const styledOutput = styleOutputLines(sanitizeOutputText(output), theme);
  if (options.expanded) {
    component.addChild(new Text(`\n${styledOutput}`, 0, 0));
  } else {
    component.addChild(createPreviewRenderer(styledOutput, state, theme));
  }
}

// ========================================================================
// 5. PREVIEW CACHE (giống pi-tui Text.cache)
// ========================================================================

function truncateToVisualLines(text: string, maxLines: number, width: number): { visualLines: string[]; skippedCount: number } {
  const lines: string[] = [];
  let skipped = 0;
  for (const line of text.split("\n")) {
    if (lines.length >= maxLines) {
      skipped++;
      continue;
    }
    let pos = 0;
    while (pos < line.length) {
      if (lines.length >= maxLines) {
        skipped++;
        break;
      }
      lines.push(line.slice(pos, pos + width));
      pos += width;
    }
  }
  return { visualLines: lines, skippedCount: skipped };
}

function keyHint(_action: string, fallback: string): string {
  return fallback;
}

function updatePreviewCache(state: TopTierState, styledOutput: string, width: number): void {
  if (state.cachedLines === undefined || state.cachedWidth !== width) {
    const preview = truncateToVisualLines(styledOutput, CAPABILITY_PREVIEW_LINES, width);
    state.cachedLines = preview.visualLines;
    state.cachedSkipped = preview.skippedCount;
    state.cachedWidth = width;
  }
}

function buildSkippedHint(state: TopTierState, theme: Theme, width: number): string {
  const hint = theme.fg("muted", `... (${state.cachedSkipped ?? 0} earlier lines,`) + ` ${keyHint("app.tools.expand", "to expand")}${theme.fg("muted", ")")}`;
  return truncateToWidth(hint, width, "...");
}

interface PreviewRenderer {
  render: (width: number) => string[];
  invalidate: () => void;
}

function createPreviewRenderer(styledOutput: string, state: TopTierState, theme: Theme): PreviewRenderer {
  return {
    render: (width: number) => {
      updatePreviewCache(state, styledOutput, width);
      if ((state.cachedSkipped ?? 0) > 0) {
        return ["", buildSkippedHint(state, theme, width), ...(state.cachedLines ?? [])];
      }
      return ["", ...(state.cachedLines ?? [])];
    },
    invalidate: () => {
      delete state.cachedWidth;
      delete state.cachedLines;
      delete state.cachedSkipped;
    }
  };
}

// ========================================================================
// 6. SPINNER / ERROR HINT / TIMING
// ========================================================================

export function renderSpinner(component: TopTierRenderComponent, theme: Theme): void {
  const spinnerFrames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  const frame = spinnerFrames[Math.floor(Date.now() / 100) % spinnerFrames.length];
  component.addChild(new Text(`\n${theme.fg("accent", `${frame} Running...`)}`, 0, 0));
}

export function renderErrorHint(component: TopTierRenderComponent, result: AgentToolResult<unknown>, theme: Theme): void {
  if (result?.isError) {
    component.addChild(new Text(`\n${theme.fg("warning", "Retry: re-run the capability or check parameters")}`, 0, 0));
  }
}

export function formatDuration(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

export function renderTiming(
  component: TopTierRenderComponent,
  options: TopTierOptions,
  theme: Theme,
  startedAt: number | undefined,
  endedAt: number | undefined,
): void {
  if (startedAt === undefined) return;
  const label = options.isPartial ? "Elapsed" : "Took";
  const endTime = endedAt ?? Date.now();
  component.addChild(new Text(`\n${theme.fg("muted", `${label} ${formatDuration(endTime - startedAt)}`)}`, 0, 0));
}

// ========================================================================
// 7. REBUILD COMPONENT (đỉnh cao: clear line + bg + pad + sanitize)
// ========================================================================

/***
 * The details a capability router stamps on its result.
 *
 * `toolName` is not on `AgentToolResult`; the capability extension adds it, so
 * both are read through a local shape rather than by casting the whole result.
 */
interface CapabilityDetails {
  capabilityId?: unknown
  capabilityName?: unknown
}

function resolveCapId(result: AgentToolResult<unknown>): string {
  const details = (result?.details ?? {}) as CapabilityDetails;
  const capId = details.capabilityId;
  if (typeof capId === "string" && capId !== "") return capId;
  const toolName = (result as { toolName?: unknown }).toolName;
  return typeof toolName === "string" && toolName !== "" ? toolName : "unknown";
}

function resolveCapName(result: AgentToolResult<unknown>, capId: string): string {
  const details = (result?.details ?? {}) as CapabilityDetails;
  const capName = details.capabilityName;
  return typeof capName === "string" && capName !== "" ? capName : capId;
}

/** The status header row: clear-line + full-width background, always present. */
function renderHeaderRow(
  component: TopTierRenderComponent,
  result: AgentToolResult<unknown>,
  options: TopTierOptions,
  theme: Theme,
): void {
  const capId = resolveCapId(result);
  const capName = resolveCapName(result, capId);
  component.addChild(
    new Text(statusHeaderLine(`$ ${capName}`, theme, options.isPartial ?? false, options.isError ?? false), 0, 0),
  );
}

/** The state rows under the output: spinner while running, retry hint on error, timing. */
function renderStateRows(
  component: TopTierRenderComponent,
  result: AgentToolResult<unknown>,
  options: TopTierOptions,
  theme: Theme,
  startedAt: number | undefined,
  endedAt: number | undefined,
): void {
  if (options.isPartial) renderSpinner(component, theme);
  if (result?.isError) renderErrorHint(component, result, theme);
  if (startedAt !== undefined) renderTiming(component, options, theme, startedAt, endedAt);
}

/**
 * Xây dựng lại toàn bộ component hiển thị.
 * Áp dụng: clear line + bg theo trạng thái + pad full width + sanitize output.
 */
export function rebuildTopTierComponent(
  component: TopTierRenderComponent,
  result: AgentToolResult<unknown>,
  options: TopTierOptions,
  theme: Theme,
  startedAt: number | undefined,
  endedAt: number | undefined,
): void {
  component.clear();
  renderHeaderRow(component, result, options, theme);
  const output = extractOutput(result);
  if (output) {
    renderOutput(component, output, options, theme, component.state);
  }
  renderStateRows(component, result, options, theme, startedAt, endedAt);
}

// ========================================================================
// 8. RENDER CALL / RESULT FACTORY (đúng chuẩn bash/edit)
// ========================================================================


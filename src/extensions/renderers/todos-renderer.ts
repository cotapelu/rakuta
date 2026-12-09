#!/usr/bin/env node
/**
 * Todos Renderer
 *
 * Flat UI for the RAM-only todo tool: one icon per todo, no phases.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { registerMessageRenderer } from "./registration.js";

interface FlatTodo {
  id: number;
  content: string;
  status: "pending" | "in_progress" | "completed" | "abandoned";
}

interface TodoDetails {
  todos?: FlatTodo[];
}

const ICONS: Record<string, string> = {
  completed: "✅",
  in_progress: "🔄",
  abandoned: "❌",
  pending: "⏳",
};

export function registerTodosRenderer(api: ExtensionAPI): void {
  registerMessageRenderer(api, "todos_result", (msg: any, _options, theme) => {
    const details = msg.details as TodoDetails | undefined;
    const todos = details?.todos ?? [];
    if (todos.length === 0) {
      return new Text(String(theme.fg("dim", "📋 No todos")));
    }
    const header = String(theme.fg("accent", `📋 ${todos.length} todo${todos.length === 1 ? "" : "s"}`));
    const lines = [header];
    for (const t of todos) {
      const icon = ICONS[t.status] ?? "⏳";
      const color = t.status === "completed" ? "success" : t.status === "in_progress" ? "warning" : t.status === "abandoned" ? "error" : "text";
      lines.push(String(theme.fg(color, `  ${icon} #${t.id} ${t.content}`)));
    }
    return new Text(lines.join("\n"));
  });
}
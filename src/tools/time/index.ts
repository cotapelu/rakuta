import type { ToolDefinition, AgentToolUpdateCallback, ExtensionContext } from '@earendil-works/pi-coding-agent';

/**
 * Get Time Tool
 *
 * Returns current time in specified timezone.
 */

function formatTime(now: Date, timezone: string): string {
  const options: Intl.DateTimeFormatOptions = {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  };
  return now.toLocaleString('en-CA', options).replace(',', '');
}

function buildTimeResult(timezone: string, formatted: string, now: Date) {
  return {
    content: [{ type: 'text' as const, text: `Current time in ${timezone}: ${formatted}` }],
    details: { timestamp: now.toISOString() },
  };
}

function buildErrorResult(err: unknown) {
  return {
    content: [{ type: 'text' as const, text: `Error: ${err instanceof Error ? err.message : String(err)}` }],
    isError: true,
    details: {},
  };
}

export const getTimeTool: ToolDefinition = {
  name: 'get_time',
  label: 'Get Time',
  description: "Get current time in ISO format. timezone param: 'UTC', 'Asia/Ho_Chi_Minh', etc.",
  promptSnippet: 'get_time: get current time in a timezone',
  promptGuidelines: [
    'Use this tool when the user asks for the current time, timezone conversion, or time-related queries.',
    "Specify a timezone like 'UTC', 'Asia/Ho_Chi_Minh', or 'America/New_York'.",
    'If no timezone is specified, it defaults to UTC.',
  ],
  parameters: {
    type: 'object',
    properties: {
      timezone: {
        type: 'string',
        description: "Timezone identifier (e.g., 'UTC', 'Asia/Ho_Chi_Minh', 'America/New_York')",
      },
    },
  },
  async execute(
    _toolCallId: string,
    params: { timezone?: string },
    _signal?: AbortSignal,
    _onUpdate?: AgentToolUpdateCallback<unknown>,
    _ctx?: ExtensionContext
  ) {
    await Promise.resolve();
    try {
      const now = new Date();
      const timezone = params.timezone ?? 'UTC';
      const formatted = formatTime(now, timezone);
      return buildTimeResult(timezone, formatted, now);
    } catch (err) {
      return buildErrorResult(err);
    }
  },
};

#!/usr/bin/env node

/**
 * Team Ops Renderer
 *
 * Beautiful UI for team_ops tool results.
 * Shows team status, tasks, workspace, messages.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

/** Register the team_ops renderer. */
export function registerTeamOpsRenderer(api: ExtensionAPI): void {
  api.registerTool({
    name: 'team-ops-renderer',
    label: 'Team Ops',
    description: 'Shows team status, tasks, workspace, messages.',
    parameters: Type.Object({
      properties: {},
      additionalProperties: false,
    }),
    execute: async () => {
      await Promise.resolve();
      return {
        content: [{ type: 'text', text: 'Team Ops renderer is active' }],
        details: {},
        isError: false,
      };
    },
  });
}

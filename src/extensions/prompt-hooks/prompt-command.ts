import type { ExtensionAPI, ExtensionContext, PromptTemplate } from "@earendil-works/pi-coding-agent";

/** Parse the raw command line into arguments. */
export type CommandArgsParser = (input: string) => string[];

/** Substitute the placeholders of a prompt template. */
export type PromptSubstituter = (content: string, args: string[]) => string;

/** Everything the `/prompt` command needs to run. */
export interface PromptCommandDeps {
  pi: ExtensionAPI;
  prompts: PromptTemplate[];
  parseArgs: CommandArgsParser;
  substituteArgs: PromptSubstituter;
}

/** Build the argument completions for the `/prompt` command. */
export function createPromptCommand(deps: PromptCommandDeps): { description: string; handler: (_argsString: string, ctx: ExtensionContext) => Promise<void> } {
  return {
    description: "Execute a built-in prompt with optional argument substitution. Usage: /prompt <prompt-name> [args...]",
    handler: async (_argsString: string, ctx: ExtensionContext) => {
      await handlePromptCommand(_argsString, ctx, deps.prompts, deps.pi, deps.substituteArgs);
    },
  };
}

async function handlePromptCommand(
  argsString: string,
  ctx: ExtensionContext,
  prompts: PromptTemplate[],
  pi: ExtensionAPI,
  substituteArgs: PromptSubstituter
): Promise<void> {
  await Promise.resolve();
  if (argsString.length === 0) {
    const names = prompts.map(p => p.name).join(', ');
    ctx.ui.notify(`Usage: /prompt <prompt-name> [args...]\nAvailable prompts: ${names}`, 'info');
    return;
  }
  const parts = argsString.split(/\s+/);
  const promptName = parts[0];
  const promptArgs = parts.slice(1);
  const prompt = prompts.find(p => p.name === promptName);
  if (!prompt) {
    const names = prompts.map(p => p.name).join(', ');
    ctx.ui.notify(`Prompt "${promptName}" not found. Available: ${names}`, 'error');
    return;
  }
  try {
    const content = substituteArgs(prompt.content, promptArgs);
    pi.sendUserMessage(content);
  } catch (err) {
    if (err instanceof Error) {
      ctx.ui.notify(`Error: ${err.message}`, 'error');
    } else {
      ctx.ui.notify(`Unexpected error: ${String(err)}`, 'error');
    }
  }
}

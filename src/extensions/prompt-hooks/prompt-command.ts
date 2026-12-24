import type { ExtensionAPI, ExtensionContext, PromptTemplate } from "@earendil-works/pi-coding-agent";
import type { AutocompleteItem } from "@earendil-works/pi-tui";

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
export function createPromptCommand(deps: PromptCommandDeps): { description: string; handler: (_argsString: string, ctx: ExtensionContext) => Promise<void>; getArgumentCompletions: (prefix: string) => AutocompleteItem[] } {
  return {
    description: "Execute a built-in prompt (Built-in prompts) with optional argument substitution. Usage: /prompt <prompt-name> [args...]",
    handler: async (_argsString: string, ctx: ExtensionContext): Promise<void> => {
      await handlePromptCommand(_argsString, ctx, deps.prompts, deps.pi, deps.substituteArgs);
    },
    getArgumentCompletions: (prefix: string): AutocompleteItem[] => deps.prompts
      .filter((p) => p.name.startsWith(prefix))
      .map((p) => ({ value: p.name, label: p.name })),
  };
}

function listPromptNames(prompts: PromptTemplate[]): string {
  return prompts.map(p => p.name).join(', ');
}

function findPrompt(prompts: PromptTemplate[], promptName: string): PromptTemplate | undefined {
  return prompts.find(p => p.name === promptName);
}

async function executePromptContent(
  prompt: PromptTemplate,
  promptArgs: string[],
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  substituteArgs: PromptSubstituter
): Promise<void> {
  await Promise.resolve();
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

function showPromptUsage(ctx: ExtensionContext, prompts: PromptTemplate[]): void {
  ctx.ui.notify(`Usage: /prompt <prompt-name> [args...]\nAvailable prompts: ${listPromptNames(prompts)}`, 'warning');
}

function showPromptNotFound(ctx: ExtensionContext, prompts: PromptTemplate[], promptName: string): void {
  ctx.ui.notify(`Prompt "${promptName}" not found. Available: ${listPromptNames(prompts)}`, 'error');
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
    showPromptUsage(ctx, prompts);
    return;
  }
  const parts = argsString.split(/\s+/);
  const promptName = parts[0];
  const promptArgs = parts.slice(1);
  if (promptName === undefined) {
    showPromptUsage(ctx, prompts);
    return;
  }
  const prompt = findPrompt(prompts, promptName);
  if (prompt === undefined) {
    showPromptNotFound(ctx, prompts, promptName);
    return;
  }
  await executePromptContent(prompt, promptArgs, pi, ctx, substituteArgs);
}

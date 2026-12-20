import type { ExtensionAPI, PromptTemplate } from "@earendil-works/pi-coding-agent";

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
export function createPromptCommand(_deps: PromptCommandDeps): CommandTool {
  return (prefix: string) =>
    prompts
      .filter((prompt) => prompt.name.startsWith(prefix))
      .map((prompt) => ({
        label: prompt.name,
        value: prompt.name,
        description: prompt.description,
      }));
}

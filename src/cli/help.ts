import { readProgramName } from "../utils/program-name.js";

export function renderHelp(program: string = readProgramName()): string {
  return [
    `${program} - Pi coding agent`,
    "",
    "Usage:",
    `  ${program}                          Start the interactive agent`,
    `  ${program} "<prompt>"              Run a prompt (interactive on a TTY, print mode otherwise)`,
    `  ${program} --print "<prompt>"      Run a prompt non-interactively and exit`,
    `  ${program} --continue               Resume the most recent session of this directory`,
    `  ${program} --session <id|path>      Resume a specific session`,
    `  ${program} --mode json "<prompt>"  Stream JSON events instead of text`,
    "",
    "Session commands:",
    `  ${program} session list             List stored sessions`,
    `  ${program} session info <id>        Show details of a session`,
    `  ${program} session create           Create a new session in this directory`,
    `  ${program} session switch <id>      Make a session the most recent one`,
    `  ${program} session rename <id> <name>  Set the display name of a session`,
    `  ${program} session tag <id> <tag>   Attach a tag to a session`,
    `  ${program} session delete <id>      Delete a session (requires --yes)`,
    "",
    "Other options:",
    `  ${program} --help                   Show this help`,
    `  ${program} --version                Show the installed version`,
  ].join("\n");
}

export function renderSessionHelp(program: string = readProgramName()): string {
  return [
    `Usage: ${program} session <command> [arguments]`,
    "",
    "  list                      List stored sessions",
    "  info <id>                 Show details of a session",
    "  create [--name <name>]    Create a new session in this directory",
    "  switch <id>               Make a session the most recent one",
    "  rename <id> <name>        Set the display name of a session",
    "  tag <id> <tag> [--remove] Attach or remove a session tag",
    "  delete <id> --yes         Delete a session permanently",
    "  help                      Show this help",
  ].join("\n");
}
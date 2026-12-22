import { bootMark } from "../utils/boot-mark.js";

export type SessionAction = "list" | "info" | "delete" | "create" | "switch" | "rename" | "tag" | "help";

export interface CliOptions {
  /** Resume the most recent session for the working directory. */
  resume: boolean;
  /** Session identifier or path to resume. */
  session?: string | undefined;
  /** Model identifier override. */
  model?: string | undefined;
  /** Provider identifier override. */
  provider?: string | undefined;
  /** Emit machine-readable JSON events instead of text. */
  json: boolean;
  /** Force non-interactive execution. */
  print: boolean;
  /** Output Prometheus-formatted metrics and exit. */
  metrics: boolean;
}

/** The subset of the SDK argument result that the CLI uses. */
export interface SdkParsedArgs {
  messages: string[];
  unknownFlags: Map<string, string | boolean>;
  diagnostics: Array<{ type: string; message: string }>;
  help?: boolean;
  version?: boolean;
  continue?: boolean;
  resume?: boolean;
  session?: string;
  model?: string;
  provider?: string;
  mode?: string;
  print?: boolean;
}

export type CliCommand =
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "metrics" }
  | { kind: "agent"; message?: string; options: CliOptions }
  | { kind: "session"; action: SessionAction; args: string[] }
  | { kind: "error"; message: string };

const SESSION_ACTIONS: readonly SessionAction[] = ["list", "info", "delete", "create", "switch", "rename", "tag", "help"];

const DEFAULT_OPTIONS: CliOptions = {
  resume: false,
  json: false,
  print: false,
  metrics: false,
};

export async function parseCliArgs(argv: string[]): Promise<CliCommand> {
  bootMark('parseCliArgs-start');
  const sessionCommand = parseSessionCommand(argv);
  bootMark('parseCliArgs-after-parseSessionCommand');
  if (sessionCommand) {
    return sessionCommand;
  }
  const fastCommand = parseFastCommand(argv);
  bootMark('parseCliArgs-after-parseFastCommand');
  if (fastCommand) {
    return fastCommand;
  }
  return await parseAgentCommand(argv);
}

/** The commands that are answered without loading the SDK. */
const FAST_COMMANDS: Record<string, CliCommand> = {
  "--help": { kind: "help" },
  "-h": { kind: "help" },
  "--version": { kind: "version" },
  "-v": { kind: "version" },
  "--metrics": { kind: "metrics" },
};

/**
 * The command of an argument vector that only asks for the help or the
 * version. The SDK is not loaded for those, which keeps the startup fast.
 */
function parseFastCommand(argv: string[]): CliCommand | undefined {
  if (argv.length !== 1) return undefined;
  const cmd = FAST_COMMANDS[argv[0] ?? ""];
  if (!cmd) return undefined;
  return cmd;
}

function parseSessionCommand(argv: string[]): CliCommand | undefined {
  if (argv[0] !== "session") {
    return undefined;
  }
  const action = argv[1];
  if (!action) {
    return { kind: "session", action: "help", args: [] };
  }
  if (!SESSION_ACTIONS.includes(action as SessionAction)) {
    return {
      kind: "error",
      message: `Unknown session command '${action}'. Supported: ${SESSION_ACTIONS.join(", ")}.`,
    };
  }
  return { kind: "session", action: action as SessionAction, args: argv.slice(2) };
}

async function parseAgentCommand(argv: string[]): Promise<CliCommand> {
  bootMark('parseAgentCommand-start');
  const parsed = await importSdkParseArgs(argv);
  bootMark('parseAgentCommand-after-import-sdk');
  const unknownError = checkUnknownFlags(parsed);
  if (unknownError) return unknownError;
  const diagnosticError = checkDiagnostics(parsed);
  if (diagnosticError) return diagnosticError;
  if (parsed.help === true) {
    return { kind: "help" };
  }
  if (parsed.version === true) {
    return { kind: "version" };
  }
  return buildAgentCommand(parsed);
}

/** Import the SDK and parse agent-mode flags (loaded on demand due to ~2s import cost). */
async function importSdkParseArgs(argv: string[]): Promise<SdkParsedArgs> {
  bootMark('parseAgentCommand-before-import-sdk');
  const { parseArgs } = await import("@earendil-works/pi-coding-agent");
  return parseArgs(argv);
}

/** Trả về lỗi nếu có cờ không được nhận biết. */
function checkUnknownFlags(parsed: SdkParsedArgs): CliCommand | undefined {
  const unknown = [...parsed.unknownFlags.keys()];
  if (unknown.length > 0) {
    return { kind: "error", message: `Unknown option(s): ${unknown.map((flag) => `--${flag}`).join(", ")}.` };
  }
  return undefined;
}

/** Trả về lỗi nếu có diagnostic từ SDK. */
function checkDiagnostics(parsed: SdkParsedArgs): CliCommand | undefined {
  const errors = parsed.diagnostics.filter((diagnostic) => diagnostic.type === "error");
  if (errors.length > 0) {
    return { kind: "error", message: errors.map((diagnostic) => diagnostic.message).join("; ") };
  }
  return undefined;
}

/** Xây dựng CliCommand loại agent từ kết quả parse của SDK. */
function buildAgentCommand(parsed: SdkParsedArgs): CliCommand {
  const options: CliOptions = {
    ...DEFAULT_OPTIONS,
    resume: parsed.continue === true,
    session: parsed.session,
    model: parsed.model,
    provider: parsed.provider,
    json: parsed.mode === "json",
    print: parsed.print === true,
  };
  const message = parsed.messages.join(" ").trim();
  if (message.length > 0) {
    return { kind: "agent", message, options };
  }
  if (options.print) {
    return { kind: "error", message: "--print requires a prompt message." };
  }
  return { kind: "agent", options };
}

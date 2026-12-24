/**
 * The command name this package is invoked as.
 *
 * A fork of this SDK ships under its own bin name (this repo: `rakuta`), but
 * the help text and the error hints used to hardcode the upstream name, so a
 * user typing `rakuta --help` was told to re-run with `jf --help` — a command
 * that does not exist on their machine. Deriving the name from the package's
 * own `bin` map keeps every message correct for any fork.
 *
 * Deliberately dependency-free (only `findPackageRoot`): `cli/help.ts` and
 * `cli/run.ts` both need it, and importing a module that pulls in `cli/run`
 * from `cli/help` would create a cycle.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findPackageRoot } from "./package-root.js";

/**
 * Fallback kept so a manifest that cannot be read still renders help.
 * This package's brand is `rakuta` (Cycle 32 branding decision). The upstream
 * `jf` spelling survives ONLY in the three compat surfaces below — each one is
 * a contract an existing user (or an existing session file, or an existing
 * dashboard) already depends on, so none of them may be renamed silently:
 *
 *   1. `jf_tags` — the persisted session entry type (`TAG_ENTRY_TYPE` in
 *      cli/session-mutations.ts, matched by cli/session-store.ts). Renaming it
 *      would orphan every tag in every existing session file.
 *   2. `jf_command_*` — the Prometheus metric names emitted by
 *      master-tool/commands/master_tool/stats.ts (6 series). Renaming them
 *      breaks every scraper, alert rule and dashboard that queries them.
 *   3. `jf` — the built-in prompt's `name` (`src/prompts/default-assistant
 *      .prompt.ts`). `/prompt <name>` resolves templates by that name, so it is
 *      the literal token a user types. Renaming is a breaking change; adding an
 *      alias would be the non-breaking evolution (§8 add-optional-field).
 *
 * Everything else that used to spell the fork's name (help text, error hints,
 * code comments, the curl temp-dir prefix) now derives from the package's own
 * `bin` map or says `rakuta` outright. This list is the single source of truth:
 * when a new `jf` appears in the tree, it either belongs here or it is a bug.
 */
const FALLBACK_PROGRAM_NAME = "rakuta";

let cachedProgramName: string | undefined;

/** Read the package's own `package.json`, or `undefined` when unreachable. */
export function readPackageJson(): { name?: string; bin?: Record<string, string> | string } | undefined {
  try {
    const packagePath = join(findPackageRoot(dirname(fileURLToPath(import.meta.url))), "package.json");
    // eslint-disable-next-line node/no-sync -- sync fs used for package.json read at startup
    return JSON.parse(readFileSync(packagePath, "utf8")) as {
      name?: string;
      bin?: Record<string, string> | string;
    };
  } catch {
    return undefined;
  }
}

/** Resolve the command name once, then cache it for the process lifetime. */
export function readProgramName(): string {
  if (cachedProgramName !== undefined && cachedProgramName !== '') return cachedProgramName;
  const pkg = readPackageJson();
  const bin = typeof pkg?.bin === "string" ? { cli: pkg.bin } : pkg?.bin;
  const binName = bin !== undefined ? Object.keys(bin)[0] : undefined;
  cachedProgramName = binName ?? pkg?.name ?? FALLBACK_PROGRAM_NAME;
  return cachedProgramName;
}
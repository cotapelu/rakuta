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

/** Legacy fallback kept so a manifest that cannot be read still renders help. */
const FALLBACK_PROGRAM_NAME = "jf";

let cachedProgramName: string | undefined;

/** Read the package's own `package.json`, or `undefined` when unreachable. */
export function readPackageJson(): { name?: string; bin?: Record<string, string> | string } | undefined {
  try {
    const packagePath = join(findPackageRoot(dirname(fileURLToPath(import.meta.url))), "package.json");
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
  if (cachedProgramName) return cachedProgramName;
  const pkg = readPackageJson();
  const bin = typeof pkg?.bin === "string" ? { cli: pkg.bin } : pkg?.bin;
  const binName = bin ? Object.keys(bin)[0] : undefined;
  cachedProgramName = binName ?? pkg?.name ?? FALLBACK_PROGRAM_NAME;
  return cachedProgramName;
}
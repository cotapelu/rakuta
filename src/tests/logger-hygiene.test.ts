import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const sourceRoot = join(root, "src");

function collectProductionSources(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      // `__tests__` holds unit tests; `test` holds the standalone integration
      // harnesses that are run by hand against a release build, not shipped.
      if (entry.name === "__tests__" || entry.name === "test" || entry.name === "node_modules") continue;
      files.push(...collectProductionSources(fullPath));
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith(".ts")) continue;
    if (entry.name.endsWith(".test.ts")) continue;
    files.push(fullPath);
  }
  return files;
}

describe("logger hygiene", () => {
  const sources = collectProductionSources(sourceRoot);

  it("finds production sources to scan", () => {
    expect(sources.length).toBeGreaterThan(50);
  });

  it("keeps stdout free of direct console output in production sources", () => {
    const offenders = sources.filter((file) => /console\.(log|debug)\(/.test(readFileSync(file, "utf8")));

    expect(offenders.map((file) => file.replace(root, ""))).toEqual([]);
  });

  it("keeps every direct console call out of production sources", () => {
    const offenders = sources.filter((file) =>
      /console\.(log|debug|info|warn|error)\(/.test(readFileSync(file, "utf8")),
    );

    expect(offenders.map((file) => file.replace(root, ""))).toEqual([]);
  });

  it("routes the shared logger through a severity aware level filter", () => {
    const loggerSource = readFileSync(join(sourceRoot, "logger.ts"), "utf8");

    expect(loggerSource).toContain("PI_LOG_LEVEL");
    expect(loggerSource).toContain("PI_LOG_FORMAT");
    expect(loggerSource).toContain("SEVERITY");
  });

  it("routes the extension logger diagnostics to stderr", () => {
    const loggerSource = readFileSync(join(sourceRoot, "extensions", "utils", "logger.ts"), "utf8");

    expect(loggerSource).toContain("process.stderr.write");
    expect(loggerSource).toContain("process.stdout.write");
    expect(loggerSource).not.toMatch(/console\.\w+\(/);
  });

  it("keeps the structured logger off stdout", () => {
    const loggerSource = readFileSync(join(sourceRoot, "logger.ts"), "utf8");

    expect(loggerSource).toContain("process.stderr.write");
    expect(loggerSource).not.toMatch(/console\.\w+\(/);
  });

  // The extension logger's `log` is the ONLY channel that writes to stdout, and it is
  // reserved for intentional user-facing output (its own contract says so). A
  // diagnostic that uses it silently pollutes `--mode json` — Cycle 38 caught three
  // (auto-continue's reminder notices, prompt-hooks' "Extension loaded") through
  // the CLI contract gate, not through any unit test. This pins the invariant at
  // the source level so the next one is caught here instead.
  it("keeps diagnostics off the extension logger's stdout channel", () => {
    const offenders = sources.filter((file) => /\blogger\.log\(/.test(readFileSync(file, "utf8")));

    expect(offenders.map((file) => file.replace(root, ""))).toEqual([]);
  });

  it("has no file that would break the source-hygiene gate", () => {
    const broken = sources.filter((file) => statSync(file).size === 0);
    expect(broken).toEqual([]);
  });
});

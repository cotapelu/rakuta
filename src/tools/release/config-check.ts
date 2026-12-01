import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface ConfigFinding {
  check: string;
  detail: string;
}

/**
 * tsconfig files are JSONC: comments are the only way to document *why* a
 * compiler option is set (or deliberately not set). `JSON.parse` alone chokes
 * on those, so strip them first.
 *
 * Done with a character scanner rather than a regex: glob values such as
 * "at-extensions" paths contain a slash-star sequence, so a naive block-comment
 * regex deletes real content. The scanner below only treats comment tokens as
 * comments when they appear outside JSON strings.
 */
function stripJsonc(text: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i++;
      continue;
    }
    out += ch;
  }
  return out;
}

/** Trailing commas are legal in tsconfig but not in JSON.
 */
function stripTrailingCommas(text: string): string {
  return text.replace(/,(\s*[}\]])/g, "$1");
}

function parseJsonc(text: string): unknown {
  return JSON.parse(stripTrailingCommas(stripJsonc(text)));
}

const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Validate the repository configuration that the release depends on:
 * manifest fields, publish allowlist, TypeScript strictness, coverage thresholds
 * and the presence of the gate entrypoints.
 */
export function validateProjectConfig(root: string): ConfigFinding[] {
  const findings: ConfigFinding[] = [];
  const manifestPath = join(root, "package.json");
  if (!existsSync(manifestPath)) {
    return [{ check: "package.json", detail: "missing" }];
  }
  const manifest = parseJsonc(readFileSync(manifestPath, "utf8")) as {
    name?: string;
    version?: string;
    bin?: Record<string, string>;
    files?: string[];
    scripts?: Record<string, string>;
  };
  if (!manifest.name) {
    findings.push({ check: "package.name", detail: "missing" });
  }
  if (!manifest.version || !SEMVER_PATTERN.test(manifest.version)) {
    findings.push({ check: "package.version", detail: `invalid semver: ${manifest.version ?? "(none)"}` });
  }
  if (!manifest.files?.includes("dist")) {
    findings.push({ check: "package.files", detail: "publish allowlist must include dist" });
  }
  for (const [name, target] of Object.entries(manifest.bin ?? {})) {
    if (!existsSync(join(root, target))) {
      findings.push({ check: `package.bin.${name}`, detail: `target missing: ${target}` });
    }
  }
  const requiredScripts = ["build", "test", "lint", "typecheck", "secret-scan", "compliance-check", "package-audit"];
  for (const script of requiredScripts) {
    if (!manifest.scripts?.[script]) {
      findings.push({ check: `scripts.${script}`, detail: "missing" });
    }
  }
  findings.push(...validateTsConfig(root));
  findings.push(...validateViteConfig(root));
  findings.push(...validateMakefile(root));
  return findings;
}

function validateTsConfig(root: string): ConfigFinding[] {
  const path = join(root, "tsconfig.json");
  if (!existsSync(path)) {
    return [{ check: "tsconfig.json", detail: "missing" }];
  }
  const config = parseJsonc(readFileSync(path, "utf8")) as {
    compilerOptions?: { strict?: boolean };
  };
  if (config.compilerOptions?.strict !== true) {
    return [{ check: "tsconfig.strict", detail: "strict mode must be enabled" }];
  }
  return [];
}

function validateViteConfig(root: string): ConfigFinding[] {
  // Coverage thresholds now live in vite.config.ts (vite-plus consolidates
  // vitest/eslint/prettier/staged config); the check moved with them.
  const path = join(root, "vite.config.ts");
  if (!existsSync(path)) {
    return [{ check: "vite.config.ts", detail: "missing" }];
  }
  const content = readFileSync(path, "utf8");
  const thresholds = ["statements", "branches", "functions", "lines"];
  const findings: ConfigFinding[] = [];
  for (const metric of thresholds) {
    const match = content.match(new RegExp(`${metric}\\s*:\\s*(\\d+)`));
    if (!match || Number(match[1]) < 80) {
      findings.push({ check: `coverage.${metric}`, detail: "threshold must be at least 80" });
    }
  }
  return findings;
}

function validateMakefile(root: string): ConfigFinding[] {
  const path = join(root, "Makefile");
  if (!existsSync(path)) {
    return [{ check: "Makefile", detail: "missing" }];
  }
  const content = readFileSync(path, "utf8");
  const required = ["quality-gates:", "all-gates:", "quality:", "sign-off:", "packaging:"];
  return required
    .filter((target) => !content.includes(target))
    .map((target) => ({ check: `Makefile.${target}`, detail: "target missing" }));
}

export async function main(): Promise<number> {
  const findings = validateProjectConfig(process.cwd());
  if (findings.length > 0) {
    process.stderr.write(`❌ ${findings.length} configuration problem(s):\n`);
    for (const finding of findings) {
      process.stderr.write(`   ${finding.check}: ${finding.detail}\n`);
    }
    return 1;
  }
  process.stdout.write("✓ Configuration validation passed\n");
  return 0;
}

const invokedDirectly = process.argv[1]?.endsWith("config-check.ts") ?? false;
if (invokedDirectly) {
  process.exitCode = await main();
}

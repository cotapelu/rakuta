#!/usr/bin/env tsx
/**
 * Artifact Verification (Gate 4).
 *
 * `npm run build` only proves the bundler emitted files. This walks every
 * artifact the runtime loads *by path* — capability plugins, skills,
 * master-tool commands, the child worker, the CLI bin — and imports or stats
 * each one, so a layout regression fails loudly here.
 *
 * The regression it exists for: `vp pack` flattens every module into a chunk at
 * the root of `dist/`, so `__dirname` no longer carries the source-relative path
 * the source tree had. `getPluginsPath()` computed `dist/plugins`, which does
 * not exist, so a published package booted with "0 plugins, 0 capabilities" —
 * every capability, skill and slash-command silently absent while the build,
 * the tests and every other gate stayed green.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** This script's own directory (`<repo>/scripts`), resolved without a bundler. */
const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(SCRIPTS_DIR);
const DIST = join(ROOT, "dist");

interface Check { name: string; ok: boolean; detail: string }
const checks: Check[] = [];

function record(name: string, ok: boolean, detail: string): void {
  checks.push({ name, ok, detail });
}

/** Import a dist module with a cache-busting query so re-runs re-evaluate it. */
async function importDist(relPath: string): Promise<any> {
  const url = `${pathToFileURL(join(DIST, relPath)).href}?verify=${Date.now()}`;
  return import(url);
}

/** Directories below `root`, or [] when it cannot be read. */
function subdirs(root: string): string[] {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

/** True when `dir` holds at least one file whose name ends with `suffix`. */
function holdsWithSuffix(dir: string, suffix: string): boolean {
  try {
    return readdirSync(dir).some((entry) => entry.endsWith(suffix));
  } catch {
    return false;
  }
}

async function verifyCliBin(): Promise<void> {
  const cliPath = join(DIST, "cli.mjs");
  if (!existsSync(cliPath)) {
    record("cli.mjs present", false, cliPath);
    return;
  }
  record("cli.mjs present", true, cliPath);
  record("cli.mjs shebang", readFileSync(cliPath, "utf8").startsWith("#!/usr/bin/env node"), cliPath);
  record("cli.mjs executable bit", (statSync(cliPath).mode & 0o111) !== 0, "packed with the exec bit");

  // The version and help paths exercise the bin end to end through `node`, so a
  // broken module graph fails here rather than in a user's terminal.
  const binProbes: Array<{ label: string; args: string[] }> = [
    { label: "--version", args: ["--version"] },
    { label: "--help", args: ["--help"] },
  ];
  for (const probe of binProbes) {
    const run = spawnSync(process.execPath, [cliPath, ...probe.args], { encoding: "utf8", timeout: 60000 });
    const output = `${run.stdout ?? ""}${run.stderr ?? ""}`;
    const lines = output.split("\n").filter((line) => line.trim() !== "");
    record(`rakuta ${probe.label} runs`, run.status === 0, lines.at(-2) ?? lines[0] ?? "");
  }
}

async function verifyPlugins(): Promise<void> {
  const pluginsRoot = join(DIST, "extensions", "capability-system", "plugins");
  const pluginIds = subdirs(pluginsRoot);
  record("plugins directory resolvable", pluginIds.length > 0, pluginsRoot);

  let capabilities = 0;
  for (const pluginId of pluginIds) {
    const manifestPath = join(pluginsRoot, pluginId, "manifest.json");
    if (!existsSync(manifestPath)) {
      record(`plugin ${pluginId} manifest`, false, manifestPath);
      continue;
    }
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      capabilities: Array<{ id: string; execute: string; renderer?: string | null }>;
    };
    record(`plugin ${pluginId} manifest`, true, `${manifest.capabilities.length} capabilities`);

    for (const cap of manifest.capabilities) {
      const rel = relative(DIST, join(pluginsRoot, pluginId, cap.execute));
      const mjs = rel.replace(/\.ts$/, ".mjs");
      if (!existsSync(join(DIST, mjs))) {
        record(`capability ${pluginId}.${cap.id}`, false, `missing ${mjs}`);
        continue;
      }
      try {
        const mod = await importDist(mjs);
        const ok = typeof mod.execute === "function";
        record(`capability ${pluginId}.${cap.id}`, ok, ok ? "execute exported" : "no execute export");
        if (ok) capabilities += 1;
      } catch (error) {
        record(`capability ${pluginId}.${cap.id}`, false, String(error).slice(0, 120));
      }

      if (cap.renderer) {
        const rMjs = relative(DIST, join(pluginsRoot, pluginId, cap.renderer)).replace(/\.ts$/, ".mjs");
        try {
          record(`renderer ${pluginId}.${cap.id}`, existsSync(join(DIST, rMjs)), rMjs);
        } catch (error) {
          record(`renderer ${pluginId}.${cap.id}`, false, String(error).slice(0, 120));
        }
      }
    }
  }
  record("capability count", capabilities >= 31, `${capabilities}/31`);
}

async function verifySkills(): Promise<void> {
  const candidates = [
    join(DIST, "extensions", "tools", "skill-reader", "skills"),
    join(DIST, "skills"),
  ];
  const found = candidates.find((dir) => holdsWithSuffix(dir, ".md"));
  record("skills directory resolvable", Boolean(found), found ?? candidates.join(" | "));

  if (!found) return;
  const names = readdirSync(found).filter((entry) => entry.endsWith(".md"));
  for (const name of names) {
    const content = readFileSync(join(found, name), "utf8");
    record(`skill ${name} readable`, content.length > 0, `${content.length} bytes`);
  }
}

async function verifyRuntimeScripts(): Promise<void> {
  const commandsRoot = join(DIST, "extensions", "master-tool", "commands");
  record("master-tool commands resolvable", subdirs(commandsRoot).length > 0, commandsRoot);

  const workerCandidates = [
    join(DIST, "tools", "multi-agent", "worker", "child-worker.mjs"),
    join(DIST, "worker", "child-worker.mjs"),
  ];
  const worker = workerCandidates.find((file) => existsSync(file));
  record("child worker script resolvable", Boolean(worker), worker ?? workerCandidates.join(" | "));

  const parserWorker = join(DIST, "extensions", "capability-system", "plugins", "codebase", "capabilities", "parserWorker.js");
  record("parser worker script resolvable", existsSync(parserWorker), parserWorker);
}

async function main(): Promise<void> {
  if (!existsSync(DIST)) {
    console.error("❌ dist/ is missing — run `npm run build` first.");
    process.exit(1);
  }
  await verifyCliBin();
  await verifyPlugins();
  await verifySkills();
  await verifyRuntimeScripts();

  const failed = checks.filter((check) => !check.ok);
  for (const check of checks) {
    console.log(`${check.ok ? "✔" : "✘"} ${check.name} — ${check.detail}`);
  }
  console.log(`\n=== Gate 4: Artifact Verification ===`);
  console.log(`${checks.length - failed.length}/${checks.length} artifact checks passed`);
  if (failed.length > 0) {
    console.error("\n❌ FAILURES:");
    for (const check of failed) console.error(`  ✘ ${check.name}: ${check.detail}`);
    process.exit(1);
  }
  console.log("✓ Artifact verification passed");
}

void main();
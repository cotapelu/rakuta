/**
 * Where the bundled skill templates live, across build layouts.
 *
 * A bundler (`vp pack`) inlines every module into a chunk at the root of
 * `dist/`, so `__dirname` no longer carries the source-relative path the source
 * tree had: the templates that live at
 * `src/extensions/tools/skill-reader/skills/` are emitted at
 * `dist/extensions/tools/skill-reader/skills/`, two segments deeper than
 * `join(__dirname, "skills")` computes. Both readers of this directory — the
 * `read_skill` command and the dynamic skill list — therefore resolve it here,
 * once, rather than each guessing a layout (shotgun surgery).
 *
 * The source layout is tried first so a checked-out tree, and the unit tests
 * that assert on it, keep resolving exactly where they did before.
 */
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { firstDirWith, holdsMarkdown } from "../../../utils/asset-path.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** Every directory the bundled skill templates can live in, in order. */
export function skillsDirCandidates(): string[] {
  return [
    path.join(__dirname, "skills"),
    path.join(__dirname, "skill-reader", "skills"),
    path.join(__dirname, "extensions", "tools", "skill-reader", "skills"),
    path.join(__dirname, "tools", "skills", "skills-md"),
  ];
}

/**
 * The skills directory that actually holds `.md` templates.
 *
 * Falls back to the source-layout path when no candidate matches, so a missing
 * directory is reported by the reader rather than silently resolved elsewhere.
 */
export function getSkillsDir(): string {
  const candidates = skillsDirCandidates();
  return firstDirWith(candidates, holdsMarkdown) ?? candidates[0] ?? process.cwd();
}
/**
 * Re-export of the canonical default-assistant prompt (Cycle 37).
 *
 * This file used to hold a second, near-identical copy of the prompt (338
 * duplicated lines, §4.4), and its `sourceInfo.path` still pointed at
 * `src/buildin/extensions/prompts/...` — a directory that no longer exists, so
 * every consumer of the prompt-hooks registry saw a provenance path that could
 * never be opened.
 *
 * The single definition lives in `src/prompts/default-assistant.prompt.ts`.
 * Both entry paths (`runtime/factory.ts` and the prompt-hooks registry) now
 * resolve to the SAME object, so the prompt's name, content and provenance are
 * one value instead of two that drift.
 *
 * The name stays `jf` deliberately: `/prompt <name>` resolves templates by
 * name, so renaming it is a breaking contract change for anyone who typed it.
 * See `src/utils/program-name.ts` for the full compat-surface map.
 */

export {
  defaultAssistantPrompt,
  defaultAssistantPrompt as default,
} from "../../../prompts/default-assistant.prompt.js";

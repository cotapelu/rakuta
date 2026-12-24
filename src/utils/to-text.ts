/**
 * Coerce a value to display text, without ever rendering `[object Object]`.
 *
 * `String(value)` on a value typed `unknown` (or anything object-shaped) silently
 * produces `[object Object]`, and the type-aware lint flags it for that reason.
 * Both call sites in this repo hand user-supplied data straight to a text field
 * — a workspace entry, and a link read out of a config row — where
 * `[object Object]` is not a cosmetic problem but a wrong answer. Objects are
 * therefore serialised rather than default-stringified; primitives keep the
 * exact spelling `String()` would have given them.
 */
function toStringSafe(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "bigint" || typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

export function toText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return toStringSafe(value);
}
#!/usr/bin/env node
/**
 * Smart Guideline Generator
 *
 * Tự động sinh prompt guidelines chất lượng cao từ TypeBox schema.
 * Không cần manual write guidelines cho từng capability.
 */
import type { TSchema } from "typebox";
// ============================================================================
// TYPES
// ============================================================================
const MAX_VARIATIONS = 3;
/**
 * A JSON-Schema-shaped value: the generator only reads `type`, `properties`,
 * `required` and friends off it. TypeBox's `TSchema` satisfies this shape but
 * does not declare an index signature, so callers pass it as a structure we
 * read by name rather than indexing it directly.
 */
type SchemaLike = {
  type?: unknown;
  properties?: Record<string, unknown>;
  required?: unknown;
  description?: unknown;
  enum?: unknown;
  items?: unknown;
  example?: unknown;
  default?: unknown;
  [key: string]: unknown;
};
interface GeneratedGuidelines {
  parameters: string[];
  examples: string[];
  returns: string[] | undefined;
}
/**
 * Read a TypeBox schema as the JSON-Schema-shaped view the walker below uses.
 *
 * TypeBox's `TSchema` is a generic object node, so it satisfies the shape this
 * generator reads (`type`, `properties`, `required`) but does not declare the
 * index signature `SchemaLike` carries. One documented cast at this boundary
 * keeps the walker itself free of casts.
 */
function schemaView(schema: TSchema): SchemaLike {
  return schema as unknown as SchemaLike;
}
// ============================================================================
// MAIN FUNCTION
// ============================================================================
/**
 * Generate comprehensive guidelines from schema.
 * 
 * @param capabilityId - Full ID (e.g., "dev.test")
 * @param inputSchema - TypeBox input schema (plain object)
 * @param outputSchema - Optional output schema
 * @param customGuidelines - Additional custom guidelines from manifest (preserved)
 * @returns Array of guideline strings ready for promptGuidelines
 */
export function generateCapabilityGuidelines(
  capabilityId: string,
  inputSchema: TSchema,
  outputSchema?: TSchema,
  customGuidelines: string[] = []
): string[] {
  const generated = generateFromSchema(capabilityId, inputSchema, outputSchema);
  // Merge: custom first, then auto-generated
  return [
    ...customGuidelines,
    ...generated.parameters,
    "",
    ...generated.examples,
    ...(generated.returns ? ["", ...generated.returns] : [])
  ].filter(line => line !== ""); // Remove empty lines
}
// ============================================================================
// SCHEMA PROCESSING
// ============================================================================
function generateFromSchema(
  capabilityId: string,
  inputSchema: TSchema,
  outputSchema?: TSchema
): GeneratedGuidelines {
  const paramsSection = generateParametersSection(schemaView(inputSchema));
  const examples = generateExamples(capabilityId, schemaView(inputSchema));
  const returns = outputSchema ? generateReturnsSection(schemaView(outputSchema)) : undefined;
  return {
    parameters: paramsSection,
    examples,
    returns
  };
}
function generateParametersSection(schema: SchemaLike): string[] {
  const lines: string[] = ["Parameters:"];
  if (schema.type !== "object" || !schema.properties) {
    lines.push("  (No structured parameters)");
    return lines;
  }
  const props = schema.properties as Record<string, SchemaLike>;
  const required = typeof schema.required === "object" && Array.isArray(schema.required)
    ? (schema.required as string[])
    : [];
  for (const [key, prop] of Object.entries(props)) {
    lines.push(...processProperty(key, prop, required));
  }
  return lines;
}
function processProperty(key: string, prop: SchemaLike, required: string[]): string[] {
  const type = prop.type ?? "any";
  // JSON Schema descriptions are strings; non-string values render as empty.
  const description = typeof prop.description === "string" ? prop.description : "";
  const isRequired = required.includes(key);
  const reqTag = isRequired ? "[Required]" : "[Optional]";
  const typeStr = formatType(type);
  const example = getExampleValue(prop);
  const exampleStr = example !== undefined ? `Example: \`${JSON.stringify(example)}\`` : "";
  const result: string[] = [`  • \`${key}\` (${typeStr}) ${reqTag} ${description}`];
  if (exampleStr) result.push(`    ${exampleStr}`);
  return result;
}
function generateExamples(capabilityId: string, schema: SchemaLike): string[] {
  const lines: string[] = ["Examples:"];
  if (schema.type !== "object" || !schema.properties) {
    lines.push(`  • Minimal: { "capability": "${capabilityId}", "params": {} }`);
    return lines;
  }
  const props = schema.properties as Record<string, SchemaLike>;
  const required = typeof schema.required === "object" && Array.isArray(schema.required)
    ? (schema.required as string[])
    : [];
  lines.push(buildMinimalExample(capabilityId, props, required));
  const fullExample = buildFullExample(capabilityId, props);
  if (fullExample) lines.push(fullExample);
  lines.push(...generateVariations(capabilityId, props, required));
  return lines;
}
function buildMinimalExample(capabilityId: string, props: Record<string, SchemaLike>, required: string[]): string {
  const minimalParams: Record<string, unknown> = {};
  for (const key of required) {
    if (props[key]) {
      minimalParams[key] = getExampleValue(props[key]);
    }
  }
  return `  • Minimal: ${JSON.stringify({ capability: capabilityId, params: minimalParams })}`;
}
function buildFullExample(capabilityId: string, props: Record<string, SchemaLike>): string | null {
  const fullParams: Record<string, unknown> = {};
  for (const [key, prop] of Object.entries(props)) {
    fullParams[key] = getExampleValue(prop);
  }
  if (Object.keys(fullParams).length === 0) return null;
  return `  • Full: ${JSON.stringify({ capability: capabilityId, params: fullParams })}`;
}
function generateVariations(
  capabilityId: string,
  props: Record<string, SchemaLike>,
  required: string[]
): string[] {
  const variations: string[] = [];
  for (const [key, prop] of Object.entries(props)) {
    if (required.includes(key)) continue;
    const type = prop.type;
    if (!type) continue;
    variations.push(...processVariationForProp(capabilityId, key, prop, type));
  }
  return variations.slice(0, MAX_VARIATIONS);
}
function processVariationForProp(capabilityId: string, key: string, prop: SchemaLike, type: unknown): string[] {
  const result: string[] = [];
  if (type === "boolean") {
    result.push(`  • With ${key}=true: { "capability": "${capabilityId}", "params": { "${key}": true } }`);
    result.push(`  • With ${key}=false: { "capability": "${capabilityId}", "params": { "${key}": false } }`);
  } else if (type === "array") {
    result.push(`  • With ${key}=["item1", "item2"]: { "capability": "${capabilityId}", "params": { "${key}": ["item1", "item2"] } }`);
  } else if (type === "string" && Array.isArray(prop.enum) && prop.enum.length > 0) {
    const exampleVal = String(prop.enum[0]);
    result.push(`  • With ${key}="${exampleVal}": { "capability": "${capabilityId}", "params": { "${key}": "${exampleVal}" } }`);
  }
  return result;
}
function generateReturnsSection(schema: SchemaLike): string[] {
  const lines: string[] = ["Returns:"];
  if (schema.type !== "object" || !schema.properties) {
    lines.push("  Returns a result object with content, details, and isError fields.");
    return lines;
  }
  const props = schema.properties as Record<string, SchemaLike>;
  for (const [key, prop] of Object.entries(props)) {
    lines.push(formatPropertyLine(key, prop));
  }
  return [...lines, "", ...standardFieldsLines()];
}
function standardFieldsLines(): string[] {
  return [
    "Standard fields always present:",
    "  • `content`: Array of {type, text/url} responses",
    "  • `isError`: boolean indicating success/failure",
    "  • `details`: Additional context object",
  ];
}
function formatPropertyLine(key: string, prop: SchemaLike): string {
  const type = prop.type ? formatType(prop.type) : "any";
  const description = typeof prop.description === "string" ? prop.description : "";
  return `  • \`${key}\` (${type}): ${description}`;
}
// ============================================================================
// HELPERS
// ============================================================================
function formatType(type: unknown): string {
  if (typeof type === "string") return type;
  if (Array.isArray(type)) return type.join(" | ");
  if (type === null) return "null";
  return JSON.stringify(type);
}
function getExampleValue(prop: SchemaLike, parentDescription: string = ""): unknown {
  if (prop.example !== undefined) return prop.example;
  if (prop.default !== undefined) return prop.default;
  const type = prop.type;
  const description = prop.description ?? parentDescription;
  const typeHandlers: Record<string, (prop: SchemaLike, description: string) => unknown> = {
    string: (p, d) => getStringExample(p, d),
    number: () => 0,
    boolean: (_p, d) => getBooleanExample(d),
    array: (p, d) => getArrayExample(p, d),
    object: (p, d) => p.properties ? getObjectExample(p, d) : undefined,
  };
  const handler = typeof type === "string" ? typeHandlers[type] : undefined;
  return handler ? handler(prop, typeof description === "string" ? description : JSON.stringify(description ?? "")) : undefined;
}
const STRING_EXAMPLE_PATTERNS: Array<{ pattern: RegExp; example: string }> = [
  { pattern: /file|path|\.ts|\.js/i, example: "src/example.test.ts" },
  { pattern: /name/i, example: "example" },
  { pattern: /url|link|http/i, example: "https://example.com" },
  { pattern: /email/i, example: "user@example.com" },
  { pattern: /directory|folder/i, example: "./src" },
  { pattern: /branch/i, example: "main" },
  { pattern: /commit/i, example: "HEAD" },
];
function getStringExample(prop: SchemaLike, description: string): unknown {
  // Try enum first
  if (Array.isArray(prop.enum) && prop.enum.length > 0) return prop.enum[0];
  // Context-aware examples from description
  for (const { pattern, example } of STRING_EXAMPLE_PATTERNS) {
    if (pattern.test(description)) return example;
  }
  return "example";
}
function getBooleanExample(description: string): boolean {
  // Common boolean defaults from description. Case-insensitive: a schema
  // author may write "Enable watching", "Watch mode" or "watch mode" for the
  // same intent, and the example must read the same either way.
  const lower = description.toLowerCase();
  if (lower.includes("enable") || lower.includes("watch") || lower.includes("verbose")) return true;
  if (lower.includes("dry run") || lower.includes("quiet")) return false;
  return false;
}
function getArrayExample(prop: SchemaLike, parentDescription: string): unknown[] {
  const items = prop.items as SchemaLike | undefined;
  if (items) {
    const itemExample = getExampleValue(items, parentDescription);
    return [itemExample];
  }
  return [];
}
function getObjectExample(prop: SchemaLike, parentDescription: string): Record<string, unknown> {
  const objExample: Record<string, unknown> = {};
  const properties = prop.properties;
  if (!properties || typeof properties !== "object") return objExample;
  for (const [k, p] of Object.entries(properties as SchemaLike)) {
    objExample[k] = getExampleValue(p as SchemaLike, parentDescription);
  }
  return objExample;
}
// ============================================================================
// EXPORT
// ============================================================================
export function extractMinimalParams(schema: TSchema): Record<string, unknown> {
  const view = schemaView(schema);
  if (view.type !== "object" || !view.properties) return {};
  const props = view.properties as Record<string, SchemaLike>;
  const required = (view.required as string[] | undefined) ?? [];
  const minimal: Record<string, unknown> = {};
  for (const key of required) {
    if (props[key]) {
      minimal[key] = getExampleValue(props[key]);
    }
  }
  return minimal;
}
export default generateCapabilityGuidelines;
export { getExampleValue };

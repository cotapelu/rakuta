/**
 * Schema validation for bash-action arguments.
 *
 * Extracted from bash-actions.ts (Cycle 32). The messages are what a model
 * reads after sending a wrong type, so they are kept verbatim: a rewritten
 * message is a silent regression this module cannot test against.
 */

/** The error message of a value whose primitive type does not match. */
export function checkPrimitiveType(value: unknown, type: string | undefined): string | null {
  if (type === 'string') return typeof value !== 'string' ? 'Must be string' : null;
  if (type === 'number') return typeof value !== 'number' ? 'Must be number' : null;
  if (type === 'boolean') return typeof value !== 'boolean' ? 'Must be boolean' : null;
  if (type === 'integer') return !Number.isInteger(value) ? 'Must be integer' : null;
  return null;
}

/** A schema constraint object. */
interface TypeDef {
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  type?: string;
  [key: string]: unknown;
}

/** The error message of a value that violates a schema constraint. */
export function checkConstraints(value: unknown, typeDef: TypeDef): string | null {
  if (typeDef.enum !== undefined && !typeDef.enum.includes(value)) {
    return `Must be one of: ${typeDef.enum.join(', ')}`;
  }
  if (typeDef.minimum !== undefined && typeof value === 'number' && value < typeDef.minimum) {
    return `>= ${typeDef.minimum}`;
  }
  if (typeDef.maximum !== undefined && typeof value === 'number' && value > typeDef.maximum) {
    return `<= ${typeDef.maximum}`;
  }
  return null;
}

/** The error message of a value that does not match its schema type. */
export function checkValueType(value: unknown, typeDef: TypeDef): string | null {
  return checkPrimitiveType(value, typeDef.type) ?? checkConstraints(value, typeDef);
}

/** One validation error: the field that failed and why. */
export interface ValidationError {
  path?: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  errors?: ValidationError[];
}

/** Errors for the required fields the args are missing. */
export function checkRequiredFields(args: Record<string, unknown>, required: string[]): Array<{ path: string; message: string }> {
  const errors: Array<{ path: string; message: string }> = [];
  for (const field of required) {
    if (args[field] === undefined) errors.push({ path: field, message: 'Required' });
  }
  return errors;
}

/** Errors for the present fields whose type or constraints do not match. */
export function checkFieldTypes(
  args: Record<string, unknown>,
  props: Record<string, TypeDef>
): ValidationError[] {
  const errors: ValidationError[] = [];
  for (const [key, typeDef] of Object.entries(props)) {
    if (args[key] === undefined) continue;
    const message = checkValueType(args[key], typeDef);
    if (message !== null) errors.push({ path: key, message });
  }
  return errors;
}

/** Every validation error of one args/schema pair (no throw). */
export function collectValidationErrors(args: Record<string, unknown>, schema: { required?: string[]; properties?: Record<string, TypeDef> }): ValidationError[] {
  return [
    ...checkRequiredFields(args, schema.required ?? []),
    ...checkFieldTypes(args, schema.properties ?? {}),
  ];
}

/** The verdict of one args/schema pair; a broken schema fails, not crashes. */
export function validateArgs(args: Record<string, unknown>, schema: { required?: string[]; properties?: Record<string, TypeDef> } | undefined): ValidationResult {
  if (schema === undefined) return { valid: true };
  try {
    const errors = collectValidationErrors(args, schema);
    return { valid: errors.length === 0, errors };
  } catch (e) {
    return { valid: false, errors: [{ message: String(e) }] };
  }
}

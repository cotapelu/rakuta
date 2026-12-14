/**
 * Schema validation for bash-action arguments.
 *
 * Extracted from bash-actions.ts (Cycle 32). The messages are what a model
 * reads after sending a wrong type, so they are kept verbatim: a rewritten
 * message is a silent regression this module cannot test against.
 */

/** The error message of a value whose primitive type does not match. */
export function checkPrimitiveType(value: any, type: string | undefined): string | null {
  if (type === 'string') return typeof value !== 'string' ? 'Must be string' : null;
  if (type === 'number') return typeof value !== 'number' ? 'Must be number' : null;
  if (type === 'boolean') return typeof value !== 'boolean' ? 'Must be boolean' : null;
  if (type === 'integer') return !Number.isInteger(value) ? 'Must be integer' : null;
  return null;
}

/** The error message of a value that violates a schema constraint. */
export function checkConstraints(value: any, typeDef: any): string | null {
  if (typeDef.enum && !typeDef.enum.includes(value)) {
    return `Must be one of: ${typeDef.enum.join(', ')}`;
  }
  if (typeDef.minimum !== undefined && value < typeDef.minimum) {
    return `>= ${typeDef.minimum}`;
  }
  if (typeDef.maximum !== undefined && value > typeDef.maximum) {
    return `<= ${typeDef.maximum}`;
  }
  return null;
}

/** The error message of a value that does not match its schema type. */
export function checkValueType(value: any, typeDef: any): string | null {
  return checkPrimitiveType(value, typeDef.type) ?? checkConstraints(value, typeDef);
}
/**
 * The measurement core of `codebase.quality_gate`.
 *
 * Every function here turns source text into a number, and a wrong number does
 * not crash — it reports a *better* project than it is, which is the one
 * direction a quality gate must never be wrong in. That is why these are worth
 * their own module with their own tests: the scoring functions in `quality_gate.ts`
 * are I/O-shaped and hard to pin, while these are pure.
 *
 * Extracted from `quality_gate.ts` (758 lines) so the capability file is the
 * file discovery and scoring orchestration only.
 *
 * Three false negatives were found here by the tests and fixed at the source
 * (see the comments at each site): every unnamed function measured as
 * `<anonymous>`, no promise `.catch()` was ever recognised as error handling,
 * and no `typeof` guard was recognised as input validation.
 *
 * @module pi-extension/capability-system/codebase/quality-gate-analysis.js
 */

import { createRequire } from 'module';

const require = createRequire(import.meta.url);

export interface FunctionStat {
  name: string;
  startLine: number;
  endLine: number;
  complexity: number;
}

// AST walker
export function walk(node: any, visitor: (n: any, parent?: any) => void, parent?: any) {
  if (!node || typeof node !== 'object') return;
  visitor(node, parent);
  for (const key in node) {
    if (node[key] && typeof node[key] === 'object') {
      if (Array.isArray(node[key])) {
        node[key].forEach((child: any) => walk(child, visitor, node));
      } else {
        walk(node[key], visitor, node);
      }
    }
  }
}

// Cyclomatic complexity decision point counters
const DECISION_HANDLERS: Record<string, (n: any) => number> = {
  IfStatement: () => 1,
  ConditionalExpression: () => 1,
  SwitchStatement: (n: any) => Math.max(0, n.cases.length - 1),
  ForStatement: () => 1,
  WhileStatement: () => 1,
  DoWhileStatement: () => 1,
  LogicalExpression: (n: any) => (n.operator === '&&' || n.operator === '||') ? 1 : 0,
  CatchClause: () => 1,
};

export function countDecisions(node: any): number {
  let count = 0;
  walk(node, (n: any) => {
    const handler = DECISION_HANDLERS[n.type];
    if (handler) count += handler(n);
  });
  return count;
}

// Parse AST
export function parseAST(content: string, _filename: string): any {
  const parser = require('@typescript-eslint/parser');
  const { parse } = parser;
  return parse(content, { sourceType: "module", ecmaVersion: "latest", ts: true, jsx: true, errorOnUnknownVersion: false });
}

// Collect function statistics from AST
export function collectFunctionStats(ast: any): FunctionStat[] {
  const funcs: FunctionStat[] = [];
  // The walker hands the parent as the visitor's second argument. Reading it off
  // `node.parent` instead was a dead reference — the walker never writes onto the
  // node — so every unnamed function measured as '<anonymous>' and the per-function
  // lines report could not name the function a user actually has to shorten.
  walk(ast, (node: any, parent?: any) => {
    if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
      // Derive a name
      let name = '<anonymous>';
      if (node.id?.name) name = node.id.name;
      else if (parent?.type === 'AssignmentExpression' && parent.left?.type === 'Identifier') name = parent.left.name;
      else if (parent?.type === 'VariableDeclarator' && parent.id?.type === 'Identifier') name = parent.id.name;

      const startLine = node.loc.start.line;
      const endLine = node.loc.end.line;
      const complexity = 1 + countDecisions(node.body);
      funcs.push({ name, startLine, endLine, complexity });
    }
  });
  return funcs;
}

// Error handling scoring: ensure exported async functions have try/catch or error boundaries
export function hasErrorHandling(ast: any): boolean {
  let hasTryCatch = false;
  let hasCatchInAsync = false;
  walk(ast, (node: any) => {
    if (node.type === 'TryStatement') {
      hasTryCatch = true;
    }
    if (node.type === 'FunctionDeclaration' && node.async === true) {
      // Check if body contains try/catch
      if (node.body && node.body.type === 'BlockStatement') {
        walk(node.body, (n: any) => {
          if (n.type === 'CatchClause') hasCatchInAsync = true;
        });
      }
    }
    if (node.type === 'CallExpression') {
      // `promise.catch(handler)`: the callee is a MemberExpression, so the name
      // lives on `callee.property`, and reading only `callee.name` never matched
      // — leaving every promise-based error boundary invisible to this check.
      const calleeName = node.callee?.name ?? node.callee?.property?.name;
      if (calleeName === 'catch') hasCatchInAsync = true;
    }
  });
  return hasTryCatch || hasCatchInAsync;
}

// Input validation scoring: check that external inputs are validated
export function hasInputValidation(node: any): boolean {
  // Look for parameter checks: type checks, range checks, default values, validation libraries
  if (node.type !== 'FunctionDeclaration' && node.type !== 'FunctionExpression' && node.type !== 'ArrowFunctionExpression') return false;

  const params = node.params || [];
  if (params.length === 0) return true; // no inputs to validate

  let hasValidation = false;

  // Check body for validation patterns
  const checkBody = (n: any) => {
    if (!n || typeof n !== 'object') return;

    // Look for if statements checking params
    if (n.type === 'IfStatement') {
      const test = n.test;
      if (test && (test.type === 'BinaryExpression')) {
        // A `typeof x === 'string'` guard is the most common parameter check in
        // the codebase, and it is a UnaryExpression rather than a bare Identifier
        // on the left. Only matching the Identifier form left every typeof guard
        // invisible here, so the gate reported the parameter as unvalidated.
        const left = test.left;
        const leftName = left?.name ?? (left?.type === 'UnaryExpression' ? left.argument?.name : undefined);
        if (leftName && params.some((p: any) => p.name === leftName)) {
          hasValidation = true;
        }
      }
    }

    // Look for calls to validation libraries: zod.parse, yup.validate, class-validator, Joi
    if (n.type === 'CallExpression') {
      const callee = n.callee;
      // A member callee (`zod.parse`) carries the call name on `callee.property`,
      // not `callee.name` — reading only callee.name left every validation-library
      // call invisible, the same false-negative class as the three bugs fixed
      // above (see module header). `callee.member` is not emitted by the parser
      // for any CallExpression callee, so it is not consulted.
      const name = callee.name || (callee.property && callee.property.name);
      if (name && ['parse', 'validate', 'check', 'sanitize', 'isValid'].includes(name)) {
        // Also check if called on a validation schema
        if (callee.object && (callee.object.name === 'zod' || callee.object.name === 'yup' || callee.object.name === 'Joi')) {
          hasValidation = true;
        }
      }
    }

    // Recurse
    for (const key in n) {
      if (n[key] && typeof n[key] === 'object') {
        if (Array.isArray(n[key])) {
          for (const child of n[key]) checkBody(child);
        } else {
          checkBody(n[key]);
        }
      }
    }
  };

  checkBody(node.body);
  return hasValidation;
}

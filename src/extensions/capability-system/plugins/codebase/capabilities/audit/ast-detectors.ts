#!/usr/bin/env node
/**
 * AST-based security detectors for the system audit (N-6 seam).
 *
 * Extraction of the detector layer from audit.ts: each detector answers one
 * STRIDE question against one file's syntax tree, and each is independently
 * unit-tested (audit.ast.test.ts). They depend on nothing but the TypeScript
 * parser, so they can be loaded and tested without the audit runner.
 */

export async function parseAST(content: string): Promise<any> {
  const mod: any = await import("@typescript-eslint/parser");
  const parse = mod.parse ?? mod.default?.parse;
  if (typeof parse !== "function") return null;
  return parse(content, { sourceType: 'module', ecmaVersion: 'latest', ts: true, jsx: true, errorOnUnknownVersion: false });
}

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

/** Method name of a CallExpression callee, whichever spelling arrived. */
function calleeMethodName(node: any): string | null {
  const callee = node.callee;
  if (callee.type === 'MemberExpression' && callee.property.type === 'Identifier') {
    return callee.property.name;
  }
  if (callee.type === 'Identifier') return callee.name;
  return null;
}

/** True when the node is a static string literal. */
function isStringLiteral(node: any): boolean {
  return node.type === 'Literal' && typeof node.value === 'string';
}

/**
 * True when the node interpolates or concatenates a string — the shape every
 * detector below treats as dynamic (user-controlled) input.
 */
function isDynamicString(node: any): boolean {
  if (node.type === 'TemplateLiteral') return node.expressions.length > 0;
  if (node.type !== 'BinaryExpression' || node.operator !== '+') return false;
  return (
    isStringLiteral(node.left) || node.left.type === 'TemplateLiteral' ||
    isStringLiteral(node.right) || node.right.type === 'TemplateLiteral'
  );
}

/** One-based location of an AST node. */
function locationOf(node: any): { line: number; column: number } {
  return { line: node.loc.start.line, column: node.loc.start.column };
}

/**
 * Parse, then report the FIRST node for which `isFinding` returns true.
 *
 * A parse failure is not a finding: every detector swallows it (the caller
 * asked about a file that does not parse, which the type gate reports).
 */
async function detectFirst(
  content: string,
  isFinding: (node: any) => boolean,
): Promise<{ line: number; column: number } | null> {
  try {
    let found: any = null;
    walk(await parseAST(content), (node) => {
      if (found) return;
      if (isFinding(node)) found = node;
    });
    return found ? locationOf(found) : null;
  } catch {
    // ignore parse errors
  }
  return null;
}

/** Query methods whose first argument is the SQL that must never be built. */
const QUERY_METHODS = [
  'query', 'execute', 'raw', 'exec', 'selection',
  'find', 'findOne', 'findAll', 'update', 'delete', 'insert',
];

/** Command-spawning methods whose first argument is the executable line. */
const DANGEROUS_METHODS = ['exec', 'spawn', 'fork'];

/**
 * Detect SQL injection: a query method whose first argument is built from
 * fragments. A static string literal is the only safe shape — and a caller tool
 * that already carries the verbatim declaration is not a collision.
 */
export async function detectSqlInjection(content: string): Promise<{ line: number; column: number } | null> {
  return detectFirst(content, (node) => {
    if (node.type !== 'CallExpression') return false;
    const methodName = calleeMethodName(node);
    if (!methodName || !QUERY_METHODS.includes(methodName)) return false;
    const firstArg = node.arguments[0];
    if (!firstArg) return false;
    if (isStringLiteral(firstArg)) return false; // Safe: static string literal
    return isDynamicString(firstArg); // Unsafe: interpolation or concatenation
  });
}

// Detect command injection via exec/spawn/fork with dynamic input (template literals or concatenation)
export async function detectCommandInjection(content: string): Promise<{ line: number; column: number } | null> {
  return detectFirst(content, (node) => {
    if (node.type !== 'CallExpression') return false;
    const methodName = calleeMethodName(node);
    if (!methodName || !DANGEROUS_METHODS.includes(methodName)) return false;
    const firstArg = node.arguments[0];
    if (!firstArg) return false;
    // Dynamic argument, or a bare variable — likely straight from user input.
    return isDynamicString(firstArg) || firstArg.type === 'Identifier';
  });
}

/** The right-hand side of an `x.innerHTML = …` assignment, or null. */
function innerHtmlAssignment(node: any): any {
  if (node.type !== 'AssignmentExpression') return null;
  const prop = node.left?.type === 'MemberExpression' ? node.left.property : null;
  return prop?.type === 'Identifier' && prop.name === 'innerHTML' ? node.right : null;
}

/** The argument of `document.write(…)`, or null for any other write. */
function documentWriteArgument(node: any): any {
  const callee = node.callee;
  if (callee.type !== 'MemberExpression') return null;
  if (callee.property?.type !== 'Identifier' || callee.property.name !== 'write') return null;
  const obj = callee.object?.type === 'Identifier' ? callee.object.name : '';
  return obj === 'document' ? node.arguments[0] : null;
}

/** The argument of `res.send(…)` / `response.send(…)`, or null. */
function responseSendArgument(node: any): any {
  const callee = node.callee;
  if (callee.type !== 'MemberExpression') return null;
  const objName = callee.object?.type === 'Identifier' ? callee.object.name : '';
  if ((objName === 'res' || objName === 'response') && callee.property?.name === 'send') {
    return node.arguments[0];
  }
  return null;
}

/**
 * The argument a DOM/response sink would echo back, or null when the node is
 * not one of those sinks.
 */
function xssSinkArgument(node: any): any {
  if (node.type === 'AssignmentExpression') return innerHtmlAssignment(node);
  if (node.type !== 'CallExpression') return null;
  return documentWriteArgument(node) ?? responseSendArgument(node);
}

// Detect XSS via innerHTML, document.write, res.send with unsanitized user input
export async function detectXSS(content: string): Promise<{ line: number; column: number } | null> {
  return detectFirst(content, (node) => {
    const target = xssSinkArgument(node);
    if (!target) return false;
    // Unsafe when the echoed value is built from fragments, or is a variable.
    return isDynamicString(target) || target.type === 'Identifier';
  });
}

/** True when a CallExpression targets the official jwt object. */
function isJwtCall(node: any): boolean {
  const callee = node.callee;
  return (
    callee.type === 'MemberExpression' &&
    callee.object?.type === 'Identifier' &&
    (callee.object.name === 'jwt' || callee.object.name === 'JWT')
  );
}

/** Symmetric algorithms the v2 gate rejects for signing. */
const HMAC_ALGORITHMS = ['HS256', 'HS384', 'HS512'];

/** True when a jwt.sign options argument names a symmetric algorithm. */
function signsWithHmac(optionsArg: any): boolean {
  if (optionsArg?.type === 'Literal') return HMAC_ALGORITHMS.includes(optionsArg.value);
  if (optionsArg?.type !== 'ObjectExpression') return false;
  for (const prop of optionsArg.properties) {
    if (prop.type === 'Property' && prop.key?.name === 'algorithm') {
      if (prop.value.type === 'Literal' && HMAC_ALGORITHMS.includes(prop.value.value)) return true;
    }
  }
  return false;
}

/** The `algorithms` array of a jwt options argument, or [] when absent. */
function declaredAlgorithms(optionsArg: any): any[] {
  if (optionsArg?.type !== 'ObjectExpression') return [];
  for (const prop of optionsArg.properties) {
    if (prop.type === 'Property' && prop.key?.name === 'algorithms') {
      if (prop.value.type === 'ArrayExpression') return prop.value.elements;
    }
  }
  return [];
}

/** True when one of the declared algorithm literals equals `value`. */
function declaresAlgorithm(algorithms: any[], value: string): boolean {
  return algorithms.some((el: any) => el.type === 'Literal' && el.value === value);
}

/** What one jwt.* call contributes to the scan. */
interface JwtScan {
  /** Immediate finding: HS256 sign, or a verify that does not name RS256. */
  found: any;
  /** True when some verify call names RS256. */
  hasProperVerify: boolean;
  /** True when sign or decode was used (jwt appears in this file at all). */
  jwtUsed: boolean;
  firstSignNode: any;
  firstDecodeNode: any;
}

/** Record a jwt.sign call. */
function inspectJwtSign(node: any, state: JwtScan): void {
  state.jwtUsed = true;
  if (!state.firstSignNode) state.firstSignNode = node;
  // Cycle 53: this read `arguments[1]` — the secret/key — so the HMAC check never
  // fired and EVERY symmetric-signing finding was missed. The options object is
  // the third argument, matching `inspectJwtVerify` below. The "used without a
  // verify" fallback masked it: a sign with no verify was flagged anyway, for a
  // different reason, so the missing check was invisible.
  if (signsWithHmac(node.arguments[2])) state.found = node;
}

/**
 * Record a jwt.verify call. Naming RS256 is proper; anything else is flagged,
 * and `none` is flagged for the same reason (the caller is told separately
 * that any non-RS256 verify is a finding).
 */
function inspectJwtVerify(node: any, state: JwtScan): void {
  const algorithms = declaredAlgorithms(node.arguments[2]);
  if (declaresAlgorithm(algorithms, 'RS256')) state.hasProperVerify = true;
  else state.found = node;
}

/** Record a jwt.decode call. */
function inspectJwtDecode(node: any, state: JwtScan): void {
  state.jwtUsed = true;
  if (!state.firstDecodeNode) state.firstDecodeNode = node;
}

/** Visit one node as a possible `jwt.*` call, updating the scan state. */
function inspectJwtCall(node: any, state: JwtScan): void {
  if (state.found || node.type !== 'CallExpression' || !isJwtCall(node)) return;
  const methodName = calleeMethodName(node);
  if (methodName === 'sign') inspectJwtSign(node, state);
  else if (methodName === 'verify') inspectJwtVerify(node, state);
  else if (methodName === 'decode') inspectJwtDecode(node, state);
}

/** A fresh scan state: no findings, no jwt usage recorded yet. */
function newJwtScan(): JwtScan {
  return { found: null, hasProperVerify: false, jwtUsed: false, firstSignNode: null, firstDecodeNode: null };
}

/**
 * When JWT is used but never verified with RS256, flag the earliest usage
 * node — decode first, then sign, then any jwt call at all.
 */
function jwtUnverifiedFallback(state: JwtScan, ast: any): { line: number; column: number } | null {
  if (!state.jwtUsed || state.hasProperVerify) return null;
  const node = state.firstDecodeNode ?? state.firstSignNode ?? findJwtCall(ast);
  return node ? locationOf(node) : null;
}

// Detect JWT verification issues: sign with HS256, missing verify with RS256, and use of decode
export async function detectJwtVerification(content: string): Promise<{ line: number; column: number } | null> {
  try {
    const ast = await parseAST(content);
    const state = newJwtScan();
    walk(ast, (node) => inspectJwtCall(node, state));
    // An immediate issue (HS256 sign, or a verify without RS256) wins.
    if (state.found) return locationOf(state.found);
    // Otherwise JWT used but never verified still flags the earliest usage.
    return jwtUnverifiedFallback(state, ast);
  } catch {
    // ignore parse errors
  }
  return null;
}

/** The names the jwt library is imported under. */
const JWT_NAMES = ['jwt', 'JWT'];

/** True when a CallExpression names the jwt library in any position. */
function isJwtReference(node: any): boolean {
  const callee = node.callee;
  if (callee.type !== 'MemberExpression') {
    return callee.type === 'Identifier' && JWT_NAMES.includes(callee.name);
  }
  if (callee.object?.type === 'Identifier' && JWT_NAMES.includes(callee.object.name)) return true;
  return callee.property?.type === 'Identifier' && JWT_NAMES.includes(callee.property.name);
}

export function findJwtCall(ast: any): any {
  let found: any = null;
  walk(ast, (node) => {
    if (!found && node.type === 'CallExpression' && isJwtReference(node)) found = node;
  });
  return found;
}

/** True when a node references req.user, req.userId, or req.user.id. */
/** True when a member expression reads `req.user` or `req.userId`. */
function isReqUserMember(object: any, property: any): boolean {
  if (object?.type !== 'Identifier' || object.name !== 'req') return false;
  if (property?.type !== 'Identifier') return false;
  return property.name === 'user' || property.name === 'userId';
}

/** True when a member expression reads `req.user.<anything>` (nested). */
function isReqUserProperty(object: any, property: any): boolean {
  if (object?.type !== 'MemberExpression') return false;
  if (object.object?.type !== 'Identifier' || object.object.name !== 'req') return false;
  if (object.property?.type !== 'Identifier' || object.property.name !== 'user') return false;
  return property?.type === 'Identifier';
}

function isReqUserRef(node: any): boolean {
  if (node?.type !== 'MemberExpression') return false;
  const { object, property } = node;
  return isReqUserMember(object, property) || isReqUserProperty(object, property);
}

/** True when the function body mentions the request object (req, ctx, request). */
function usesRequestObject(funcNode: any): boolean {
  let uses = false;
  walk(funcNode, (n: any) => {
    if (n.type === 'Identifier' && (n.name === 'req' || n.name === 'ctx' || n.name === 'request')) {
      uses = true;
    }
  });
  return uses;
}

/** True when `where.userId` inside the options argument is a req.user reference. */
function optionsWhereTiesToUser(optionsArg: any): boolean {
  if (optionsArg?.type !== 'ObjectExpression') return false;
  for (const prop of optionsArg.properties) {
    if (prop.type !== 'Property' || prop.key?.name !== 'where') continue;
    if (prop.value?.type !== 'ObjectExpression') continue;
    for (const inner of prop.value.properties) {
      if (inner.type === 'Property' && inner.key?.name === 'userId' && isReqUserRef(inner.value)) return true;
    }
  }
  return false;
}

/**
 * True when the first argument ties the query to the caller: a `userId` that is
 * a req.user reference, or SQL that already binds the caller's id.
 */
function firstArgTiesToUser(firstArg: any): boolean {
  if (firstArg?.type === 'ObjectExpression') {
    for (const prop of firstArg.properties) {
      if (prop.type === 'Property' && prop.key?.name === 'userId' && isReqUserRef(prop.value)) return true;
    }
    return false;
  }
  if (firstArg?.type === 'Literal' && typeof firstArg.value === 'string') {
    return firstArg.value.includes('user_id') && (firstArg.value.includes('$req') || firstArg.value.includes('?'));
  }
  return false;
}

/** True when the query call already scopes its result to the requesting user. */
function hasUserIdFilter(callNode: any, methodName: string): boolean {
  if (methodName === 'findById' || methodName === 'findByPrimary') {
    // The options argument carries the where clause.
    return callNode.arguments.length >= 2 && optionsWhereTiesToUser(callNode.arguments[1]);
  }
  if (callNode.arguments.length === 0) return false;
  return firstArgTiesToUser(callNode.arguments[0]);
}

/** Data-access method names whose result must be scoped to the caller. */
const DATA_ACCESS_METHODS = ['findById', 'findOne', 'find', 'query', 'select', 'findByPrimary'];

/**
 * Method name of a data-access call.
 *
 * NOTE (pre-existing, preserved): a bare call resolves its name from the call
 * node, which has none, so only member-expression calls are ever matched.
 * Widening this changes what the IDOR dimension reports and needs its own
 * review — it is called out here rather than changed silently.
 */
function idorMethodName(node: any): string | null {
  const callee = node.callee;
  if (callee.type === 'MemberExpression') {
    return callee.property.type === 'Identifier' ? callee.property.name : null;
  }
  return node.name ?? null;
}

/** Every handler-shaped function in the file. */
function collectFunctions(ast: any): any[] {
  const functions: any[] = [];
  walk(ast, (node: any) => {
    const isVarFn = node.type === 'VariableDeclarator' && node.init?.type === 'FunctionExpression';
    if (node.type === 'FunctionDeclaration' || isVarFn || node.type === 'ArrowFunctionExpression') {
      functions.push(node);
    }
  });
  return functions;
}

/** The first data-access call inside one handler that is not scoped to the caller. */
function unguardedAccessIn(funcNode: any): any {
  let localFound: any = null;
  walk(funcNode, (n: any) => {
    if (localFound || n.type !== 'CallExpression') return;
    const methodName = idorMethodName(n);
    if (!methodName || !DATA_ACCESS_METHODS.includes(methodName)) return;
    if (!hasUserIdFilter(n, methodName)) localFound = n;
  });
  return localFound;
}

// Detect IDOR (Broken Access Control): missing ownership checks on data access
export async function detectIDOR(content: string): Promise<{ line: number; column: number } | null> {
  try {
    const ast = await parseAST(content);
    // Report the first handler that reads data without tying it to the caller.
    for (const func of collectFunctions(ast)) {
      if (!usesRequestObject(func)) continue;
      const unguarded = unguardedAccessIn(func);
      if (unguarded) return locationOf(unguarded);
    }
  } catch {
    // ignore parse errors
  }
  return null;
}

// Dimension 1: Business Logic Integrity

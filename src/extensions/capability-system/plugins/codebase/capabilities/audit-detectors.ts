/**
 * The five AST detectors of `codebase.audit`.
 *
 * Extracted from `audit.ts` so both the capability and the audit dimensions
 * depend on this module, and this module depends on neither — the previous
 * arrangement had the dimensions importing detectors out of `audit.ts`, which
 * made the two modules mutually dependent.
 *
 * Each detector is a pure `string -> {line, column} | null` that walks a
 * TypeScript AST. Every one swallows a parse error and returns null: these run
 * against whatever a user's repo contains, and a detector that threw would fail
 * the whole audit rather than reporting one finding.
 *
 * @module pi-extension/capability-system/codebase/audit-detectors.js
 */

import { createRequire } from 'module';

const require = createRequire(import.meta.url);

function parseAST(content: string): any {
  const parser = require('@typescript-eslint/parser');
  const { parse } = parser;
  return parse(content, { sourceType: 'module', ecmaVersion: 'latest', ts: true, jsx: true, errorOnUnknownVersion: false });
}

function walk(node: any, visitor: (n: any, parent?: any) => void, parent?: any) {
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

export function detectSqlInjection(content: string): { line: number; column: number } | null {
  try {
    const ast = parseAST(content);
    let found: any = null;
    walk(ast, (node) => {
      if (found) return;
      if (node.type === 'CallExpression') {
        const callee = node.callee;
        let methodName: string | null = null;
        if (callee.type === 'MemberExpression') {
          if (callee.property.type === 'Identifier') methodName = callee.property.name;
        } else if (callee.type === 'Identifier') {
          methodName = callee.name;
        }
        const queryMethods = ['query', 'execute', 'raw', 'exec', 'selection', 'find', 'findOne', 'findAll', 'update', 'delete', 'insert'];
        if (methodName && queryMethods.includes(methodName)) {
          const firstArg = node.arguments[0];
          if (!firstArg) return;
          // Safe: static string literal
          if (firstArg.type === 'Literal' && typeof firstArg.value === 'string') return;
          // Unsafe: template literal with expressions
          if (firstArg.type === 'TemplateLiteral' && firstArg.expressions.length > 0) {
            found = node;
            return;
          }
          // Unsafe: binary '+' concatenation with string parts
          if (firstArg.type === 'BinaryExpression' && firstArg.operator === '+') {
            const leftString = firstArg.left.type === 'Literal' && typeof firstArg.left.value === 'string' || firstArg.left.type === 'TemplateLiteral';
            const rightString = firstArg.right.type === 'Literal' && typeof firstArg.right.value === 'string' || firstArg.right.type === 'TemplateLiteral';
            if (leftString || rightString) {
              found = node;
              return;
            }
          }
        }
      }
    });
    if (found) {
      return { line: found.loc.start.line, column: found.loc.start.column };
    }
  } catch {
    // ignore parse errors
  }
  return null;
}

// Detect command injection via exec/spawn/fork with dynamic input (template literals or concatenation)
export function detectCommandInjection(content: string): { line: number; column: number } | null {
  try {
    const ast = parseAST(content);
    let found: any = null;
    walk(ast, (node) => {
      if (found) return;
      if (node.type === 'CallExpression') {
        const callee = node.callee;
        let methodName: string | null = null;
        if (callee.type === 'MemberExpression') {
          if (callee.property.type === 'Identifier') methodName = callee.property.name;
        } else if (callee.type === 'Identifier') {
          methodName = callee.name;
        }
        const dangerousMethods = ['exec', 'spawn', 'fork'];
        if (methodName && dangerousMethods.includes(methodName)) {
          const firstArg = node.arguments[0];
          if (!firstArg) return;
          // Unsafe if argument is dynamic: template literal with expressions or binary concatenation
          if (firstArg.type === 'TemplateLiteral' && firstArg.expressions.length > 0) {
            found = node;
            return;
          }
          if (firstArg.type === 'BinaryExpression' && firstArg.operator === '+') {
            // Check if either side is string-like (literal or template)
            const leftString = firstArg.left.type === 'Literal' && typeof firstArg.left.value === 'string' || firstArg.left.type === 'TemplateLiteral';
            const rightString = firstArg.right.type === 'Literal' && typeof firstArg.right.value === 'string' || firstArg.right.type === 'TemplateLiteral';
            if (leftString || rightString) {
              found = node;
              return;
            }
          }
          // Also unsafe if argument is a variable (likely from user input)
          if (firstArg.type === 'Identifier') {
            found = node;
            return;
          }
        }
      }
    });
    if (found) {
      return { line: found.loc.start.line, column: found.loc.start.column };
    }
  } catch {
    // ignore parse errors
  }
  return null;
}

// Detect XSS via innerHTML, document.write, res.send with unsanitized user input
export function detectXSS(content: string): { line: number; column: number } | null {
  try {
    const ast = parseAST(content);
    let found: any = null;
    walk(ast, (node) => {
      if (found) return;

      // Pattern 1: innerHTML assignment with dynamic content
      if (node.type === 'AssignmentExpression' || node.type === 'CallExpression') {
        let target: any = null;
        if (node.type === 'AssignmentExpression') {
          if (node.left?.type === 'MemberExpression') {
            const prop = node.left.property;
            if (prop.type === 'Identifier' && prop.name === 'innerHTML') {
              target = node.right;
            }
          }
        } else if (node.type === 'CallExpression') {
          // document.write(...)
          const callee = node.callee;
          if (callee.type === 'MemberExpression' && callee.property.type === 'Identifier' && callee.property.name === 'write') {
            if (callee.object.type === 'Identifier' && callee.object.name === 'document') {
              target = node.arguments[0];
            }
          }
          // res.send with raw HTML and dynamic input
          if (callee.type === 'MemberExpression') {
            const objName = callee.object?.type === 'Identifier' ? callee.object.name : '';
            if (objName === 'res' || objName === 'response') {
              if (callee.property?.type === 'Identifier' && callee.property.name === 'send') {
                target = node.arguments[0];
              }
            }
          }
        }

        if (target) {
          // Unsafe if target is template literal with expressions
          if (target.type === 'TemplateLiteral' && target.expressions.length > 0) {
            found = node;
            return;
          }
          // Unsafe if binary string concatenation
          if (target.type === 'BinaryExpression' && target.operator === '+') {
            const leftString = target.left.type === 'Literal' && typeof target.left.value === 'string' || target.left.type === 'TemplateLiteral';
            const rightString = target.right.type === 'Literal' && typeof target.right.value === 'string' || target.right.type === 'TemplateLiteral';
            if (leftString || rightString) {
              found = node;
              return;
            }
          }
          // Unsafe if variable (likely user input)
          if (target.type === 'Identifier') {
            found = node;
            return;
          }
        }
      }
    });
    if (found) {
      return { line: found.loc.start.line, column: found.loc.start.column };
    }
  } catch {
    // ignore parse errors
  }
  return null;
}

// Detect JWT verification issues: sign with HS256, missing verify with RS256, and use of decode
/**
 * The options argument of a `jwt.sign`/`jwt.verify` call.
 *
 * `sign` accepts it either as `arguments[1]` (the two-argument shorthand where
 * the payload is the only thing before it) or as the trailing argument. `verify`
 * always takes three. Taking the last object-or-literal-looking argument makes
 * both sign shapes work without guessing from the arity.
 */
function pickOptionsArg(args: any[]): any {
  for (let i = args.length - 1; i >= 1; i--) {
    const arg = args[i];
    if (arg?.type === 'ObjectExpression' || arg?.type === 'Literal') return arg;
  }
  return undefined;
}

export function detectJwtVerification(content: string): { line: number; column: number } | null {
  try {
    const ast = parseAST(content);
    let found: any = null; // immediate finding: HS256 sign or non-RS256 verify
    let hasProperVerify = false; // true if any verify call includes RS256
    let jwtUsed = false;
    let firstSignNode: any = null;
    let firstDecodeNode: any = null;

    walk(ast, (node) => {
      if (node.type === 'CallExpression') {
        const callee = node.callee;
        let methodName: string | null = null;
        if (callee.type === 'MemberExpression') {
          if (callee.property.type === 'Identifier') methodName = callee.property.name;
        } else if (callee.type === 'Identifier') {
          methodName = callee.name;
        }

        // Check if this is a jwt.* call
        const isJwtCall = callee.type === 'MemberExpression' && callee.object?.type === 'Identifier' && (callee.object.name === 'jwt' || callee.object.name === 'JWT');

        if (!isJwtCall) return;

        if (methodName === 'sign') {
          jwtUsed = true;
          if (!firstSignNode) firstSignNode = node;
          // `sign` has two documented shapes and the options are the LAST
          // argument in the one that matters:
          //   jwt.sign(payload, { algorithm })            -- 2-arg shorthand
          //   jwt.sign(payload, secret, { algorithm })    -- the jsonwebtoken
          //                                                    form, ~all usage
          // Reading only arguments[1] meant the second form handed us the
          // *secret*, an Identifier, so the HS256 check never ran and a
          // CRITICAL finding was reported as clean -- including the exact case
          // this whole detector exists for: a weakly-signed token next to a
          // correctly-verified one.
          const optionsArg = pickOptionsArg(node.arguments);
          if (optionsArg) {
            if (optionsArg.type === 'ObjectExpression') {
              for (const prop of optionsArg.properties) {
                if (prop.type === 'Property' && prop.key?.type === 'Identifier' && prop.key.name === 'algorithm') {
                  const val = prop.value;
                  if (val.type === 'Literal' && (val.value === 'HS256' || val.value === 'HS384' || val.value === 'HS512')) {
                    found = node;
                    return;
                  }
                }
              }
            } else if (optionsArg.type === 'Literal') {
              if (optionsArg.value === 'HS256' || optionsArg.value === 'HS384' || optionsArg.value === 'HS512') {
                found = node;
                return;
              }
            }
          }
        } else if (methodName === 'verify') {
          // verify(token, key, options): three arguments, options last.
          const optionsArg = node.arguments[2];
          let hasRS256 = false;
          if (optionsArg?.type === 'ObjectExpression') {
            for (const prop of optionsArg.properties) {
              if (prop.type === 'Property' && prop.key?.type === 'Identifier' && prop.key.name === 'algorithms') {
                const val = prop.value;
                if (val.type === 'ArrayExpression') {
                  for (const el of val.elements) {
                    if (el.type === 'Literal' && el.value === 'RS256') {
                      hasRS256 = true;
                    }
                  }
                }
              }
            }
          }
          if (hasRS256) {
            hasProperVerify = true;
          } else {
            // Check for 'none' algorithm (critical vulnerability)
            let hasNone = false;
            if (optionsArg?.type === 'ObjectExpression') {
              for (const prop of optionsArg.properties) {
                if (prop.type === 'Property' && prop.key?.type === 'Identifier' && prop.key.name === 'algorithms') {
                  const val = prop.value;
                  if (val.type === 'ArrayExpression') {
                    for (const el of val.elements) {
                      if (el.type === 'Literal' && el.value === 'none') {
                        hasNone = true;
                      }
                    }
                  }
                }
              }
            }
            if (hasNone) {
              // 'none' algorithm is a critical vulnerability
              found = node;
              return;
            }
            // Verify exists but does not specify RS256 -> flag
            found = node;
            return;
          }
        } else if (methodName === 'decode') {
          jwtUsed = true;
          if (!firstDecodeNode) firstDecodeNode = node;
          // Will be handled later if no proper verify
        }
      }
    });

    // If we already found an immediate issue (HS256 sign or non-RS256 verify), return it.
    if (found) {
      return { line: found.loc.start.line, column: found.loc.start.column };
    }

    // If JWT is used (sign or decode) but no proper verify (RS256) present, flag the earliest usage node.
    //
    // This used to end with a `findJwtCall(ast)` fallback. That helper is gone
    // because it was unreachable: `jwtUsed` is only ever set inside the sign and
    // decode branches, and both of those record the very node they are standing
    // on, so one of the two returns above always fires first. The helper also
    // matched shapes (`jwt(...)` bare, `foo.jwt(...)`) that the walk above skips
    // by design, so it could not have answered a question this walk poses.
    // 29 branches and 17 statements lived there and could never run.
    if (jwtUsed && !hasProperVerify) {
      if (firstDecodeNode) return { line: firstDecodeNode.loc.start.line, column: firstDecodeNode.loc.start.column };
      if (firstSignNode) return { line: firstSignNode.loc.start.line, column: firstSignNode.loc.start.column };
    }

  } catch {
    // ignore parse errors
  }
  return null;
}

// Detect IDOR (Broken Access Control): missing ownership checks on data access
export function detectIDOR(content: string): { line: number; column: number } | null {
  try {
    const ast = parseAST(content);
    let found: any = null;

    // Helper: check if a node references req.user, req.userId, or req.user.id
    //
    // `computed` on the MemberExpression is what separates a property read from
    // a variable read. Without it, `req[user]` -- a computed access whose
    // property node is the *variable* `user`, not the word "user" -- satisfied
    // `property.name === 'user'` and was accepted as an ownership check, so a
    // tenant id pulled out of an unrelated scope silenced a finding that should
    // have fired. (The flag lives on the outer node; `property.computed` is
    // always undefined.)
    const isReqUserRef = (node: any): boolean => {
      if (!node) return false;
      if (node.type === 'MemberExpression' && node.computed !== true) {
        // req.user or req.userId
        if (node.object?.type === 'Identifier' && node.object.name === 'req' && node.property?.type === 'Identifier' && (node.property.name === 'user' || node.property.name === 'userId')) {
          return true;
        }
        // req.user.id (nested)
        if (node.object?.type === 'MemberExpression' && node.object.computed !== true && node.object.object?.type === 'Identifier' && node.object.object.name === 'req' && node.object.property?.type === 'Identifier' && node.object.property.name === 'user' && node.property?.type === 'Identifier') {
          return true;
        }
      }
      return false;
    };

    // Determine if a function uses request object (req, ctx, request)
    const usesRequestObject = (funcNode: any): boolean => {
      let uses = false;
      walk(funcNode, (n: any) => {
        if (n.type === 'Identifier' && (n.name === 'req' || n.name === 'ctx' || n.name === 'request')) {
          uses = true;
        }
      });
      return uses;
    };

    // For a given query call node, determine if it has a userId filter from req.user
    const hasUserIdFilter = (callNode: any, methodName: string): boolean => {
      const args = callNode.arguments;
      if (methodName === 'findById' || methodName === 'findByPrimary') {
        // Look at second argument (options) for where clause containing userId from req.user
        if (args.length >= 2) {
          const optionsArg = args[1];
          if (optionsArg.type === 'ObjectExpression') {
            for (const prop of optionsArg.properties) {
              if (prop.type === 'Property' && prop.key?.type === 'Identifier' && prop.key.name === 'where') {
                const whereVal = prop.value;
                if (whereVal.type === 'ObjectExpression') {
                  for (const innerProp of whereVal.properties) {
                    if (innerProp.type === 'Property' && innerProp.key?.type === 'Identifier' && innerProp.key.name === 'userId') {
                      if (isReqUserRef(innerProp.value)) {
                        return true;
                      }
                    }
                  }
                }
              }
            }
          }
        }
        return false;
      } else {
        // For findOne, find, query, select: examine first argument
        if (args.length > 0) {
          const firstArg = args[0];
          if (firstArg.type === 'ObjectExpression') {
            for (const prop of firstArg.properties) {
              if (prop.type === 'Property' && prop.key?.type === 'Identifier' && prop.key.name === 'userId') {
                if (isReqUserRef(prop.value)) {
                  return true;
                }
              }
            }
          } else if (firstArg.type === 'Literal' && typeof firstArg.value === 'string') {
            const sql = firstArg.value;
            if (sql.includes('user_id') && (sql.includes('$req') || sql.includes('?'))) {
              return true;
            }
          }
        }
        return false;
      }
    };

    // Collect candidate functions (handlers)
    const functions: any[] = [];
    walk(ast, (node: any) => {
      if (node.type === 'FunctionDeclaration' || node.type === 'VariableDeclarator' && node.init?.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
        functions.push(node);
      }
    });

    for (const func of functions) {
      if (!usesRequestObject(func)) continue;

      // Walk the function to find query calls
      let localFound: any = null;
      walk(func, (n: any) => {
        if (localFound) return;
        if (n.type === 'CallExpression') {
          const callee = n.callee;
          let methodName: string | null = null;
          if (callee.type === 'MemberExpression') {
            if (callee.property.type === 'Identifier') methodName = callee.property.name;
          } else if (callee.type === 'Identifier') {
            methodName = n.name;
          }

          const methods = ['findById', 'findOne', 'find', 'query', 'select', 'findByPrimary'];
          if (methods.includes(methodName || '')) {
            if (!hasUserIdFilter(n, methodName!)) {
              localFound = n;
            }
          }
        }
      });
      if (localFound) {
        found = localFound;
        break;
      }
    }

    if (found) {
      return { line: found.loc.start.line, column: found.loc.start.column };
    }
  } catch {
    // ignore parse errors
  }
  return null;
}

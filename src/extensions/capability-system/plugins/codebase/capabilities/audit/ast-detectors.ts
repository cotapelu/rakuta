/**
 * AST-based security detectors for the system audit (N-6 seam).
 *
 * Extraction of the detector layer from audit.ts: each detector answers one
 * STRIDE question against one file's syntax tree, and each is independently
 * unit-tested (audit.ast.test.ts). They depend on nothing but the TypeScript
 * parser, so they can be loaded and tested without the audit runner.
 *
 * Split from the original 449-line God Object into focused modules:
 *   ast-helpers.ts      - AST walking, parseAST, locationOf, detectFirst
 *   ast-sql.ts          - detectSqlInjection
 *   ast-command.ts      - detectCommandInjection
 *   ast-xss.ts          - detectXSS
 *   ast-jwt.ts          - detectJwtVerification, signsWithHmac, declaredAlgorithms, declaresAlgorithm, findJwtCall
 *   ast-idor.ts         - detectIDOR, isReqUserRef, optionsWhereTiesToUser, firstArgTiesToUser, hasUserIdFilter, DATA_ACCESS_METHODS, idorMethodName, collectFunctions
 */

export {
  parseAST,
  walk,
  calleeMethodName,
  isStringLiteral,
  isDynamicString,
  locationOf,
  detectFirst,
} from "./ast-helpers.js";
export { detectSqlInjection } from "./ast-sql.js";
export { detectCommandInjection } from "./ast-command.js";
export { detectXSS } from "./ast-xss.js";
export {
  detectJwtVerification,
  signsWithHmac,
  declaredAlgorithms,
  declaresAlgorithm,
  findJwtCall,
} from "./ast-jwt.js";
export {
  detectIDOR,
  isReqUserRef,
  optionsWhereTiesToUser,
  firstArgTiesToUser,
  hasUserIdFilter,
  DATA_ACCESS_METHODS,
  idorMethodName,
  collectFunctions,
} from "./ast-idor.js";

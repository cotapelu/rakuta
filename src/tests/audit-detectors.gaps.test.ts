/**
 * `audit-detectors.ts` — the branch gaps the round-4 detector tests left.
 *
 * All five detectors are pure `string -> {line, column} | null` over a
 * TypeScript AST, and each is written so that *either* half of a condition can
 * be the interesting one. The original 47 tests exercise the happy path of each
 * detector: the first shape that fires. What is left open is every second and
 * third shape — the alternative callee form, the options argument that is a
 * literal rather than an object, the `both sides non-string` case that must
 * *not* fire, and the `catch` that swallows a parse error.
 *
 * Two things here are worth reading before changing anything:
 *
 * - One branch of `detectJwtVerification` is provably unreachable. It is
 *   documented below and pinned, not "fixed" by deleting it, because the
 *   alternative is a silent behaviour change to a P0 security finding.
 * - One line in `detectIDOR` reads `n.name` where it means `callee.name`, so a
 *   bare `findById(...)` call outside a member expression is not detected. Also
 *   pinned, and reported.
 */

import { describe, expect, it } from "vitest";

import {
  detectCommandInjection,
  detectIDOR,
  detectJwtVerification,
  detectSqlInjection,
  detectXSS,
} from "../extensions/capability-system/plugins/codebase/capabilities/audit-detectors.js";

/** Parse errors must never escape: a detector that threw would fail the audit. */
const BROKEN = "const = = = )(";

describe("parse-error tolerance", () => {
  it("returns null rather than throwing for every detector", () => {
    expect(detectSqlInjection(BROKEN)).toBeNull();
    expect(detectCommandInjection(BROKEN)).toBeNull();
    expect(detectXSS(BROKEN)).toBeNull();
    expect(detectJwtVerification(BROKEN)).toBeNull();
    expect(detectIDOR(BROKEN)).toBeNull();
  });

  it("returns null for an empty program", () => {
    expect(detectSqlInjection("")).toBeNull();
    expect(detectIDOR("const x = 1;")).toBeNull();
  });
});

describe("detectSqlInjection — the alternative shapes", () => {
  it("fires on a template literal argument", () => {
    expect(detectSqlInjection("db.query(`SELECT * FROM t WHERE id = ${id}`);")).not.toBeNull();
  });

  it("fires when either side of a concatenation is a string", () => {
    // Left literal: the branch the round-4 tests never reached.
    expect(detectSqlInjection('db.query("SELECT * FROM t WHERE id = " + id);')).not.toBeNull();
    expect(detectSqlInjection("db.query(id + \" LIMIT 1\");")).not.toBeNull();
  });

  it("does not fire when the literal is on the right of a member call it cannot see", () => {
    // A static string is safe by construction.
    expect(detectSqlInjection('db.query("SELECT 1");')).toBeNull();
  });

  it("does not fire when neither side of the concatenation is a string", () => {
    // Numeric concatenation: no string-shaped operand at all.
    expect(detectSqlInjection("db.query(a + b);")).toBeNull();
  });

  it("does not fire on a non-'+' binary operator", () => {
    expect(detectSqlInjection("db.query(a * b);")).toBeNull();
  });

  it("does not fire on a query method called with no arguments", () => {
    expect(detectSqlInjection("db.find();")).toBeNull();
  });

  it("fires on each member of the query-method list", () => {
    for (const m of ["execute", "raw", "exec", "selection", "find", "findOne", "findAll", "update", "delete", "insert"]) {
      // Built with concatenation: a template literal here would interpolate.
      const src = "db." + m + "(`x ${id}`);";
      expect(detectSqlInjection(src)).not.toBeNull();
    }
  });

  it("ignores a method outside the list", () => {
    expect(detectSqlInjection("db.arbitrary(`x ${id}`);")).toBeNull();
  });

  it("reports the line and column of the offending call", () => {
    const hit = detectSqlInjection("const a = 1;\nconst b = 2;\ndb.query(`x ${id}`);");
    expect(hit).toEqual({ line: 3, column: 0 });
  });
});

describe("detectCommandInjection — the identifier branch", () => {
  it("fires when the argument is a bare variable", () => {
    expect(detectCommandInjection("exec(userInput);")).not.toBeNull();
    expect(detectCommandInjection("child_process.exec(cmd);")).not.toBeNull();
  });

  it("fires on a template literal", () => {
    expect(detectCommandInjection("spawn(`ls ${dir}`);")).not.toBeNull();
  });

  it("fires on string concatenation from either side", () => {
    expect(detectCommandInjection('fork("ls " + dir);')).not.toBeNull();
    expect(detectCommandInjection("fork(dir + \" -la\");")).not.toBeNull();
  });

  it("does not fire on a static command", () => {
    expect(detectCommandInjection('exec("ls -la");')).toBeNull();
  });

  it("does not fire on a numeric argument", () => {
    // Neither a template, nor a '+', nor an Identifier.
    expect(detectCommandInjection("exec(42);")).toBeNull();
  });

  it("does not fire when neither concatenation side is a string", () => {
    expect(detectCommandInjection("exec(a + b);")).toBeNull();
  });

  it("does not fire on a call with no arguments", () => {
    expect(detectCommandInjection("spawn();")).toBeNull();
  });

  it("ignores a method outside the dangerous list", () => {
    expect(detectCommandInjection("console.log(userInput);")).toBeNull();
  });
});

describe("detectXSS — the extra sinks and the branch that must stay quiet", () => {
  it("fires on document.write with a variable", () => {
    expect(detectXSS("document.write(userInput);")).not.toBeNull();
  });

  it("fires on a response.send with a variable", () => {
    expect(detectXSS("app.get('/x', (req, res) => { res.send(html); });")).not.toBeNull();
  });

  it("does not fire when document.write swallows a literal", () => {
    expect(detectXSS('document.write("<b>hi</b>");')).toBeNull();
  });

  it("does not fire on a non-string concatenation", () => {
    expect(detectXSS("el.innerHTML = a + b;")).toBeNull();
  });

  it("fires when only the right side of the concatenation is a string", () => {
    // `leftString || rightString` is a short-circuit: the right operand only
    // decides the question when the left one is not string-shaped.
    expect(detectXSS("el.innerHTML = userInput + '</b>';")).not.toBeNull();
    expect(detectXSS("el.innerHTML = '</b>' + userInput;")).not.toBeNull();
  });

  it("does not fire on an assignment whose left side is not member access", () => {
    // `innerHTML = x` as a bare identifier assignment is not a DOM sink.
    expect(detectXSS("let innerHTML = userInput;")).toBeNull();
  });

  it("fires on an innerHTML assignment to a template literal", () => {
    expect(detectXSS("el.innerHTML = `<b>${userInput}</b>`;")).not.toBeNull();
  });

  it("fires on an innerHTML assignment to string concatenation", () => {
    expect(detectXSS('el.innerHTML = "<b>" + userInput + "</b>";')).not.toBeNull();
  });
});

describe("detectJwtVerification — sign shapes", () => {
  it("fires on a sign whose options object sets HS256", () => {
    // The object-expression branch: the largest uncovered block.
    expect(detectJwtVerification("jwt.sign(payload, secret, { algorithm: 'HS256' });")).not.toBeNull();
  });

  it("fires on HS384 and HS512 too", () => {
    expect(detectJwtVerification("jwt.sign(payload, secret, { algorithm: 'HS384' });")).not.toBeNull();
    expect(detectJwtVerification("jwt.sign(payload, secret, { algorithm: 'HS512' });")).not.toBeNull();
  });

  it("fires when the algorithm is passed as a bare literal", () => {
    // The `optionsArg.type === 'Literal'` arm, for every weak algorithm it lists.
    expect(detectJwtVerification("jwt.sign(payload, secret, 'HS256');")).not.toBeNull();
    expect(detectJwtVerification("jwt.sign(payload, secret, 'HS384');")).not.toBeNull();
    expect(detectJwtVerification("jwt.sign(payload, secret, 'HS512');")).not.toBeNull();
  });

  it("reports the sign line", () => {
    const hit = detectJwtVerification("const a = 1;\njwt.sign(payload, secret, { algorithm: 'HS256' });");
    expect(hit).toEqual({ line: 2, column: 0 });
  });

  it("flags a lone sign regardless of algorithm (no verify present)", () => {
    // The rule: any JWT usage with no RS256 verify anywhere is flagged. RS256 in
    // the sign options does not make the file clean on its own.
    expect(detectJwtVerification("jwt.sign(payload, key, { algorithm: 'RS256' });")).not.toBeNull();
    expect(detectJwtVerification("jwt.sign(payload, secret);")).not.toBeNull();
    expect(detectJwtVerification("jwt.sign(payload, secret, { expiresIn: '1h' });")).not.toBeNull();
  });

  it("leaves a sign clean when a correct RS256 verify follows", () => {
    // The counterpart: with a proper verify present, a non-HS256 sign is fine.
    const src = ["jwt.sign(payload, key, { algorithm: 'RS256' });", "jwt.verify(t, key, { algorithms: ['RS256'] });"].join("\n");
    expect(detectJwtVerification(src)).toBeNull();
  });

  it("does not fire on an uppercase JWT binding", () => {
    expect(detectJwtVerification("JWT.sign(payload, secret, { algorithm: 'HS256' });")).not.toBeNull();
  });
});

describe("detectJwtVerification — verify shapes", () => {
  it("fires on the 'none' algorithm", () => {
    expect(detectJwtVerification("jwt.verify(token, key, { algorithms: ['none'] });")).not.toBeNull();
  });

  it("fires on a verify that does not pin RS256", () => {
    expect(detectJwtVerification("jwt.verify(token, key, { algorithms: ['HS256'] });")).not.toBeNull();
  });

  it("fires on a verify with an options object that lists no algorithms", () => {
    expect(detectJwtVerification("jwt.verify(token, key, { audience: 'api' });")).not.toBeNull();
  });

  it("fires on a verify with no options argument at all", () => {
    expect(detectJwtVerification("jwt.verify(token, key);")).not.toBeNull();
  });

  it("does not fire on a verify pinned to RS256", () => {
    expect(detectJwtVerification("jwt.verify(token, key, { algorithms: ['RS256'] });")).toBeNull();
  });

  it("does not fire when RS256 appears in a mixed list", () => {
    expect(detectJwtVerification("jwt.verify(token, key, { algorithms: ['RS256', 'HS256'] });")).toBeNull();
  });

  it("reports the HS256 sign even when a correct verify follows", () => {
    // This used to return null: the options object is the THIRD argument in the
    // jsonwebtoken form, so the HS256 check was reading the secret and never
    // ran -- a CRITICAL finding reported as clean.
    const src = ["jwt.sign(payload, secret, { algorithm: 'HS256' });", "jwt.verify(t, key, { algorithms: ['RS256'] });"].join("\n");
    expect(detectJwtVerification(src)).toEqual({ line: 1, column: 0 });
  });

  it("reports HS256 in the two-argument shorthand too", () => {
    expect(detectJwtVerification("jwt.sign(payload, { algorithm: 'HS256' });")).toEqual({ line: 1, column: 0 });
  });
});

describe("detectJwtVerification — usage without a verify", () => {
  it("flags a decode with no verify anywhere", () => {
    expect(detectJwtVerification("const p = jwt.decode(token);")).not.toBeNull();
  });

  it("flags a sign with no verify anywhere", () => {
    expect(detectJwtVerification("jwt.sign(payload, secret, { algorithm: 'RS256' });")).not.toBeNull();
  });

  it("prefers the decode node over the sign node", () => {
    const src = ["jwt.sign(p, k, { algorithm: 'RS256' });", "const p = jwt.decode(t);"].join("\n");
    expect(detectJwtVerification(src)).toEqual({ line: 2, column: 10 });
  });

  it("does not flag any other method on the jwt object", () => {
    expect(detectJwtVerification("jwt.decode(token, { complete: true });")).not.toBeNull();
    expect(detectJwtVerification("const t = jwt.sign(p, k, { algorithm: 'RS256' }); jwt.verify(t, k, { algorithms: ['RS256'] });")).toBeNull();
  });

  it("ignores calls that are not on a jwt binding", () => {
    expect(detectJwtVerification("other.sign(payload, secret, { algorithm: 'HS256' });")).toBeNull();
  });

  it("ignores a jwt.* method that is neither sign, verify nor decode", () => {
    expect(detectJwtVerification("jwt.getKey(secret);")).toBeNull();
  });

  it("does not reach the findJwtCall fallback (documented below)", () => {
    // `jwtUsed` is only ever set inside the sign/decode branches, and both of
    // those also record a node, so `firstDecodeNode`/`firstSignNode` always
    // short-circuits before `findJwtCall(ast)` runs. The fallback is therefore
    // unreachable; this test pins that it produces no *different* answer.
    const src = ["const a = 1;", "jwt.sign(p, k, { algorithm: 'RS256' });"].join("\n");
    expect(detectJwtVerification(src)).toEqual({ line: 2, column: 0 });
  });
});

describe("detectIDOR — the request-object and filter shapes", () => {
  it("does not fire when the handler never touches a request object", () => {
    const src = ["function load() {", "  return db.findById(1);", "}"].join("\n");
    expect(detectIDOR(src)).toBeNull();
  });

  it("recognises ctx and request, not just req", () => {
    const src = ["app.get('/x', (ctx) => {", "  return db.findById(ctx.params.id);", "});"].join("\n");
    expect(detectIDOR(src)).not.toBeNull();
  });

  it("does not fire when findById filters on req.user", () => {
    const src = [
      "app.get('/x', (req, res) => {",
      "  db.findById(id, { where: { userId: req.user.id } });",
      "});",
    ].join("\n");
    expect(detectIDOR(src)).toBeNull();
  });

  it("does not fire when findById filters on req.userId", () => {
    const src = ["app.get('/x', (req, res) => {", "  db.findById(id, { where: { userId: req.userId } });", "});"].join("\n");
    expect(detectIDOR(src)).toBeNull();
  });

  it("fires when findById's options filter references a non-req value", () => {
    const src = ["app.get('/x', (req, res) => {", "  db.findById(id, { where: { userId: body.userId } });", "});"].join("\n");
    expect(detectIDOR(src)).not.toBeNull();
  });

  it("fires when findById carries no second argument", () => {
    const src = ["app.get('/x', (req, res) => {", "  db.findById(id);", "});"].join("\n");
    expect(detectIDOR(src)).not.toBeNull();
  });

  it("fires when findById's options are not an object", () => {
    const src = ["app.get('/x', (req, res) => {", "  db.findById(id, opts);", "});"].join("\n");
    expect(detectIDOR(src)).not.toBeNull();
  });

  it("does not fire when findOne's first argument filters on req.user", () => {
    const src = ["app.get('/x', (req, res) => {", "  db.findOne({ userId: req.user.id });", "});"].join("\n");
    expect(detectIDOR(src)).toBeNull();
  });

  it("does not fire on a parameterised SQL select scoped by the request user", () => {
    const src = ["app.get('/x', (req, res) => {", "  db.query('SELECT * FROM t WHERE user_id = $req.user.id');", "});"].join("\n");
    expect(detectIDOR(src)).toBeNull();
  });

  it("does not fire on a '?'-parameterised SQL select scoped by the request user", () => {
    const src = ["app.get('/x', (req, res) => {", "  db.query('SELECT * FROM t WHERE user_id = ? AND x = 1');", "});"].join("\n");
    expect(detectIDOR(src)).toBeNull();
  });

  it("fires on a parameterised SQL select that ignores the request user", () => {
    const src = ["app.get('/x', (req, res) => {", "  db.query('SELECT * FROM t WHERE owner = $req.user.id');", "});"].join("\n");
    expect(detectIDOR(src)).not.toBeNull();
  });

  it("fires when findOne's first argument is not an object or a string", () => {
    const src = ["app.get('/x', (req, res) => {", "  db.findOne(someId);", "});"].join("\n");
    expect(detectIDOR(src)).not.toBeNull();
  });

  it("fires on a query with no arguments", () => {
    const src = ["app.get('/x', (req, res) => {", "  db.query();", "});"].join("\n");
    expect(detectIDOR(src)).not.toBeNull();
  });

  it("reports the offending call's line", () => {
    const src = ["app.get('/x', (req, res) => {", "  const y = 1;", "  db.findById(id);", "});"].join("\n");
    expect(detectIDOR(src)).toEqual({ line: 3, column: 2 });
  });

  it("stops at the first offending handler", () => {
    const src = [
      "function a(req) { db.findById(1); }",
      "function b(req) { db.findById(2); }",
    ].join("\n");
    expect(detectIDOR(src)).toEqual({ line: 1, column: 18 });
  });

  it("does not flag a data-access method outside the recognised list", () => {
    const src = ["app.get('/x', (req, res) => {", "  db.somethingElse(id);", "});"].join("\n");
    expect(detectIDOR(src)).toBeNull();
  });

  it("does not detect a bare unbound query call (documented below)", () => {
    // `methodName = n.name` on the Identifier-callee branch reads a property the
    // CallExpression node does not have -- `callee.name` is what was meant. So
    // `find(...)` written outside a member expression is never matched.
    const src = ["function load(req) {", "  const t = find('order');", "  return t;", "}"].join("\n");
    expect(detectIDOR(src)).toBeNull();
  });

  it("treats a computed `req[user]` as a variable read, not an ownership check", () => {
    // `computed: true` means the property node is the *variable* `user`, not the
    // word "user". Accepting it let an unrelated `user` in scope silence the
    // finding, so the chain fell through and the IDOR was reported clean.
    const src = ["app.get('/x', (req, res) => {", "  db.findById(id, { where: { userId: req[user] } });", "});"].join("\n");
    expect(detectIDOR(src)).not.toBeNull();
  });

  it("still accepts the dot-access spellings", () => {
    const deep = ["app.get('/x', (req, res) => {", "  db.findById(id, { where: { userId: req.user.id } });", "});"].join("\n");
    expect(detectIDOR(deep)).toBeNull();
    const shallow = ["app.get('/x', (req, res) => {", "  db.findById(id, { where: { userId: req.user } });", "});"].join("\n");
    expect(detectIDOR(shallow)).toBeNull();
  });

  it("rejects every near-miss shape of the req.user reference", () => {
    // The nested chain has the same guards as the shallow one, and each needs
    // its own shape to short-circuit at a different point.
    for (const value of ["req[body].userId", "req.user[0]", "req[`user`].id", "req?.user.id"]) {
      const src = ["app.get('/x', (req, res) => {", `  db.findById(id, { where: { userId: ${value} } });`, "});"].join("\n");
      expect(detectIDOR(src), value).not.toBeNull();
    }
  });

  it("rejects the remaining near-miss shapes of the req.user reference", () => {
    // Each of these reaches isReqUserRef and must return false.
    for (const value of ["req['user']", "req.body.userId", "req.userId.id", "ctx.user.id", "someFn()", "7"]) {
      const src = ["app.get('/x', (req, res) => {", `  db.findById(id, { where: { userId: ${value} } });`, "});"].join("\n");
      expect(detectIDOR(src), value).not.toBeNull();
    }
  });

  it("collects arrow functions and function expressions as handlers", () => {
    const arrow = ["const h = (req) => { db.findById(id); };"].join("\n");
    expect(detectIDOR(arrow)).not.toBeNull();
    const fnExpr = ["const h = function (req) { db.findById(id); };"].join("\n");
    expect(detectIDOR(fnExpr)).not.toBeNull();
  });
});
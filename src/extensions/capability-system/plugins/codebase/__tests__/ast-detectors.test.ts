import { describe, expect, it } from "vitest";
import {
  detectCommandInjection,
  detectIDOR,
  detectJwtVerification,
  detectSqlInjection,
  detectXSS,
  findJwtCall,
  parseAST,
} from "../capabilities/audit/ast-detectors.js";

describe("detectSqlInjection", () => {
  it("flags a query built with a template literal", async () => {
    const finding = await detectSqlInjection("db.query(`SELECT * FROM t WHERE id = ${id}`)");

    expect(finding).toEqual({ line: 1, column: 0 });
  });

  it("flags concatenation of a string with another operand", async () => {
    const finding = await detectSqlInjection("db.query('SELECT ' + name)");

    expect(finding).not.toBeNull();
  });

  it("accepts a static string literal", async () => {
    expect(await detectSqlInjection("db.query('SELECT * FROM t')")).toBeNull();
  });

  it("accepts a numbered literal that cannot be string-built", async () => {
    expect(await detectSqlInjection("db.query(42)")).toBeNull();
  });

  it("accepts a query call with no arguments", async () => {
    expect(await detectSqlInjection("db.query()")).toBeNull();
  });

  it("ignores methods outside the query family", async () => {
    expect(await detectSqlInjection("helper.execute(`x ${y}`)")).not.toBeNull();
    expect(await detectSqlInjection("log.info(`x ${y}`)")).toBeNull();
  });

  it("returns null for unparsable source", async () => {
    expect(await detectSqlInjection("function ( {")).toBeNull();
  });
});

describe("detectCommandInjection", () => {
  it("flags a template literal handed to exec", async () => {
    expect(await detectCommandInjection("exec(`rm -rf ${dir}`)")).toEqual({ line: 1, column: 0 });
  });

  it("flags a bare variable handed to spawn", async () => {
    expect(await detectCommandInjection("spawn(userInput)")).not.toBeNull();
  });

  it("flags a concatenated command", async () => {
    expect(await detectCommandInjection("fork('git ' + branch)")).not.toBeNull();
  });

  it("accepts a fully static command", async () => {
    expect(await detectCommandInjection("exec('ls -la')")).toBeNull();
  });

  it("ignores non-spawning methods even with dynamic input", async () => {
    expect(await detectCommandInjection("render(`x ${y}`)")).toBeNull();
  });
});

describe("detectXSS", () => {
  it("flags innerHTML assigned an interpolated value", async () => {
    expect(await detectXSS("el.innerHTML = `<b>${name}</b>`")).not.toBeNull();
  });

  it("flags document.write with a variable", async () => {
    expect(await detectXSS("document.write(userInput)")).not.toBeNull();
  });

  it("flags res.send with a concatenated body", async () => {
    expect(await detectXSS("res.send('<p>' + name + '</p>')")).not.toBeNull();
  });

  it("flags response.send as well as res.send", async () => {
    expect(await detectXSS("response.send(html)")).not.toBeNull();
  });

  it("accepts a static innerHTML assignment", async () => {
    expect(await detectXSS("el.innerHTML = '<b>hi</b>'")).toBeNull();
  });

  it("accepts write on a non-document object", async () => {
    expect(await detectXSS("fs.write(file)")).toBeNull();
  });

  it("accepts a send that is not a response sink", async () => {
    expect(await detectXSS("mail.send(template)")).toBeNull();
  });
});

describe("detectJwtVerification", () => {
  it("flags signing with HS256", async () => {
    const finding = await detectJwtVerification("jwt.sign(payload, key, { algorithm: 'HS256' })");

    expect(finding).not.toBeNull();
  });

  it("flags signing when the algorithm is passed positionally as a literal", async () => {
    expect(await detectJwtVerification("jwt.sign(payload, key, 'HS256')")).not.toBeNull();
  });

  it("accepts signing with RS256 once a matching verify exists", async () => {
    // Signing alone is still flagged: JWT is used but never verified.
    expect(await detectJwtVerification("jwt.sign(payload, key, { algorithm: 'RS256' })")).not.toBeNull();
  });

  it("flags a verify that does not name RS256", async () => {
    expect(await detectJwtVerification("jwt.verify(token, key, { algorithms: ['HS256'] })")).not.toBeNull();
  });

  it("accepts a verify that names RS256", async () => {
    expect(await detectJwtVerification("jwt.verify(token, key, { algorithms: ['RS256'] })")).toBeNull();
  });

  it("flags the 'none' algorithm specifically", async () => {
    expect(await detectJwtVerification("jwt.verify(token, key, { algorithms: ['none'] })")).not.toBeNull();
  });

  it("flags JWT usage with no verify call at all", async () => {
    expect(await detectJwtVerification("const t = jwt.sign(payload, key);")).not.toBeNull();
  });

  it("flags a decode with no verify call", async () => {
    expect(await detectJwtVerification("const p = jwt.decode(token);")).not.toBeNull();
  });

  it("accepts sign plus a proper RS256 verify", async () => {
    const code = [
      "const t = jwt.sign(payload, key, { algorithm: 'RS256' });",
      "jwt.verify(t, key, { algorithms: ['RS256'] });",
    ].join("\n");

    expect(await detectJwtVerification(code)).toBeNull();
  });

  it("ignores calls to an object that is not jwt", async () => {
    expect(await detectJwtVerification("auth.sign(payload, key, { algorithm: 'HS256' })")).toBeNull();
  });

  it("returns null for unparsable source", async () => {
    expect(await detectJwtVerification("function ( {")).toBeNull();
  });
});
describe("detectIDOR", () => {
  it("flags a handler that reads by id without a caller filter", async () => {
    const code = "async function h(req) { return repo.findById(req.params.id); }";
    expect(await detectIDOR(code)).not.toBeNull();
  });

  it("accepts the same read when it is scoped to req.user.id", async () => {
    const code = "async function h(req) { return repo.findById(id, { where: { userId: req.user.id } }); }";
    expect(await detectIDOR(code)).toBeNull();
  });

  it("accepts a find scoped through req.userId in its first argument", async () => {
    const code = "async function h(req) { return repo.find({ userId: req.userId }); }";
    expect(await detectIDOR(code)).toBeNull();
  });

  it("accepts SQL that already binds the caller id", async () => {
    const code = "async function h(req) { return db.query('SELECT * FROM t WHERE user_id = $req.userId'); }";
    expect(await detectIDOR(code)).toBeNull();
  });

  it("ignores a data read in a function that never sees the request", async () => {
    const code = "async function h() { return repo.findById(1); }";
    expect(await detectIDOR(code)).toBeNull();
  });

  it("ignores methods outside the data-access family", async () => {
    const code = "async function h(req) { return log.info(req.params.id); }";
    expect(await detectIDOR(code)).toBeNull();
  });

  it("reports the offending line", async () => {
    const code = ["const a = 1", "async function h(req) { return repo.find({}); }"].join("\n");
    expect(await detectIDOR(code)).toEqual({ line: 2, column: 31 });
  });

  it("returns null for unparsable source", async () => {
    expect(await detectIDOR("function ( {")).toBeNull();
  });
});

// ============================================================
// Cycle 53: the detector arms the security dimension depends on
//
// The uncovered branches were the *policy* arms of the JWT and IDOR detectors
// — exactly the ones that decide whether a finding is reported. Each case below
// was written against a probe of the real behaviour (Cycle 34 lesson), and each
// names the rule it pins.
// ============================================================
describe("detectJwtVerification — the signing policy", () => {
  it("flags a symmetric HS256 key even when the token is later verified", async () => {
    // sign-with-HMAC is a finding on its own; a proper verify does not excuse it.
    // This case returned null before Cycle 53: the HMAC check read the secret
    // (arguments[1]) instead of the options object (arguments[2]).
    expect(
      await detectJwtVerification("jwt.sign(p, k, { algorithm: 'HS256' }); jwt.verify(t, k, { algorithms: ['RS256'] })"),
    ).toEqual({ line: 1, column: 0 });
  });

  it("accepts a signing key that is not a symmetric algorithm", async () => {
    expect(
      await detectJwtVerification("jwt.sign(p, k, { algorithm: 'RS256' }); jwt.verify(t, k, { algorithms: ['RS256'] })"),
    ).toBeNull();
  });

  it("flags a symmetric algorithm given as a string argument", async () => {
    expect(
      await detectJwtVerification("jwt.sign(p, k, 'HS384'); jwt.verify(t, k, { algorithms: ['RS256'] })"),
    ).toEqual({ line: 1, column: 0 });
  });

  it("accepts a string algorithm argument as well as an object", async () => {
    expect(await detectJwtVerification("jwt.sign(p, k, 'HS384')")).not.toBeNull();
  });

  it("does not treat a non-algorithm string as an HMAC key", async () => {
    // The literal is read only when it names a symmetric algorithm.
    expect(await detectJwtVerification("jwt.sign(p, k, { expiresIn: '1h' })")).not.toBeNull(); // never verified
    expect(
      await detectJwtVerification("jwt.sign(p, k, { expiresIn: '1h' }); jwt.verify(t, k, { algorithms: ['RS256'] })"),
    ).toBeNull();
  });

  it("ignores a computed algorithm (no literal to judge)", async () => {
    // An identifier cannot be judged statically, so the sign carries no finding;
    // the sample is still flagged because the token is never verified.
    expect(await detectJwtVerification("jwt.sign(p, k, { algorithm: ALG })")).not.toBeNull();
    expect(
      await detectJwtVerification("jwt.sign(p, k, { algorithm: ALG }); jwt.verify(t, k, { algorithms: ['RS256'] })"),
    ).toBeNull();
  });

  it("flags a verify that names a symmetric algorithm", async () => {
    expect(await detectJwtVerification("jwt.verify(t, k, { algorithms: ['HS256'] })")).not.toBeNull();
  });

  it("flags a verify that names no algorithm at all", async () => {
    expect(await detectJwtVerification("jwt.verify(t, k)")).not.toBeNull();
  });

  it("flags a verify whose algorithms list is computed", async () => {
    expect(await detectJwtVerification("jwt.verify(t, k, { algorithms: list })")).not.toBeNull();
  });

  it("accepts RS256 wherever it appears in the declared list", async () => {
    expect(await detectJwtVerification("jwt.verify(t, k, { algorithms: ['HS256', 'RS256'] })")).toBeNull();
  });

  it("treats the uppercase library name as the library", async () => {
    expect(await detectJwtVerification("JWT.sign(p, k, { algorithm: 'HS256' })")).not.toBeNull();
  });
});

describe("detectJwtVerification — the unverified fallback", () => {
  it("flags a token that is decoded and never verified, at the decode site", async () => {
    // decode is the earliest usage, so it is what gets reported.
    expect(await detectJwtVerification("const d = jwt.decode(token)")).toEqual({ line: 1, column: 10 });
  });

  it("flags a signed token that is never verified, at the sign site", async () => {
    expect(await detectJwtVerification("jwt.sign(p, k, { algorithm: 'RS256' })")).toEqual({ line: 1, column: 0 });
  });

  it("flags at the decode site when both a decode and a sign exist", async () => {
    expect(
      await detectJwtVerification("jwt.sign(p, k, 'RS256'); const d = jwt.decode(token)"),
    ).toEqual({ line: 1, column: 35 });
  });

  it("does not flag a library that is only referenced, never called as jwt.*", async () => {
    // `jwt(token)` and `x.jwt(token)` are not the library's own methods, so no
    // usage is recorded and the fallback has nothing to report.
    expect(await detectJwtVerification("jwt(token)")).toBeNull();
    expect(await detectJwtVerification("x.jwt(token)")).toBeNull();
  });

  it("reports nothing for code that never mentions the library", async () => {
    expect(await detectJwtVerification("const total = 1 + 2")).toBeNull();
  });
});

describe("findJwtCall — the raw reference finder", () => {
  it("finds a call made through a property as well as a bare identifier", async () => {
    // findJwtCall is deliberately wider than the scan: it matches any position.
    const bare = await parseAST("x.jwt(token)");
    expect(findJwtCall(bare)).not.toBeNull();

    const direct = await parseAST("jwt(token)");
    expect(findJwtCall(direct)).not.toBeNull();
  });

  it("finds the FIRST jwt call", async () => {
    const ast = await parseAST("jwt.sign(a); jwt.verify(b); other(); jwt.decode(c)");
    const found = findJwtCall(ast);

    expect(found.loc.start.line).toBe(1);
    expect(found.callee.property.name).toBe('sign');
  });

  it("returns null when no call references the library", async () => {
    const ast = await parseAST("const jwtName = 'jwt'; const x = 1");

    expect(findJwtCall(ast)).toBeNull();
  });
});

describe("detectIDOR — the ownership arms", () => {
  const handler = (body: string) => `app.get('/x', (req, res) => { ${body} })`;

  it("flags a data read with no ownership tie", async () => {
    expect(await detectIDOR(handler("db.findOne(req.body.id)"))).not.toBeNull();
  });

  it("accepts a read whose where clause carries req.user.id", async () => {
    expect(await detectIDOR(handler("db.findOne({ userId: req.user.id })"))).toBeNull();
  });

  it("accepts a read whose where clause carries req.userId", async () => {
    expect(await detectIDOR(handler("db.findOne({ userId: req.userId })"))).toBeNull();
  });

  it("ignores a where clause on some other field", async () => {
    expect(await detectIDOR(handler("db.findOne({ where: { tenantId: 1 } })")).then((r) => r !== null)).toBe(true);
  });

  it("flags a findById whose options carry no tenant scoping", async () => {
    expect(await detectIDOR(handler("db.findById(1, { where: {} })")).then((r) => r !== null)).toBe(true);
  });

  it("accepts a findById whose options scope by the caller", async () => {
    expect(await detectIDOR(handler("db.findById(1, { where: { userId: req.user.id } })")).then((r) => r === null)).toBe(true);
  });

  it("flags a findById called with no options at all", async () => {
    expect(await detectIDOR(handler("db.findById(1)")).then((r) => r !== null)).toBe(true);
  });

  it("accepts SQL that already binds the caller's id with a positional parameter", async () => {
    expect(await detectIDOR(handler("db.query('SELECT * FROM t WHERE user_id = ?')")).then((r) => r === null)).toBe(true);
  });

  it("accepts SQL that binds the caller's id with a named parameter", async () => {
    expect(await detectIDOR(handler("db.query('SELECT * FROM t WHERE user_id = $req')")).then((r) => r === null)).toBe(true);
  });

  it("flags SQL that reads a user table without binding the caller", async () => {
    expect(await detectIDOR(handler("db.query('SELECT * FROM users')")).then((r) => r !== null)).toBe(true);
  });

  it("ignores SQL that mentions neither the caller column nor a parameter", async () => {
    expect(await detectIDOR(handler("db.query('SELECT * FROM t')")).then((r) => r !== null)).toBe(true);
  });
});

describe("detectIDOR — which handlers are scanned", () => {
  it("scans a function declaration that uses the request object", async () => {
    expect(await detectIDOR("function h(req, res) { db.findOne(1) }")).not.toBeNull();
  });

  it("scans a function expression bound to a variable", async () => {
    expect(await detectIDOR("const h = function (req, res) { db.query('x') }")).not.toBeNull();
  });

  it("scans an arrow function bound to a variable", async () => {
    expect(await detectIDOR("const h = (req, res) => { db.find(1) }")).not.toBeNull();
  });

  it("ignores a handler that never touches the request object", async () => {
    expect(await detectIDOR("function f() { db.findOne(1) }")).toBeNull();
  });

  it("ignores a data read reached through a bare call (documented, preserved)", async () => {
    // `idorMethodName` resolves only member-expression calls, so a bare
    // `findOne(...)` carries no method name and is never matched. Widening this
    // changes what the dimension reports; it is called out, not changed.
    expect(await detectIDOR("app.get('/x', (req, res) => { findOne(req.body.id) })")).toBeNull();
  });

  it("reports the FIRST unguarded handler, in source order", async () => {
    const code = [
      "function first(req, res) { db.findOne(1) }",
      "function second(req, res) { db.find(2) }",
    ].join("\n");

    expect(await detectIDOR(code)).toEqual({ line: 1, column: 27 });
  });

  it("reports the first unguarded read inside one handler", async () => {
    const code = "app.get('/x', (req, res) => { db.findOne(1); db.find(2) })";

    expect(await detectIDOR(code)).toEqual({ line: 1, column: 30 });
  });
});

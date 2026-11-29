/**
 * Codebase Audit Detector Tests
 *
 * The five `detect*` functions in `audit.ts` are the only pure, exported parts
 * of a 1654-line capability, and they had no tests at all. They are the trust
 * boundary of `codebase.audit`: they decide whether the scanner tells a user
 * "you have a SQL injection here", which is a claim strong enough to change
 * what someone ships.
 *
 * Each is AST-walking and each swallows parse errors, so every test covers a
 * real positive, a real negative, and a syntax error that must yield null rather
 * than throw.
 */

import { describe, expect, it } from "vitest";

import {
  detectSqlInjection,
  detectCommandInjection,
  detectXSS,
  detectJwtVerification,
  detectIDOR,
} from "../extensions/capability-system/plugins/codebase/capabilities/audit.js";

/** A code sample with the line the finding is expected on at the top level. */
const sqlPositive = `const id = req.params.id
db.query(\`SELECT * FROM users WHERE id = \${id}\`)`;

const sqlNegative = `const id = req.params.id
db.query("SELECT * FROM users WHERE id = ?", [id])`;

const sqlConcatenated = `const id = req.query.id
db.query("SELECT * FROM users WHERE id = " + id)`;

const execPositive = `const cmd = req.body.cmd
exec(\`ls \${cmd}\`)`;

const execNegative = `exec("ls -la")`;

const execConcatenated = `const dir = req.query.dir
exec("ls " + dir)`;

const execVariable = `const userInput = req.body.cmd
exec(userInput)`;

const xssInnerHtml = `const input = req.query.q
el.innerHTML = \`<div>\${input}</div>\``;

const xssDocumentWrite = `const input = req.query.q
document.write(input)`;

const xssResSend = `const input = req.query.q
res.send(\`<span>\${input}</span>\`)`;

const xssConcatenation = `const input = req.query.q
res.send("<span>" + input + "</span>")`;

const xssNegative = `const input = req.query.q
res.send("<span>static</span>")`;

describe("detectSqlInjection", () => {
  it("finds a template literal passed to a query method", () => {
    const hit = detectSqlInjection(sqlPositive);
    expect(hit).not.toBeNull();
    expect(hit?.line).toBe(2);
  });

  it("does not flag a parameterised query", () => {
    expect(detectSqlInjection(sqlNegative)).toBeNull();
  });

  it("finds string concatenation into a query", () => {
    expect(detectSqlInjection(sqlConcatenated)?.line).toBe(2);
  });

  it("flags any of the query methods the scanner knows", () => {
    expect(detectSqlInjection("db.raw(`a ${x}`)")).not.toBeNull();
    expect(detectSqlInjection("db.exec(`a ${x}`)")).not.toBeNull();
    expect(detectSqlInjection("coll.find(`a ${x}`)")).not.toBeNull();
    expect(detectSqlInjection("coll.findOne(`a ${x}`)")).not.toBeNull();
    expect(detectSqlInjection("coll.insert(`a ${x}`)")).not.toBeNull();
  });

  it("does not flag a non-query method", () => {
    expect(detectSqlInjection("log(`a ${x}`)")).toBeNull();
    expect(detectSqlInjection("db.close(`a ${x}`)")).toBeNull();
  });

  it("returns null rather than throwing on malformed input", () => {
    expect(detectSqlInjection("const x = {{{")).toBeNull();
    expect(detectSqlInjection("")).toBeNull();
    expect(detectSqlInjection("   ")).toBeNull();
    expect(detectSqlInjection("!!!not js at all")).toBeNull();
  });

  it("returns null for a query call with no arguments", () => {
    expect(detectSqlInjection("db.query()")).toBeNull();
  });
});

describe("detectCommandInjection", () => {
  it("finds a template literal passed to exec", () => {
    expect(detectCommandInjection(execPositive)?.line).toBe(2);
  });

  it("finds concatenation into exec", () => {
    expect(detectCommandInjection(execConcatenated)?.line).toBe(2);
  });

  it("finds a bare variable passed to exec", () => {
    expect(detectCommandInjection(execVariable)?.line).toBe(2);
  });

  it("does not flag a literal command", () => {
    expect(detectCommandInjection(execNegative)).toBeNull();
  });

  it("flags spawn and fork too", () => {
    expect(detectCommandInjection("spawn(`ls ${dir}`)")).not.toBeNull();
    expect(detectCommandInjection("fork(`ls ${dir}`)")).not.toBeNull();
  });

  it("does not flag a method that is not a spawner", () => {
    expect(detectCommandInjection("log(`ls ${dir}`)")).toBeNull();
  });

  it("returns null rather than throwing on malformed input", () => {
    expect(detectCommandInjection("const x = (((")).toBeNull();
    expect(detectCommandInjection("")).toBeNull();
  });

  it("returns null when the dangerous method has no argument", () => {
    expect(detectCommandInjection("exec()")).toBeNull();
  });
});

describe("detectXSS", () => {
  it("finds a dynamic innerHTML assignment", () => {
    expect(detectXSS(xssInnerHtml)?.line).toBe(2);
  });

  it("finds document.write with dynamic input", () => {
    expect(detectXSS(xssDocumentWrite)?.line).toBe(2);
  });

  it("finds res.send with a dynamic HTML string", () => {
    expect(detectXSS(xssResSend)?.line).toBe(2);
  });

  it("finds concatenation into a res.send", () => {
    expect(detectXSS(xssConcatenation)?.line).toBe(2);
  });

  it("does not flag a literal HTML response", () => {
    expect(detectXSS(xssNegative)).toBeNull();
  });

  it("does not flag a variable assigned to a safe property", () => {
    expect(detectXSS("const a = 1\nel.textContent = a")).toBeNull();
  });

  it("flags response.send as well as res.send", () => {
    expect(detectXSS("response.send(input)")).not.toBeNull();
  });

  it("does not flag an unrelated write call", () => {
    expect(detectXSS("logger.write(`x ${y}`)")).toBeNull();
  });

  it("returns null rather than throwing on malformed input", () => {
    expect(detectXSS("const x = ]]]")).toBeNull();
    expect(detectXSS("")).toBeNull();
  });
});

describe("detectJwtVerification", () => {
  it("flags an HS256 sign, because the verify side can be fooled", () => {
    const code = 'jwt.sign(payload, secret, { algorithm: "HS256" })';
    expect(detectJwtVerification(code)?.line).toBe(1);
  });

  it("flags HS384 and HS512 as well", () => {
    expect(detectJwtVerification('jwt.sign(p, s, { algorithm: "HS384" })')).not.toBeNull();
    expect(detectJwtVerification('jwt.sign(p, s, { algorithm: "HS512" })')).not.toBeNull();
  });

  it("does not clear an RS256 sign on its own", () => {
    // Only a verify that pins RS256 clears the file. A sign alone is still an
    // unverified token, so the detector reports the sign rather than approving it.
    expect(detectJwtVerification('jwt.sign(p, s, { algorithm: "RS256" })')?.line).toBe(1);
  });

  it("flags a verify that does not pin RS256", () => {
    const code = 'jwt.verify(token, secret, { algorithms: ["HS256"] })';
    expect(detectJwtVerification(code)?.line).toBe(1);
  });

  it("flags a verify with no algorithms at all", () => {
    const code = 'jwt.verify(token, secret)';
    expect(detectJwtVerification(code)?.line).toBe(1);
  });

  it("treats the none algorithm as a critical finding", () => {
    const code = 'jwt.verify(token, secret, { algorithms: ["none"] })';
    expect(detectJwtVerification(code)?.line).toBe(1);
  });

  it("clears a file that both signs and verifies with RS256", () => {
    const code = [
      'jwt.sign(payload, privateKey, { algorithm: "RS256" })',
      'jwt.verify(token, publicKey, { algorithms: ["RS256"] })',
    ].join("\n");
    expect(detectJwtVerification(code)).toBeNull();
  });

  it("reports the decode when a file signs and decodes but never verifies", () => {
    const code = [
      'jwt.sign(payload, secret, { algorithm: "RS256" })',
      'jwt.decode(token)',
    ].join("\n");
    // The detector prefers the decode over the sign: a token that is only
    // decoded was never verified at all, which is the stronger claim.
    expect(detectJwtVerification(code)?.line).toBe(2);
  });

  it("flags a bare decode with no proper verify", () => {
    const code = 'const claims = jwt.decode(token)';
    expect(detectJwtVerification(code)?.line).toBe(1);
  });

  it("ignores non-jwt calls", () => {
    expect(detectJwtVerification('crypto.sign("hello", key)')).toBeNull();
    expect(detectJwtVerification('logger.write("jwt")')).toBeNull();
  });

  it("returns null rather than throwing on malformed input", () => {
    expect(detectJwtVerification('jwt.sign((')).toBeNull();
    expect(detectJwtVerification("")).toBeNull();
  });
});

describe("detectIDOR", () => {
  it("flags a handler that queries by id without an ownership filter", () => {
    const code = [
      "app.get('/doc', (req, res) => {",
      "  const doc = db.findOne({ id: req.params.id })",
      "  res.json(doc)",
      "})",
    ].join("\n");
    expect(detectIDOR(code)?.line).toBe(2);
  });

  it("clears a handler whose query is scoped to req.user", () => {
    const code = [
      "app.get('/doc', (req, res) => {",
      "  const doc = db.findOne({ userId: req.user.id })",
      "  res.json(doc)",
      "})",
    ].join("\n");
    expect(detectIDOR(code)).toBeNull();
  });

  it("clears a query whose options where-clause is scoped to req.userId", () => {
    const code = [
      "app.get('/doc', (req, res) => {",
      "  const doc = db.findById(id, { where: { userId: req.userId } })",
      "  res.json(doc)",
      "})",
    ].join("\n");
    expect(detectIDOR(code)).toBeNull();
  });

  it("accepts a parameterised SQL that binds the user", () => {
    const code = [
      "app.get('/doc', (req, res) => {",
      "  db.query('SELECT * FROM docs WHERE user_id = $req.userId')",
      "})",
    ].join("\n");
    expect(detectIDOR(code)).toBeNull();
  });

  it("ignores a handler that never touches the request", () => {
    const code = [
      "function health() {",
      "  return db.findOne({ id: 1 })",
      "}",
    ].join("\n");
    expect(detectIDOR(code)).toBeNull();
  });

  it("flags findByPrimary without ownership too", () => {
    const code = [
      "app.get('/doc', (req, res) => {",
      "  return model.findByPrimary(id)",
      "})",
    ].join("\n");
    expect(detectIDOR(code)?.line).toBe(2);
  });

  it("returns null rather than throwing on malformed input", () => {
    expect(detectIDOR('app.get((')).toBeNull();
    expect(detectIDOR("")).toBeNull();
  });
});

describe("detector robustness", () => {
  const detectors = [
    ["detectSqlInjection", detectSqlInjection],
    ["detectCommandInjection", detectCommandInjection],
    ["detectXSS", detectXSS],
    ["detectJwtVerification", detectJwtVerification],
    ["detectIDOR", detectIDOR],
  ] as const;

  for (const [name, detect] of detectors) {
    it(`${name} never throws and always returns a position or null`, () => {
      const junk = ["", " ", "\n\n", "const", "function", "class", "<<<>>>", "😀"];
      for (const sample of junk) {
        const result = detect(sample);
        if (result !== null) {
          expect(typeof result.line).toBe("number");
          expect(typeof result.column).toBe("number");
          expect(result.line).toBeGreaterThan(0);
          expect(result.column).toBeGreaterThanOrEqual(0);
        }
      }
    });
  }
});
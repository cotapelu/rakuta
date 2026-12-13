import { describe, expect, it } from "vitest";
import {
  detectCommandInjection,
  detectIDOR,
  detectJwtVerification,
  detectSqlInjection,
  detectXSS,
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

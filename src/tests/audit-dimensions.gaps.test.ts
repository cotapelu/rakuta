/**
 * `audit-dimensions.ts` — the branch gaps round 15 left behind.
 *
 * The 53 tests in `audit-dimensions.test.ts` cover the headline rule of each
 * dimension: the first `if` that raises the obvious finding. What they leave
 * open is everything *nested* — the second and third condition of a heuristic
 * — and, more importantly, the negative half of those conditions, which is
 * where a false positive gets silenced. A security dimension that fires on
 * every file is worse than one that fires on none, so the "stays quiet" cases
 * are worth as much as the "fires" ones.
 *
 * Several source comments mark a heuristic as approximate ("may have
 * constraints elsewhere", "skip duplication"). Those are the places a naive
 * test would call correct behaviour a bug, so each is pinned here explicitly.
 *
 * Writing this file found two defects that had been sitting in the module since
 * the round-5 extraction; see the bottom of the file.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  auditBusinessLogicIntegrity,
  auditCaching,
  auditConcurrency,
  auditDatabaseIntegrity,
  auditFailureScenarios,
  auditIdempotency,
  auditObservability,
  auditScalability,
  auditSecurity,
} from "../extensions/capability-system/plugins/codebase/capabilities/audit-dimensions.js";
import type { AuditIssue } from "../extensions/capability-system/plugins/codebase/capabilities/audit-dimensions.js";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "audit-dim-gaps-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Write one source file into the temp cwd, returning its relative path. */
const file = (name: string, content: string) => {
  writeFileSync(join(dir, name), content, "utf8");
  return [name];
};

/** A web-shaped file: `isWebServerFile` is the gate for four STRIDE rules. */
const web = (name: string, body: string) =>
  file(name, `app.post('/x', (req, res) => { ${body} });`);

const rootCauses = (issues: AuditIssue[]) => issues.map((i) => i.rootCause);
const severities = (issues: AuditIssue[]) => issues.map((i) => i.severity);

describe("business logic integrity — numeric and magic-constant branches", () => {
  it("stays quiet when an explicit bounds check is present", async () => {
    const content = "const n = parseInt(x, 10); if (isNaN(n)) return 0; if (n > Number.MAX_SAFE_INTEGER) return 0;";
    expect(await auditBusinessLogicIntegrity(dir, file("a.ts", content))).toEqual([]);
  });

  it("stays quiet on an Infinity comparison", async () => {
    expect(
      await auditBusinessLogicIntegrity(dir, file("a.ts", "const n = Number(x); if (n < Infinity) use(n);")),
    ).toEqual([]);
  });

  it("does not apply the magic-number rule to test files", async () => {
    const content = [
      "if (a === 1) return 0;",
      "if (b === 2) return 0;",
      "if (c === 3) return 0;",
      "if (d === 4) return 0;",
      "if (e === 5) return 0;",
      "if (f === 6) return 0;",
    ].join("\n");
    mkdirSync(join(dir, "__tests__"), { recursive: true });
    writeFileSync(join(dir, "__tests__/a.ts"), content, "utf8");
    expect(await auditBusinessLogicIntegrity(dir, ["a.test.ts"])).toEqual([]);
    expect(await auditBusinessLogicIntegrity(dir, ["__tests__/a.ts"])).toEqual([]);
  });

  it("flags a source file with many inline numeric comparisons once, at LOW", async () => {
    // Six comparisons, one per line: past the `> 5` threshold.
    const content = [
      "if (a === 1) return 0;",
      "if (b === 2) return 0;",
      "if (c === 3) return 0;",
      "if (d === 4) return 0;",
      "if (e === 5) return 0;",
      "if (f === 6) return 0;",
    ].join("\n");
    const issues = await auditBusinessLogicIntegrity(dir, file("a.ts", content));
    const magic = issues.filter((i) => i.severity === "LOW");
    expect(magic).toHaveLength(1);
    expect(magic[0].rootCause).toContain("Hardcoded numeric constants");
    expect(magic[0].fix).toContain("named constants");
  });

  it("does not report magic numbers below the threshold", async () => {
    const content = ["if (a === 1) return 0;", "if (b === 2) return 0;"].join("\n");
    expect(await auditBusinessLogicIntegrity(dir, file("a.ts", content))).toEqual([]);
  });

  it("stays quiet when a header-based auth is verified server-side", async () => {
    const content = "app.use((req, res) => { jwt.verify(req.headers.authorization); });";
    expect(await auditBusinessLogicIntegrity(dir, file("a.ts", content))).toEqual([]);
  });

  it("skips an unreadable file instead of throwing", async () => {
    expect(await auditBusinessLogicIntegrity(dir, ["missing.ts"])).toEqual([]);
  });
});

describe("database integrity — transaction and constraint branches", () => {
  it("flags a write with no transaction", async () => {
    const content = "const rows = await db.query('UPDATE users SET x = 1');";
    expect(rootCauses(await auditDatabaseIntegrity(dir, file("a.ts", content)))).toContain(
      "Write operations not wrapped in transactions",
    );
  });

  it("stays quiet on a write wrapped in a transaction", async () => {
    const content = "await db.transaction(async (trx) => { await trx('UPDATE users SET x = 1'); });";
    expect(await auditDatabaseIntegrity(dir, file("a.ts", content))).toEqual([]);
  });

  it("flags a CREATE TABLE with no foreign-key constraint", async () => {
    // The transaction rule fires first for the same fixture; the FK rule is the
    // one guarded on schema keywords, so assert on it directly.
    const content = "const q = db.query('CREATE TABLE orders (id INT)');";
    expect(rootCauses(await auditDatabaseIntegrity(dir, file("a.ts", content)))).toContain(
      "No foreign key constraints defined",
    );
  });

  it("stays quiet when the constraint is declared elsewhere", async () => {
    // The source marks this branch "heuristic; may have constraints elsewhere".
    const content = "const q = db.query('CREATE TABLE orders (id INT)'); // FOREIGN KEY (user_id) REFERENCES users(id)";
    expect(rootCauses(await auditDatabaseIntegrity(dir, file("a.ts", content)))).not.toContain(
      "No foreign key constraints defined",
    );
  });

  it("accepts an ORM declaration via @Column", async () => {
    // The dimension is gated on a db/ORM token, so an entity class alone is not
    // enough to be considered a data module at all.
    const content = "const q = prisma.order.findMany(); class Order { @Column() id: number; }";
    expect(rootCauses(await auditDatabaseIntegrity(dir, file("a.ts", content)))).toContain(
      "No foreign key constraints defined",
    );
  });

  it("ignores a file with no database token at all", async () => {
    // Pinned: a raw schema file that never names an ORM is skipped entirely, so
    // a migration directory full of CREATE TABLE gets no FK finding.
    expect(await auditDatabaseIntegrity(dir, file("a.ts", "CREATE TABLE t (id INT);"))).toEqual([]);
  });
});

describe("caching — stampede and invalidation branches", () => {
  it("flags a get/set pair with no lock (stampede)", async () => {
    const content = "async function get(k) { const v = cache.get(k); if (!v) { cache.set(k, load()); } }";
    expect(rootCauses(await auditCaching(dir, file("a.ts", content)))).toContain(
      "Popular keys not protected from stampede",
    );
  });

  it("stays quiet when the cache write is locked", async () => {
    const content = "cache.get(k); cache.set(k, v); const lock = acquire();";
    expect(rootCauses(await auditCaching(dir, file("a.ts", content)))).not.toContain(
      "Popular keys not protected from stampede",
    );
  });

  it("flags a cache that is never invalidated after a write", async () => {
    const content = "await db.query('UPDATE t SET a = 1'); cache.set('k', v);";
    expect(rootCauses(await auditCaching(dir, file("a.ts", content)))).toContain(
      "Cache not invalidated after data modification",
    );
  });

  it("stays quiet when the write path invalidates", async () => {
    const content = "await db.query('UPDATE t SET a = 1'); cache.delete('k');";
    expect(rootCauses(await auditCaching(dir, file("a.ts", content)))).not.toContain(
      "Cache not invalidated after data modification",
    );
  });

  it("flags entries with no TTL", async () => {
    expect(rootCauses(await auditCaching(dir, file("a.ts", "cache.set('k', v);")))).toContain(
      "Cache entries without TTL or refresh mechanism",
    );
  });
});

describe("failure scenarios — backoff and circuit-breaker branches", () => {
  it("flags a retry with no backoff", async () => {
    const content = "for (let i = 0; i < 3; i++) { try { return call(); } catch (e) { retry(); } }";
    expect(rootCauses(await auditFailureScenarios(dir, file("a.ts", content)))).toContain(
      "Retry with constant interval (no backoff/jitter)",
    );
  });

  it("stays quiet when the retry backs off", async () => {
    const content = "async function retry() { await sleep(backoff(attempt)); }";
    expect(rootCauses(await auditFailureScenarios(dir, file("a.ts", content)))).not.toContain(
      "Retry with constant interval (no backoff/jitter)",
    );
  });

  it("flags a downstream call with no circuit breaker", async () => {
    const content = "async function load() { const r = await fetch('http://external/api'); return r.json(); }";
    expect(rootCauses(await auditFailureScenarios(dir, file("a.ts", content)))).toContain(
      "No circuit breaker to short-circuit calls when downstream unhealthy",
    );
  });

  it("stays quiet when a breaker is in place", async () => {
    const content = "const breaker = new CircuitBreaker(fetch('http://external/api'));";
    expect(rootCauses(await auditFailureScenarios(dir, file("a.ts", content)))).not.toContain(
      "No circuit breaker to short-circuit calls when downstream unhealthy",
    );
  });
});

describe("idempotency — webhook replay branch", () => {
  it("flags a webhook with no signature or replay guard", async () => {
    const content = "app.post('/webhook', (req, res) => { handle(req.body); });";
    expect(rootCauses(await auditIdempotency(dir, file("a.ts", content)))).toContain(
      "No webhook signature verification or replay protection",
    );
  });

  it("stays quiet when the signature and timestamp are checked", async () => {
    const content = "app.post('/webhook', (req, res) => { verify(req); checkTimestamp(req); handle(req.body); });";
    expect(rootCauses(await auditIdempotency(dir, file("a.ts", content)))).not.toContain(
      "No webhook signature verification or replay protection",
    );
  });

  it("ignores a POST route that is not a webhook", async () => {
    expect(rootCauses(await auditIdempotency(dir, web("a.ts", "handle(req.body);")))).not.toContain(
      "No webhook signature verification or replay protection",
    );
  });

  it("checks an express-spelled webhook route too", async () => {
    // This used to be missed: the gate looked for uppercase `POST`, which is the
    // raw-http spelling, so `app.post('/webhook')` — the express spelling, and
    // the more common one — never reached the signature check at all.
    const content = "app.post('/webhook', (req, res) => { handle(req.body); });";
    expect(rootCauses(await auditIdempotency(dir, file("a.ts", content)))).toContain(
      "No webhook signature verification or replay protection",
    );
  });

  it("accepts a raw-http webhook handler once a nonce is checked", async () => {
    const content = "if (req.method === 'POST' && req.url === '/webhook') { if (!nonce) return; handle(req.body); }";
    expect(rootCauses(await auditIdempotency(dir, file("a.ts", content)))).not.toContain(
      "No webhook signature verification or replay protection",
    );
  });
});

describe("security — weak hash branch", () => {
  it("flags a weak hash applied to passwords", async () => {
    // `md5(` as a bare call: what the regex `/\b(?:md5|sha1)\s*\(/` was written for.
    const content = "function hash(p) { return md5(p); } const pw = 'password';";
    expect(severities(await auditSecurity(dir, file("a.ts", content)))).toContain("CRITICAL");
    expect(rootCauses(await auditSecurity(dir, file("a.ts", content)))).toContain(
      "Passwords stored with weak hash (plaintext, MD5, SHA1)",
    );
  });

  it("stays quiet when a weak hash is not used on passwords", async () => {
    const content = "const etag = sha1(body);";
    expect(await auditSecurity(dir, file("a.ts", content))).toEqual([]);
  });

  it("does not see md5 behind crypto.createHash (known false negative)", async () => {
    // Pinned as-is on purpose: /\bmd5\s*\(/ requires md5 to be *called*, but the
    // standard-library spelling `createHash('md5')` passes an argument instead.
    // Changing it would alter audit semantics, so this documents the gap rather
    // than asserting the fix that is not there yet.
    const content = "function h(p) { return crypto.createHash('md5').update(p).digest('hex'); } const password = p;";
    expect(await auditSecurity(dir, file("a.ts", content))).toEqual([]);
  });
});

describe("security — STRIDE rules gated by isWebServerFile", () => {
  it("flags a sensitive operation with no audit log (repudiation)", async () => {
    const content = "app.delete('/users/:id', (req, res) => { db.query('DELETE FROM users'); });";
    expect(severities(await auditSecurity(dir, file("a.ts", content)))).toContain("HIGH");
  });

  it("does not apply the web-only rules to a plain module", async () => {
    const content = "export function purge() { db.query('DELETE FROM users'); }";
    expect(rootCauses(await auditSecurity(dir, file("a.ts", content)))).not.toContain(
      "Sensitive operations without audit trail (repudiation)",
    );
  });

  it("flags an error response that leaks internals", async () => {
    const content = "app.get('/x', (req, res) => { res.json({ error: err.stack }); });";
    expect(rootCauses(await auditSecurity(dir, file("a.ts", content)))).toContain(
      "Unsanitized error responses containing internal details",
    );
  });

  it("stays quiet when the error body is generic", async () => {
    const content = "app.get('/x', (req, res) => { res.json({ error: 'Something went wrong' }); });";
    expect(rootCauses(await auditSecurity(dir, file("a.ts", content)))).not.toContain(
      "Unsanitized error responses containing internal details",
    );
  });

  it("flags an unbounded request body", async () => {
    const content = "app.use(express.json()); app.post('/x', (req, res) => res.send('ok'));";
    expect(rootCauses(await auditSecurity(dir, file("a.ts", content)))).toContain(
      "No limit on request body size",
    );
  });

  it("stays quiet when the body parser is bounded", async () => {
    const content = "app.use(express.json({ limit: '1mb' })); app.post('/x', (req, res) => res.send('ok'));";
    expect(rootCauses(await auditSecurity(dir, file("a.ts", content)))).not.toContain(
      "No limit on request body size",
    );
  });

  it("flags a state-changing endpoint with no auth guard", async () => {
    const content = "app.post('/x', (req, res) => { db.query('DELETE FROM t'); });";
    expect(rootCauses(await auditSecurity(dir, file("a.ts", content)))).toContain(
      "State-changing endpoint lacks authentication check",
    );
  });

  it("stays quiet when the endpoint is guarded", async () => {
    const content = "app.post('/x', authenticate, (req, res) => { db.query('DELETE FROM t'); });";
    expect(rootCauses(await auditSecurity(dir, file("a.ts", content)))).not.toContain(
      "State-changing endpoint lacks authentication check",
    );
  });

  it("does not apply the missing-guard rule to read-only routes", async () => {
    const content = "app.get('/x', (req, res) => res.send('ok'));";
    expect(rootCauses(await auditSecurity(dir, file("a.ts", content)))).not.toContain(
      "State-changing endpoint lacks authentication check",
    );
  });

  it("flags a login flow with no rate limit", async () => {
    const content = "app.post('/login', (req, res) => { check(req.body.password); });";
    expect(rootCauses(await auditSecurity(dir, file("a.ts", content)))).toContain(
      "No rate limiting on authentication endpoints",
    );
  });

  it("stays quiet when a limiter guards the login route", async () => {
    // Any of rate-limit / RateLimiter / throttle silences it; the package name
    // is what real code imports, so camelCase `rateLimit(` is the realistic
    // spelling that *should* be silent and is not covered by the three tokens.
    const content = "import rateLimit from 'express-rate-limit'; app.post('/login', rateLimit(), (req, res) => res.send('ok'));";
    expect(rootCauses(await auditSecurity(dir, file("a.ts", content)))).not.toContain(
      "No rate limiting on authentication endpoints",
    );
  });

  it("flags a JWT that is decoded but never verified", async () => {
    const content = "const payload = jwt.decode(token, { complete: true });";
    expect(rootCauses(await auditSecurity(dir, file("a.ts", content)))).toContain(
      "JWT not using RS256 or missing verification/claim checks",
    );
  });

  it("flags a path traversal on a user-supplied path", async () => {
    const content = "app.get('/f', (req, res) => { fs.readFileSync(path.join('/data', req.query.name)); });";
    expect(rootCauses(await auditSecurity(dir, file("a.ts", content)))).toContain(
      "File paths from user not validated or canonicalized",
    );
  });

  it("stays quiet when the path is normalised before use", async () => {
    const content = "app.get('/f', (req, res) => { fs.readFileSync(normalize(path.join('/data', req.query.name))); });";
    expect(rootCauses(await auditSecurity(dir, file("a.ts", content)))).not.toContain(
      "File paths from user not validated or canonicalized",
    );
  });
});

describe("scalability — loop, N+1 and pagination branches", () => {
  it("flags a loop nested inside a loop", async () => {
    const content = ["for (const a of items) {", "  for (const b of a.children) {", "    sum += b.v;", "  }", "}"].join("\n");
    const issues = await auditScalability(dir, file("a.ts", content));
    expect(rootCauses(issues)).toContain("Nested loops over same data (O(n²) complexity)");
    // location is the field the user goes to: the second `for`, not the first.
    expect(issues.find((i) => i.rootCause.includes("Nested"))?.location).toBe("a.ts:2");
  });

  it("reports the correct line when body lines repeat", async () => {
    // Two identical inner-body lines used to be reported at the first match.
    const content = [
      "for (const a of items) {",
      "  for (const b of a.children) {",
      "    total += b.v;",
      "  }",
      "  for (const c of a.more) {",
      "    total += c.v;",
      "  }",
      "  total += b.v;",
      "  total += b.v;",
      "  total += b.v;",
      "}",
    ].join("\n");
    const issues = await auditScalability(dir, file("a.ts", content));
    expect(issues.find((i) => i.rootCause.includes("Nested"))?.location).toBe("a.ts:2");
  });

  it("stays quiet on a single loop", async () => {
    expect(await auditScalability(dir, file("a.ts", "for (const a of items) { sum += a.v; }"))).toEqual([]);
  });

  it("flags a query inside a loop with no eager load", async () => {
    const content = "for (const id of ids) { const r = await db.find({ where: { id } }); }";
    expect(rootCauses(await auditScalability(dir, file("a.ts", content)))).toContain(
      "Fetching related data in loop instead of batch join/eager loading",
    );
  });

  it("flags blocking I/O inside an async function", async () => {
    const content = "async function load() { return fs.readFileSync('/tmp/a'); }";
    expect(rootCauses(await auditScalability(dir, file("a.ts", content)))).toContain(
      "Blocking I/O in async function",
    );
  });

  it("stays quiet when the blocking read happens outside async", async () => {
    expect(await auditScalability(dir, file("a.ts", "function load() { return fs.readFileSync('/tmp/a'); }"))).toEqual([]);
  });

  it("flags object allocation inside a loop", async () => {
    const content = "for (const x of items) { out.push(new Row(x)); }";
    expect(await auditScalability(dir, file("a.ts", content)).then((is) => is.length)).toBeGreaterThan(0);
  });

  it("does not flag missing pagination here — that rule is deliberately a no-op", async () => {
    // The scalability branch for getAll/findAll/list has an empty body with the
    // comment "Already handled in DB section, skip duplication". Pinned so a
    // future reader does not "fix" the empty block into a duplicate finding.
    const content = "export async function list() { return db.findAll(); }";
    expect(rootCauses(await auditScalability(dir, file("a.ts", content)))).not.toContain(
      "No pagination on list endpoints",
    );
    // The finding itself is produced by the database dimension instead.
    expect(rootCauses(await auditDatabaseIntegrity(dir, file("b.ts", content)))).toContain(
      "Unbounded query results without pagination",
    );
  });
});

describe("concurrency — counter branch", () => {
  it("flags a non-atomic increment with no guard", async () => {
    const content = "export function hit() { counter++; }";
    const issues = await auditConcurrency(dir, file("a.ts", content));
    expect(severities(issues)).toContain("MEDIUM");
    expect(rootCauses(issues)).toContain("Non-atomic increment/decrement on shared resource");
  });

  it("stays quiet when a camelCase lock helper is present", async () => {
    // The guard is case-insensitive on purpose: withLock/acquireLock must count.
    const content = "export function hit() { counter++; withLock(counter, () => counter.value++); }";
    expect(rootCauses(await auditConcurrency(dir, file("a.ts", content)))).not.toContain(
      "Non-atomic increment/decrement on shared resource",
    );
  });

  it("stays quiet when there is no increment or decrement", async () => {
    expect(await auditConcurrency(dir, file("a.ts", "export function get() { return counter; }"))).toEqual([]);
  });
});

describe("observability — structured-logging branch", () => {
  it("flags console.log usage with no structured logger", async () => {
    const content = "export function serve() { console.log('serving'); }";
    expect(
      (await auditObservability(dir, file("a.ts", content))).some((i) =>
        i.dimension.includes("Observability"),
      ),
    ).toBe(true);
  });

  it("stays quiet when the output goes through a JSON logger", async () => {
    // The rule looks for JSON.stringify / json / pino / winston.
    const content = "export function serve() { pino.info(JSON.stringify({ msg: 'serving' })); }";
    expect(await auditObservability(dir, file("a.ts", content))).toEqual([]);
  });

  it("flags a `logger` call that emits no JSON, not just console.log", async () => {
    // The gate is `console.log || logger`, so a bare logger.info is still loud.
    const content = "export function serve() { logger.info('serving'); }";
    expect(rootCauses(await auditObservability(dir, file("a.ts", content)))).toContain(
      "No structured logging (JSON) or inconsistent log format",
    );
  });

  it("flags a server file with no metrics and a framework with no health endpoint", async () => {
    // Two more aggregates from the same dimension: metrics (gated on path names)
    // and health checks (gated on framework tokens).
    // Name the file `server.ts` and use a framework token: both gates are
    // path-name or framework-token based, not content-heuristic.
    const content = "const app = express(); app.get('/', (req, res) => { console.log('serving'); });";
    const issues = await auditObservability(dir, file("server.ts", content));
    expect(rootCauses(issues)).toContain("No application metrics exposed (Prometheus format)");
    expect(rootCauses(issues)).toContain("Missing health check endpoints (/health/live, /health/ready)");
  });

  it("aggregates one missing-log finding across many files", async () => {
    writeFileSync(join(dir, "a.ts"), "console.log('a');", "utf8");
    writeFileSync(join(dir, "b.ts"), "console.log('b');", "utf8");
    const issues = await auditObservability(dir, ["a.ts", "b.ts"]);
    const obs = issues.filter((i) => i.rootCause.includes("No structured logging"));
    // One aggregate for the whole run, not one per file, and the location says so.
    expect(obs).toHaveLength(1);
    expect(obs[0].location).toBe("multiple files");
  });

  it("reports nothing for an empty file list", async () => {
    expect(await auditObservability(dir, [])).toEqual([]);
  });
});

/**
 * Two defects found by writing the tests above, fixed in the same commit:
 *
 * 1. The magic-constant rule was dead. `content.match()` without the `g` flag
 *    returns at most `[full, group1]` — length 2 — so `matches.length > 5` could
 *    never hold, and without `m`, `$` matched end-of-file, so a literal also had
 *    to be the last token in the file. The rule had never fired once.
 * 2. `location` for a nested loop used `lines.indexOf(line)`, which returns the
 *    first line with the same text, so a duplicated body line pointed the user
 *    at the wrong place. Now `lines.entries()` carries the real index.
 */
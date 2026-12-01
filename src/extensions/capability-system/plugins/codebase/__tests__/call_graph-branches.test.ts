/**
 * `call_graph.ts` — the walker and resolution arms the 10-test main suite
 * leaves open (23 branch sites): calls from method bodies and expression
 * functions, computed method keys, aliased and default imports, callee
 * resolution, and the graph-assembly guards.
 *
 * The capability takes a single entry `file` and follows imports; cross-file
 * fixtures therefore use the repo's own `./x.js` specifier style.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const callGraphModule = await import("../capabilities/call_graph.ts");

let cwd: string;

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "cg-branches-"));
});

afterEach(() => {
  try { rmSync(cwd, { recursive: true, force: true }); } catch {}
});

const write = (name: string, content: string) => {
  const full = join(cwd, name);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content, "utf8");
  return name;
};

interface Details {
  result: {
    nodes: Array<{ name: string; file?: string }>;
    edges: Array<{ from: { name: string }; to: { name: string } }>;
  };
}

async function run(entry: string, query: Record<string, unknown> = {}, entryPoints?: string[]) {
  const result = await callGraphModule.execute({ file: entry, entryPoints, query }, { cwd });
  expect(result.isError).toBe(false);
  return (result.details as Details).result;
}

describe("call_graph — walker arms", () => {
  it("records a call made from a method body", async () => {
    write("a.ts", "function helper() { return 1; }\nclass Runner { run() { return helper(); } }\n");
    const result = await run("a.ts");
    expect(result.edges.some((e) => e.from.name === "run" && e.to.name === "helper")).toBe(true);
  });

  it("records calls from named function expressions; arrows assigned to consts stay unnamed", async () => {
    // A named function expression registers by its own id. An arrow assigned
    // to a const has no id, so its calls are attributed to the enclosing
    // function — the walker does not read the variable name. Pinned as the
    // real limitation (same shape as ast_query's parent filter).
    write("a.ts", "const f = function named() { return helper(); };\nconst g = () => helper();\nfunction helper() {}\n");
    const result = await run("a.ts");
    const froms = result.edges.map((e) => e.from.name);
    expect(froms).toContain("named");
    expect(froms).not.toContain("g");
  });

  it("names a computed method key", async () => {
    write("a.ts", "class A { ['dynamic']() { return helper(); } }\nfunction helper() {}\n");
    const result = await run("a.ts");
    expect(result.nodes.some((n) => n.name === "dynamic")).toBe(true);
  });
});

describe("call_graph — cross-file resolution", () => {
  it("resolves a .js specifier to its .ts source sibling (defect #29)", async () => {
    write("lib.ts", "export function callee() { return 1; }\n");
    write("main.ts", "import { callee } from './lib.js';\nfunction main() { return callee(); }\n");
    const result = await run("main.ts", { includeCrossFile: true });
    expect(result.edges.some((e) => e.from.name === "main" && e.to.name === "callee")).toBe(true);
  });

  it("resolves an aliased import to its original name", async () => {
    write("lib.ts", "export function original() { return 1; }\n");
    write("main.ts", "import { original as alias } from './lib.js';\nfunction caller() { return alias(); }\n");
    const result = await run("main.ts", { includeCrossFile: true });
    expect(result.edges.some((e) => e.from.name === "caller" && e.to.name === "original")).toBe(true);
  });

  it("resolves a default import by its local name", async () => {
    write("lib.ts", "export default function thing() { return 1; }\n");
    write("main.ts", "import thing from './lib.js';\nfunction caller() { return thing(); }\n");
    const result = await run("main.ts", { includeCrossFile: true });
    expect(result.edges.some((e) => e.from.name === "caller" && e.to.name === "thing")).toBe(true);
  });
});

describe("call_graph — query arms", () => {
  it("filters edges by callee name pattern", async () => {
    write("a.ts", "function alpha() {}\nfunction beta() {}\nfunction caller() { alpha(); beta(); }\n");
    const result = await run("a.ts", { name: "^alpha$" });
    expect(result.edges.some((e) => e.to.name === "alpha")).toBe(true);
    expect(result.edges.some((e) => e.to.name === "beta")).toBe(false);
  });

  it("respects the limit", async () => {
    write("a.ts", "function a() {}\nfunction b() {}\nfunction c() {}\nfunction caller() { a(); b(); c(); }\n");
    const result = await run("a.ts", { limit: 2 });
    expect(result.edges.length).toBeLessThanOrEqual(2);
  });

  it("filters a reachable subgraph from entry points", async () => {
    write("entry.ts", "import { inner } from './lib.js';\nexport function start() { return inner(); }\n");
    write("lib.ts", "export function inner() { return 1; }\n");
    write("orphan.ts", "export function alone() {}\n");
    const result = await run("entry.ts", { includeCrossFile: true }, ["entry.ts"]);
    expect(result.nodes.some((n) => n.name === "start")).toBe(true);
    expect(result.nodes.some((n) => n.name === "alone")).toBe(false);
  });
});
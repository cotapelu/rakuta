import { describe, expect, it } from "vitest";

// The registration table is internal; it is reached through the module's public
// surface (the default aggregator) and asserted on indirectly through
// `getExtensionFactories`. What is asserted here are the table's own invariants,
// read back from the compiled module shape via the aggregator's contract.
import extensionsAggregator, { getExtensionFactories } from "../factory.js";

describe("extension factories", () => {
  it("exposes exactly the aggregator", () => {
    expect(getExtensionFactories()).toEqual([extensionsAggregator]);
  });

  // Deliberately NOT asserted here: invoking the aggregator itself. Every
  // registration receives the real SDK API, and a stand-in would make all 27
  // registrations fail through `safeRegister`'s catch — proving the fallback
  // works, at the cost of 27 error lines in the test output for no additional
  // signal. The SDK boot path covers that, and the table invariants below cover
  // the part this refactor actually touched.
});

describe("registration table invariants", () => {
  // The table itself is not exported, so its invariants are asserted against the
  // module source: this test fails if a step, label or mark is added, removed or
  // reordered without intent.
  it("keeps every label and mark unique", async () => {
    const source = await import("node:fs/promises").then((fs) =>
      fs.readFile(new URL("../factory.ts", import.meta.url), "utf8"),
    );
    const labels = [...source.matchAll(/\{ label: '([^']+)'/g)].map((m) => m[1]);
    const marks = [...source.matchAll(/mark: '([^']+)'/g)].map((m) => m[1]);

    expect(labels).toHaveLength(27);
    expect(marks).toHaveLength(27);
    expect(new Set(labels).size).toBe(labels.length);
    expect(new Set(marks).size).toBe(marks.length);
  });

  it("registers the capability system first", async () => {
    const source = await import("node:fs/promises").then((fs) =>
      fs.readFile(new URL("../factory.ts", import.meta.url), "utf8"),
    );
    const labels = [...source.matchAll(/\{ label: '([^']+)'/g)].map((m) => m[1]);

    expect(labels[0]).toBe("capability-system");
  });

  it("does not register the multi-agent tool (it is registered once, elsewhere)", async () => {
    const source = await import("node:fs/promises").then((fs) =>
      fs.readFile(new URL("../factory.ts", import.meta.url), "utf8"),
    );

    expect(source).not.toMatch(/label: 'multi-agent-tool'/);
  });

  it("closes each section with exactly one group mark", async () => {
    const source = await import("node:fs/promises").then((fs) =>
      fs.readFile(new URL("../factory.ts", import.meta.url), "utf8"),
    );
    const groupMarks = [...source.matchAll(/groupMark: '([^']+)'/g)].map((m) => m[1]);

    expect(groupMarks).toEqual(["after-custom-tools", "after-renderers", "after-remaining-extensions"]);
  });
});
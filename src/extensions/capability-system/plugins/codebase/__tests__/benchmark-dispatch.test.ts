import { describe, expect, it } from "vitest";

/**
 * The benchmark capability's contract.
 *
 * These tests cover the parts a refactor could silently break and that no other
 * file asserted on before: the scenario dispatch (a typo must fail loudly, not
 * run nothing), the removed `customCode` eval path (refused, not ignored), and
 * the capabilities-directory resolution, which `vp pack` flattens in a published
 * package — the same layout bug that made the plugins invisible at boot.
 */
const { execute } = await import("../capabilities/benchmark.js");

describe("benchmark capability — dispatch and guards", () => {
  it("refuses the removed eval path with an actionable message", async () => {
    await expect(
      execute({ scenario: "analyze_file", customCode: "process.exit(1)" }, { cwd: process.cwd() }),
    ).rejects.toThrow(/customCode' is no longer supported/);
  });

  it("rejects an unknown scenario instead of running nothing", async () => {
    await expect(
      execute({ scenario: "not_a_scenario", iterations: 1, warmup: 0 }, { cwd: process.cwd() }),
    ).rejects.toThrow(/Unknown scenario: not_a_scenario/);
  });

  it("requires customFile for the custom scenario", async () => {
    await expect(
      execute({ scenario: "custom", iterations: 1, warmup: 0 }, { cwd: process.cwd() }),
    ).rejects.toThrow(/Scenario 'custom' requires 'customFile'/);
  });

  it("runs the analyze_file scenario and reports benchmark statistics", async () => {
    const out = await execute(
      { scenario: "analyze_file", iterations: 2, warmup: 1 },
      { cwd: process.cwd() },
    );
    expect(out.isError).toBe(false);
    expect(out.result.scenario).toBe("analyze_file");
    expect(out.result.totalIterations).toBe(2);
    expect(out.content[0].text).toContain("Benchmark: analyze_file");
    expect(out.content[0].text).toContain("p50");
  }, 30000);
});
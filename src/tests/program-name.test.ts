import { describe, expect, it } from "vitest";
import { renderHelp, renderSessionHelp } from "../cli/help.js";
import { readPackageJson, readProgramName } from "../utils/program-name.js";

describe("readProgramName", () => {
  it("derives the command name from the package bin map", () => {
    // This repo's bin is `rakuta`, so every hint must say `rakuta`, never the
    // upstream `jf` (which is not a command a user of this package can run).
    expect(readProgramName()).toBe("rakuta");
  });

  it("caches the resolved name across calls", () => {
    expect(readProgramName()).toBe(readProgramName());
  });

  it("reads the manifest that declares the bin", () => {
    const pkg = readPackageJson();

    expect(pkg).toBeDefined();
    expect(pkg?.bin).toEqual({ rakuta: "dist/cli.mjs" });
  });
});

describe("help rendering", () => {
  it("prints the resolved command name everywhere", () => {
    const program = readProgramName();
    const help = renderHelp();

    expect(help).toContain(`${program} - Pi coding agent`);
    expect(help).toContain(`${program} --print`);
    expect(help).toContain(`${program} session list`);
    expect(help).toContain(`${program} --version`);
    expect(help).not.toContain("\n  jf ");
  });

  it("accepts an explicit name for embedders", () => {
    expect(renderHelp("custom-cli")).toContain("custom-cli - Pi coding agent");
    expect(renderSessionHelp("custom-cli")).toContain("Usage: custom-cli session <command>");
  });

  it("keeps the session help scoped to the same command", () => {
    const program = readProgramName();
    const help = renderSessionHelp();

    expect(help).toContain(`Usage: ${program} session <command>`);
    expect(help).toContain("delete <id> --yes");
    expect(help).not.toContain("jf");
  });
});
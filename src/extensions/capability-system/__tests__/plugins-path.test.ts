import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  getPluginsPath,
  pluginsPathCandidates,
  setPluginsPathOverrideForTest,
} from "../extension.js";

/** A directory that looks like a plugin folder (has a manifest.json). */
function makePluginDir(root: string, pluginId: string): string {
  const dir = join(root, pluginId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ id: pluginId }));
  return dir;
}

describe("pluginsPathCandidates", () => {
  it("lists the source layout first so a checked-out tree keeps running", () => {
    const candidates = pluginsPathCandidates("/repo/src/extensions/capability-system");
    expect(candidates[0]).toBe("/repo/src/extensions/capability-system/plugins");
  });

  it("lists the vp pack layout, where the bundler flattens __dirname to dist/", () => {
    // `vp pack` inlines every module into `dist/src-*.mjs`, so `__dirname`
    // becomes the dist root and the plugins tree lives one segment deeper.
    const candidates = pluginsPathCandidates("/repo/dist");
    expect(candidates).toContain("/repo/dist/extensions/capability-system/plugins");
  });

  it("returns the env override as the only candidate when it is set", () => {
    expect(pluginsPathCandidates("/irrelevant", "/explicit")).toEqual(["/explicit"]);
  });

  it("falls back to the packages plugins/ folder beside the extension module", () => {
    expect(pluginsPathCandidates("/x")).toContain("/x/plugins");
  });
});

describe("getPluginsPath", () => {
  it("honours PICLAW_PLUGINS_DIR when set", () => {
    const prev = process.env.PICLAW_PLUGINS_DIR;
    try {
      process.env.PICLAW_PLUGINS_DIR = "/from/env";
      expect(getPluginsPath()).toBe("/from/env");
    } finally {
      if (prev === undefined) delete process.env.PICLAW_PLUGINS_DIR;
      else process.env.PICLAW_PLUGINS_DIR = prev;
    }
  });

  it("resolves the plugins dir that actually holds a manifest", () => {
    const root = mkdtempSync(join(tmpdir(), "rakuta-plugins-"));
    try {
      // Only the vp-pack layout exists: dist/extensions/capability-system/plugins
      const plugins = join(root, "dist", "extensions", "capability-system", "plugins");
      makePluginDir(plugins, "git");
      setPluginsPathOverrideForTest(join(root, "dist"));
      expect(getPluginsPath()).toBe(plugins);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("prefers the source layout over the bundled one when both exist", () => {
    const root = mkdtempSync(join(tmpdir(), "rakuta-plugins-"));
    try {
      const sourcePlugins = join(root, "src", "extensions", "capability-system", "plugins");
      const distPlugins = join(root, "dist", "extensions", "capability-system", "plugins");
      makePluginDir(sourcePlugins, "git");
      makePluginDir(distPlugins, "git");
      setPluginsPathOverrideForTest(join(root, "src", "extensions", "capability-system"));
      expect(getPluginsPath()).toBe(sourcePlugins);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("still returns the legacy sibling path when no manifest is found anywhere", () => {
    const root = mkdtempSync(join(tmpdir(), "rakuta-plugins-"));
    try {
      const start = join(root, "dist");
      mkdirSync(start, { recursive: true });
      setPluginsPathOverrideForTest(start);
      // Nothing holds a manifest, so the historical default is returned rather
      // than a guessed path — the loader reports the missing manifest itself.
      expect(getPluginsPath()).toBe(join(start, "plugins"));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
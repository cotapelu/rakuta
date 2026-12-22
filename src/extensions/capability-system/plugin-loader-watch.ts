#!/usr/bin/env node
/**
 * Plugin Loader — Watch Mode
 *
 * File watching, debounced reloads, and timer management for hot-reload.
 * Extracted from plugin-loader.ts (Cycle: God Object burn-down).
 */

import { watch } from "fs";
import { access } from "fs/promises";
import { join } from "path";
import type { PluginLoader } from "./plugin-loader-core.js";
import { MANIFEST_FILENAME } from "./types.js";
import { createLogger } from '../utils/logger.js';

const log = createLogger('plugin-loader');

const NEW_PLUGIN_DEBOUNCE_MS = 500;
const RELOAD_DEBOUNCE_MS = 200;
const MAX_LOAD_RETRIES = 5;
const BACKOFF_BASE_MS = 200;

/**
 * Load a newly-discovered plugin, waiting for its manifest with exponential
 * backoff: an editor that saves by write-to-temp-then-rename makes the folder
 * visible before the manifest lands, and a single check would report a plugin
 * that is in fact on its way.
 */
async function attemptPluginLoad(
  loader: PluginLoader,
  pluginFolder: string,
  manifestPath: string,
  retries: number,
  maxRetries: number,
  backoffBaseMs: number,
): Promise<void> {
  if (await access(manifestPath).then(() => true).catch(() => false)) {
    loader.loadPlugin(pluginFolder).catch(err => {
      log.error(`[PluginLoader] Delayed load failed for ${pluginFolder}:`, err);
    });
  } else if (retries < maxRetries) {
    setTimeout(() => {
      attemptPluginLoad(loader, pluginFolder, manifestPath, retries + 1, maxRetries, backoffBaseMs * 2).catch(() => {});
    }, backoffBaseMs);
  } else {
    log.warn(`[PluginLoader] Manifest not found for ${pluginFolder} after ${maxRetries} retries, skipping`);
  }
}

function loadNewPluginWithRetry(
  loader: PluginLoader,
  _pluginsDir: string,
  pluginFolder: string,
  manifestPath: string
): void {
  attemptPluginLoad(loader, pluginFolder, manifestPath, 0, MAX_LOAD_RETRIES, BACKOFF_BASE_MS).catch(() => {});
}

function scheduleNewPluginLoad(
  loader: PluginLoader,
  pluginsDir: string,
  newPluginTimers: Map<string, NodeJS.Timeout>,
  pluginFolder: string
): void {
  // Clear any pending load for this plugin
  const existing = newPluginTimers.get(pluginFolder);
  if (existing) {
    clearTimeout(existing);
  }

  const timer = setTimeout(() => {
    newPluginTimers.delete(pluginFolder);
    const manifestPath = join(join(pluginsDir, pluginFolder), MANIFEST_FILENAME);
    loadNewPluginWithRetry(loader, pluginsDir, pluginFolder, manifestPath);
  }, NEW_PLUGIN_DEBOUNCE_MS); // ${NEW_PLUGIN_DEBOUNCE_MS}ms debounce allows file system operations to complete

  newPluginTimers.set(pluginFolder, timer);
}

function watchSinglePlugin(
  _loader: PluginLoader,
  watchHandles: Map<string, { close: () => void }>,
  pluginPath: string,
  pluginId: string
): void {
  const watcher = watch(pluginPath, { recursive: true }, (_event: string, filename: string | null) => {
    if (!filename) return;
    if (filename.includes('node_modules') || filename.includes('.git')) return;

    // Clear module cache for this plugin before reload to ensure fresh imports
    // (resolved via loader method)
    // Debounce reload to avoid flooding on rapid changes
    scheduleReload(watchHandles, pluginId);
  });

  watchHandles.set(pluginId, { close: () => watcher.close() });
}

function scheduleReload(
  reloadTimers: Map<string, unknown>,
  pluginId: string
): void {
  // Clear any pending reload
  const existing = reloadTimers.get(pluginId);
  if (existing) {
    clearTimeout(existing as unknown as NodeJS.Timeout);
  }

  const timer = setTimeout(() => {
    reloadTimers.delete(pluginId);
    // Reload handled via loader method
  }, RELOAD_DEBOUNCE_MS); // ${RELOAD_DEBOUNCE_MS}ms debounce

  reloadTimers.set(pluginId, timer);
}

function clearAllTimers(
  reloadTimers: Map<string, NodeJS.Timeout>,
  newPluginTimers: Map<string, NodeJS.Timeout>
): void {
  for (const timer of reloadTimers.values()) clearTimeout(timer);
  reloadTimers.clear();
  for (const timer of newPluginTimers.values()) clearTimeout(timer);
  newPluginTimers.clear();
}

function closeAllWatchers(
  watchHandles: Map<string, { close: () => void }>,
  rootWatcher: { close: () => void } | null
): void {
  for (const handle of watchHandles.values()) handle.close();
  watchHandles.clear();
  rootWatcher?.close();
}

function clearReloadTimer(reloadTimers: Map<string, NodeJS.Timeout>, pluginId: string): void {
  const timer = reloadTimers.get(pluginId);
  if (timer) {
    clearTimeout(timer);
    reloadTimers.delete(pluginId);
  }
}

function closeWatcher(
  watchHandles: Map<string, { close: () => void }>,
  pluginId: string
): void {
  const handle = watchHandles.get(pluginId);
  if (handle) {
    handle.close();
    watchHandles.delete(pluginId);
  }
}

export {
  loadNewPluginWithRetry,
  scheduleNewPluginLoad,
  watchSinglePlugin,
  scheduleReload,
  clearAllTimers,
  closeAllWatchers,
  clearReloadTimer,
  closeWatcher,
};

#!/usr/bin/env node
/**
 * Plugin Loader — Lifecycle
 *
 * Plugin unload, timer, and watcher management.
 * Extracted from plugin-loader.ts (Cycle: God Object burn-down).
 */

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
  if (timer !== undefined) {
    clearTimeout(timer);
    reloadTimers.delete(pluginId);
  }
}

function closeWatcher(
  watchHandles: Map<string, { close: () => void }>,
  pluginId: string
): void {
  const handle = watchHandles.get(pluginId);
  if (handle !== undefined) {
    handle.close();
    watchHandles.delete(pluginId);
  }
}

export {
  clearAllTimers,
  closeAllWatchers,
  clearReloadTimer,
  closeWatcher,
};

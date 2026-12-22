/* eslint-disable node/no-sync -- sync fs used for simple local file persistence */
/**
 * What the token saver last measured, per lane, for `/ofm saver stats`.
 *
 * Process-local on purpose: it is a reading of the most recent request, not a
 * telemetry store. The byte counts describe the payload that actually shipped,
 * so they answer "is the saver doing anything right now" without any of the
 * machinery a usage dashboard would need. One slot per provider, overwritten on
 * each turn — a stale reading is not a wrong one, it is an old one.
 *
 * The file is resolved through `statsFilePath()` on each use rather than once at
 * import, so a caller — a test, or a user pointing the extension at a different
 * home — can redirect it with `OFM_STATS_DIR`. Resolving it at module scope
 * would have frozen the path for the life of the process.
 *
 * @module pi-extension/saver-stats.js
 */

import type { RtkStats } from './token-saver/index.js'
import { KILO_PROVIDER_ID as KILO_ID, OPENCODE_PROVIDER_ID as OPENECODE_ID } from './provider-ids.js'
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'

/** What one lane last reported. */
export interface LaneSavings {
  at: number
  stats: RtkStats
}

const FILE_NAME = 'saver-stats.json'

/**
 * `<statsDir or $OFM_STATS_DIR or $OFM_DATA_DIR or ~/.piclaw>/saver-stats.json`.
 *
 * `OFM_DATA_DIR` is honoured as well as `OFM_STATS_DIR`: the lanes' own data
 * directory is where an embedding host puts this file too, and a test that
 * redirects the data dir expects the readings to move with it.
 *
 * The environment variable is read on every call rather than cached, so the
 * module is testable without forking a process or stubbing `homedir()`.
 */
export function statsFilePath(): string {
  const dir = process.env['OFM_STATS_DIR'] ?? process.env['OFM_DATA_DIR'] ?? join(homedir(), '.piclaw')
  return join(dir, FILE_NAME)
}

/**
 * Parse a persisted file into readings, dropping anything malformed.
 *
 * A file a user has hand-edited is untrusted input: a reading without a numeric
 * `at` or without `stats` is dropped rather than carried into `allSavings`,
 * which would make `/ofm saver stats` report garbage for a lane.
 */
function parseReadingsRaw(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function isValidParsed(parsed: unknown): boolean {
  return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
}

function isValidReading(reading: unknown): boolean {
  if (reading === null || typeof reading !== 'object') return false
  const candidate = reading as Record<string, unknown>
  if (typeof candidate['at'] !== 'number' || !Number.isFinite(candidate['at'])) return false
  if (candidate['stats'] === null || typeof candidate['stats'] !== 'object') return false
  return true
}

function extractReading(candidate: Record<string, unknown>): LaneSavings {
  return { at: candidate['at'] as number, stats: candidate['stats'] as RtkStats }
}

export function parseReadings(raw: string): Record<string, LaneSavings> {
  const parsed = parseReadingsRaw(raw)
  if (!isValidParsed(parsed)) return {}
  const out: Record<string, LaneSavings> = {}
  for (const [provider, reading] of Object.entries(parsed as Record<string, unknown>)) {
    if (!isValidReading(reading)) continue
    out[provider] = extractReading(reading as Record<string, unknown>)
  }
  return out
}

/** Serialize the readings for the file, in the stable order they were added. */
export function serializeReadings(readings: Map<string, LaneSavings>): string {
  const obj: Record<string, LaneSavings> = {}
  for (const [provider, reading] of readings) obj[provider] = reading
  return JSON.stringify(obj, null, 2)
}

/** `provider id -> last reading`. In-memory mirror of the persisted file. */
const readings = new Map<string, LaneSavings>()

/** Re-read the persisted file (best-effort), replacing the in-memory mirror.
 *
 *  Called before every read of the readings: the environment that names the
 *  file can change between calls (a test redirects `OFM_DATA_DIR`), and the
 *  file is the source of truth. */
function loadPersisted(): void {
  try {
    const persisted = parseReadings(readFileSync(statsFilePath(), 'utf8'))
    readings.clear()
    for (const [provider, reading] of Object.entries(persisted)) {
      readings.set(provider, reading)
    }
  } catch {
    // No file or invalid — start empty
    readings.clear()
  }
}

/** Persist stats to disk (best-effort). */
function persistStats(): void {
  try {
    // The directory is derived from the file's own path, not recomputed from
    // homedir(): the two could disagree after a redirect, and the file would be
    // written to one location while its directory was created at another.
    mkdirSync(dirname(statsFilePath()), { recursive: true })
    writeFileSync(statsFilePath(), serializeReadings(readings), 'utf8')
  } catch {
    // Best-effort; don't crash on write failure
  }
}

// Load on module init
loadPersisted()

/** Replace the reading for one lane. Called from the lane's `onPayload`. */
export function recordSavings(provider: string, stats: RtkStats): void {
  readings.set(provider, { at: Date.now(), stats })
  persistStats()
}

/** The reading for one lane, or undefined when it has not sent a request yet. */
export function lastSavings(provider: string): LaneSavings | undefined {
  loadPersisted()
  return readings.get(provider)
}

/** Every reading, in a stable order (`/ofm saver stats` walks this). */
export function allSavings(): Array<{ provider: string; reading: LaneSavings }> {
  loadPersisted()
  const out = []
  for (const provider of [KILO_ID, OPENECODE_ID]) {
    const reading = readings.get(provider)
    if (reading !== undefined) out.push({ provider, reading })
  }
  return out
}

/** Every reading keyed by any provider, including lanes this extension no longer registers. */
export function allReadings(): Map<string, LaneSavings> {
  return readings
}

/**
 * Drop every in-memory reading.
 *
 * Exported because the map is a module singleton, so without this a test that
 * records one lane cannot observe the "no request measured yet" state that a
 * fresh process starts in. Nothing in production calls it.
 */
export function resetReadings(): void {
  readings.clear()
  try {
    rmSync(statsFilePath(), { force: true })
  } catch {
    // No file — nothing to remove
  }
}
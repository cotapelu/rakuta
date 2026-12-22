/* eslint-disable node/no-sync -- sync fs used for atomic file persistence */
/**
 * Durable storage for the user's chains, so they survive restarts and `/reload`.
 *
 * A plain JSON file under the user's own home (not pi's directory, and not the
 * repository), written atomically and restricted to the owner. Chains are user
 * input that crossed a process boundary, so every read goes back through
 * `normalizeChains` — this module never trusts what it reads.
 *
 * @module pi-extension/chain-store.js
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { normalizeChains, type Chain } from './chains.js'

const FILE_MODE_OWNER_READ_WRITE = 0o600;

const FILE_NAME = 'chains.json'

/** `~/.our-free-model/chains.json`, overridable for tests. */
export function chainsPath(): string {
  return path.join(process.env['OFM_DATA_DIR'] ?? path.join(os.homedir(), '.our-free-model'), FILE_NAME)
}

/** Read the stored chains, or an empty list on a first run or a damaged file. */
export function readChains(): Chain[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(chainsPath(), 'utf8')) as { chains?: unknown[] } | unknown[];
    const chains = Array.isArray(parsed) ? parsed : (parsed.chains ?? []);
  return normalizeChains(chains)
  } catch {
    return []
  }
}

/** Write the chains atomically; returns what was stored, normalized. */
export function writeChains(chains: Chain[]): Chain[] {
  const normalized = normalizeChains(chains)
  const file = chainsPath()
  const directory = path.dirname(file)
  const temp = `${file}.tmp`
  fs.mkdirSync(directory, { recursive: true })
  fs.writeFileSync(temp, `${JSON.stringify({ version: 1, chains: normalized }, undefined, 2)}\n`, { mode: FILE_MODE_OWNER_READ_WRITE })
  fs.renameSync(temp, file)
  try {
    fs.chmodSync(file, FILE_MODE_OWNER_READ_WRITE)
  } catch {
    /* the rename already carried the temp file's mode on every platform that has one */
  }
  return normalized
}

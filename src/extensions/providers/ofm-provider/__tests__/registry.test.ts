/**
 * Unit tests for the filter registry and the constants compatibility surface.
 */

import { describe, it, expect } from 'vitest';
import { resolveFilter, allFilters } from '../token-saver/registry.js';
import {
  FILTERS,
  RAW_CAP, MIN_COMPRESS_SIZE, DETECT_WINDOW, GIT_DIFF_HUNK_MAX_LINES, GIT_DIFF_CONTEXT_KEEP,
  GIT_LOG_MAX_LINES, DEDUP_LINE_MAX, GREP_PER_FILE_MAX, FIND_PER_DIR_MAX, FIND_TOTAL_DIR_MAX,
  STATUS_MAX_FILES, STATUS_MAX_UNTRACKED, LS_EXT_SUMMARY_TOP, TREE_MAX_LINES,
  SEARCH_LIST_PER_DIR_MAX, SEARCH_LIST_TOTAL_DIR_MAX, SMART_TRUNCATE_HEAD, SMART_TRUNCATE_TAIL,
  SMART_TRUNCATE_MIN_LINES, READ_NUMBERED_MIN_HIT_RATIO, LS_NOISE_DIRS,
} from '../token-saver/constants.js';

describe('resolveFilter', () => {
  it('resolves every registered filter name', () => {
    // build-output is deliberately registry-less: it is selected by shape only.
    for (const name of Object.values(FILTERS)) {
      if (name === FILTERS.BUILD_OUTPUT) continue;
      expect(resolveFilter(name)).not.toBeNull();
    }
  });

  it('resolves the rg and fd aliases to grep and find', () => {
    expect(resolveFilter('rg')).toBe(resolveFilter(FILTERS.GREP));
    expect((resolveFilter('fd') as { filterName: string }).filterName).toBe(FILTERS.FIND);
  });

  it('returns null for unknown names (build-output is selection-by-shape only)', () => {
    expect(resolveFilter('nope')).toBeNull();
    expect(resolveFilter('build-output')).toBeNull();
  });
});

describe('allFilters', () => {
  it('returns exactly the registry without aliases', () => {
    const all = allFilters();
    const expected = Object.values(FILTERS).filter((n) => n !== FILTERS.BUILD_OUTPUT).sort();
    expect(Object.keys(all).sort()).toEqual(expected);
  });
});

describe('constants', () => {
  it('pins the compatibility surface numbers', () => {
    // These mirror the Rust RTK defaults; a change is a breaking change.
    expect(RAW_CAP).toBe(10 * 1024 * 1024);
    expect(MIN_COMPRESS_SIZE).toBe(500);
    expect(DETECT_WINDOW).toBe(1024);
    expect(GIT_DIFF_HUNK_MAX_LINES).toBe(100);
    expect(GIT_DIFF_CONTEXT_KEEP).toBe(3);
    expect(GIT_LOG_MAX_LINES).toBe(200);
    expect(DEDUP_LINE_MAX).toBe(2000);
    expect(GREP_PER_FILE_MAX).toBe(10);
    expect(FIND_PER_DIR_MAX).toBe(10);
    expect(FIND_TOTAL_DIR_MAX).toBe(20);
    expect(STATUS_MAX_FILES).toBe(10);
    expect(STATUS_MAX_UNTRACKED).toBe(10);
    expect(LS_EXT_SUMMARY_TOP).toBe(5);
    expect(TREE_MAX_LINES).toBe(200);
    expect(SEARCH_LIST_PER_DIR_MAX).toBe(10);
    expect(SEARCH_LIST_TOTAL_DIR_MAX).toBe(20);
    expect(SMART_TRUNCATE_HEAD).toBe(120);
    expect(SMART_TRUNCATE_TAIL).toBe(60);
    expect(SMART_TRUNCATE_MIN_LINES).toBe(250);
    expect(READ_NUMBERED_MIN_HIT_RATIO).toBe(0.7);
  });

  it('keeps .env visible in ls noise filtering but drops build products', () => {
    expect(LS_NOISE_DIRS).toContain('node_modules');
    expect(LS_NOISE_DIRS).toContain('.venv');
    expect(LS_NOISE_DIRS).toContain('env');
    expect(LS_NOISE_DIRS).not.toContain('.env');
  });

  it('exposes stable filter name strings for stats', () => {
    expect(FILTERS.GIT_DIFF).toBe('git-diff');
    expect(FILTERS.BUILD_OUTPUT).toBe('build-output');
  });
});
/**
 * Unit tests for the build-output filter (npm/yarn/cargo/maven/gradle).
 *
 * Characterization tests: the compacted shape is a compatibility surface, so
 * each case pins the current output format.
 */

import { describe, it, expect } from 'vitest';
import { buildOutput } from '../token-saver/filters/buildOutput.js';

describe('buildOutput', () => {
  it('keeps npm errors verbatim', () => {
    const out = buildOutput('npm ERR! code ELIFECYCLE\nnpm error missing script: x');
    expect(out).toContain('npm ERR! code ELIFECYCLE');
    expect(out).toContain('npm error missing script: x');
  });

  it('keeps yarn errors verbatim', () => {
    const out = buildOutput('yarn error An unexpected error occurred');
    expect(out).toContain('yarn error An unexpected error occurred');
  });

  it('keeps rustc-style errors and their continuation lines', () => {
    const input = [
      'error[E0308]: mismatched types',
      ' --> src/main.rs:2:5',
      '  |',
      '2 |     let x: i32 = "no";',
      '  = note: expected i32',
      'some other line',
    ].join('\n');
    const out = buildOutput(input);
    expect(out).toContain('error[E0308]: mismatched types');
    expect(out).toContain(' --> src/main.rs:2:5');
    expect(out).toContain('  |');
    expect(out).toContain('2 |     let x: i32 = "no";');
    expect(out).toContain('  = note: expected i32');
    // Unclassified lines outside the kept buckets are noise and dropped.
    expect(out).not.toContain('some other line');
  });

  it('ends the cargo error block on a blank line', () => {
    // The blank closes the block; an unclassified following line is noise.
    const out = buildOutput(['error: boom', '', 'tail line'].join('\n'));
    expect(out).toBe('error: boom');
  });

  it('keeps the first 3 deprecations and counts the rest', () => {
    const deps = [
      'npm warn deprecated a@1: use b',
      'npm warn deprecated b@1: use c',
      'npm warn deprecated c@1: use d',
      'npm warn deprecated d@1: use e',
      'npm warn deprecated e@1: use f',
    ];
    const out = buildOutput(deps.join('\n'));
    expect(out).toContain('npm warn deprecated a@1: use b');
    expect(out).toContain('npm warn deprecated c@1: use d');
    expect(out).not.toContain('npm warn deprecated d@1: use e');
    expect(out).toContain('... +2 more deprecated packages');
  });

  it('keeps at most 5 warnings and counts the rest', () => {
    const warnings = Array.from({ length: 8 }, (_, i) => `npm warn w${i}: message`);
    const out = buildOutput(warnings.join('\n'));
    expect(out).toContain('npm warn w4: message');
    expect(out).not.toContain('npm warn w5: message');
    expect(out).toContain('... +3 more warnings');
  });

  it('keeps yarn warnings', () => {
    const out = buildOutput('yarn warn some warning');
    expect(out).toContain('yarn warn some warning');
  });

  it('keeps cargo/rustc warning blocks', () => {
    const out = buildOutput('warning: unused variable\n --> src/main.rs:1:1');
    expect(out).toContain('warning: unused variable');
    expect(out).toContain(' --> src/main.rs:1:1');
  });

  it('keeps ERROR:, [ERROR], BUILD FAILED, [WARNING] lines in their buckets', () => {
    const input = ['ERROR: bad', '[ERROR] worse', 'BUILD FAILED', '[WARNING] meh'].join('\n');
    const out = buildOutput(input);
    expect(out).toContain('ERROR: bad');
    expect(out).toContain('[ERROR] worse');
    expect(out).toContain('BUILD FAILED');
    expect(out).toContain('[WARNING] meh');
  });

  it('counts Compiling and Downloading/Fetching progress lines', () => {
    const input = [
      '   Compiling serde v1.0.0',
      '   Compiling tokio v1.0.0',
      '  Downloading crates/foo v1.0.0',
      'Fetching metadata for bar',
    ].join('\n');
    const out = buildOutput(input);
    expect(out).toBe('Compiled 2 packages\nDownloaded 2 packages');
  });

  it('keeps summary lines (added packages / Finished / BUILD SUCCESS)', () => {
    const input = ['added 42 packages in 3s', 'Finished dev [unoptimized]', 'BUILD SUCCESS'].join('\n');
    const out = buildOutput(input);
    expect(out).toContain('added 42 packages in 3s');
    expect(out).toContain('Finished dev [unoptimized]');
    expect(out).toContain('BUILD SUCCESS');
  });

  it('keeps audit-style summary lines', () => {
    const out = buildOutput('5 vulnerabilities (3 moderate, 2 high)');
    expect(out).toContain('5 vulnerabilities (3 moderate, 2 high)');
  });

  it('keeps Successfully installed/built and funding hints', () => {
    const input = [
      'Successfully installed 3 packages',
      'To address 5 issues, run:',
      'Run `npm audit` for details.',
      '3 packages are looking for funding',
    ].join('\n');
    const out = buildOutput(input);
    expect(out).toContain('Successfully installed 3 packages');
    expect(out).toContain('To address 5 issues, run:');
    expect(out).toContain('Run `npm audit` for details.');
    expect(out).toContain('3 packages are looking for funding');
  });

  it('returns the original input when nothing at all was kept', () => {
    // Blank-only input produces no output; the original is more honest.
    const input = '\n\n\n';
    expect(buildOutput(input)).toBe(input);
  });

  it('always reports compiling/downloading progress as counts', () => {
    const out = buildOutput('   Compiling a\n   Compiling b');
    expect(out).toBe('Compiled 2 packages');
  });

  it('declares its filter name for stats', () => {
    expect((buildOutput as unknown as { filterName: string }).filterName).toBe('build-output');
  });
});
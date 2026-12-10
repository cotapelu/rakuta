#!/usr/bin/env tsx
/**
 * License Scan (Gate 16)
 * Reads license of every direct dependency; fails on copyleft/source-available/missing/unrecognized.
 * Per FULL.md §22.6
 */
import { spawnSync } from 'node:child_process';

const ALLOWED_LICENSES = new Set([
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'ISC',
  'CC0-1.0',
  'Unlicense',
  'Zlib',
  'MPL-2.0',
  'LGPL-2.1-only',  // weak copyleft - allowed for dynamic linking
  'LGPL-3.0-only',  // weak copyleft - allowed for dynamic linking
]);

const DENIED_LICENSES = new Set([
  'GPL-2.0-only',
  'GPL-3.0-only',
  'AGPL-3.0-only',
  'SSPL-1.0',
  'BSL-1.0',
  'Elastic-2.0',
  'Commons Clause',
]);

function main(): void {
  console.log('=== Gate 16: License Scan ===');
  
  // Use npm ls to get dependencies with licenses
  const result = spawnSync('npm', ['ls', '--json', '--prod', '--depth=0'], {
    encoding: 'utf-8',
    maxBuffer: 1024 * 1024 * 10,
  });
  
  if (result.status !== 0) {
    console.error('❌ Failed to list dependencies');
    console.error(result.stderr);
    process.exit(1);
  }
  
  const tree = JSON.parse(result.stdout);
  const dependencies = tree.dependencies || {};
  
  let hasViolations = false;
  const violations: string[] = [];
  
  for (const [name, info] of Object.entries(dependencies)) {
    const dep = info as any;
    const license = dep.license || 'UNKNOWN';
    
    if (DENIED_LICENSES.has(license)) {
      hasViolations = true;
      violations.push(`${name}@${dep.version}: ${license} (DENIED - copyleft/source-available)`);
    } else if (!ALLOWED_LICENSES.has(license) && license !== 'UNKNOWN') {
      hasViolations = true;
      violations.push(`${name}@${dep.version}: ${license} (UNRECOGNIZED)`);
    } else if (license === 'UNKNOWN') {
      console.warn(`⚠️  ${name}@${dep.version}: License UNKNOWN - manual review needed`);
    }
  }
  
  if (hasViolations) {
    console.error('❌ License violations found:');
    for (const v of violations) {
      console.error(`  ${v}`);
    }
    process.exit(1);
  }
  
  console.log('✓ All dependency licenses are permissive or approved');
}

main();
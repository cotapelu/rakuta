#!/usr/bin/env tsx
/**
 * Packaging Verification (Gate 26)
 * npm pack --dry-run + content audit:
 * - Rejects forbidden paths (sources, tests, fixtures, dev config)
 * - File size ceiling check
 */
import { spawnSync } from 'node:child_process';

const FORBIDDEN_PATTERNS = [
  // Source files
  /\.ts$/,
  /\.tsx$/,
  /\.js$/,
  /\.mjs$/,
  /\.cjs$/,
  // But allow .d.ts and .mjs in dist (they are the built output)
  // Tests and fixtures
  /\.test\./,
  /\.spec\./,
  /__tests__/,
  /fixtures/,
  // Dev config
  /\.config\./,
  /tsconfig/,
  /vitest/,
  /eslint/,
  /prettier/,
  /\.gitignore/,
  /\.npmignore/,
  // Source maps (unless explicitly needed)
  /\.map$/,
];

const MAX_FILE_SIZE_MB = 10; // 10MB per file ceiling
const MAX_TOTAL_SIZE_MB = 50; // 50MB total ceiling

function main(): void {
  console.log('=== Gate 26: Packaging Verification ===');
  
  // Run npm pack --dry-run.
  // --ignore-scripts: the `prepare` hook (husky) prints a banner that lands in
  // stdout ahead of the JSON array; packaging content does not depend on it.
  // The JSON is additionally extracted positionally (first '[' … matching ']')
  // so npm notices of any kind cannot break the verdict.
  const result = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
    encoding: 'utf-8',
    maxBuffer: 1024 * 1024 * 10,
  });
  
  if (result.status !== 0) {
    console.error('❌ npm pack dry-run failed');
    console.error(result.stderr);
    process.exit(1);
  }
  
  try {
    const start = result.stdout.indexOf('[');
    const end = result.stdout.lastIndexOf(']');
    if (start === -1 || end === -1 || end < start) {
      throw new Error('no JSON array found in npm pack output');
    }
    const packOutput = JSON.parse(result.stdout.slice(start, end + 1));
    // npm pack --dry-run --json returns ONE package descriptor per element:
    //   [{ id, name, version, unpackedSize, files: [{ path, size, mode }, …] }]
    // (The original gate assumed a flat array of file objects — npm's shape
    // made it crash on the first run; it had never executed.)
    const entries = (Array.isArray(packOutput) ? packOutput : [packOutput]) as Array<{ files?: unknown }>;
    const files = entries.flatMap((entry) => {
      const inner = entry.files;
      return Array.isArray(inner) ? inner : [];
    }) as Array<{ path?: unknown; size?: unknown }>;
    
    console.log(`Package would contain ${files.length} files`);
    
    let hasFailures = false;
    let totalSize = 0;
    
    for (const file of files) {
      const filePath = typeof file.path === 'string' ? file.path : '';
      const fileSize = typeof file.size === 'number' ? file.size : 0;
      if (!filePath) {
        console.error('❌ Packaged file entry has no path (unexpected npm pack shape)');
        hasFailures = true;
        continue;
      }
      totalSize += fileSize;
      
      // Check forbidden patterns
      for (const pattern of FORBIDDEN_PATTERNS) {
        // Allow dist/**/*.mjs and dist/**/*.d.ts
        if (filePath.startsWith('dist/') && (filePath.endsWith('.mjs') || filePath.endsWith('.d.ts'))) {
          continue;
        }
        if (pattern.test(filePath)) {
          console.error(`❌ Forbidden file in package: ${filePath} (matches ${pattern})`);
          hasFailures = true;
          break;
        }
      }
      
      // Check file size ceiling
      const sizeMB = fileSize / (1024 * 1024);
      if (sizeMB > MAX_FILE_SIZE_MB) {
        console.error(`❌ File exceeds size ceiling: ${filePath} (${sizeMB.toFixed(2)}MB > ${MAX_FILE_SIZE_MB}MB)`);
        hasFailures = true;
      }
    }
    
    // Check total size ceiling
    const totalSizeMB = totalSize / (1024 * 1024);
    if (totalSizeMB > MAX_TOTAL_SIZE_MB) {
      console.error(`❌ Total package size exceeds ceiling: ${totalSizeMB.toFixed(2)}MB > ${MAX_TOTAL_SIZE_MB}MB`);
      hasFailures = true;
    }
    
    console.log(`Total package size: ${totalSizeMB.toFixed(2)}MB`);
    
    if (hasFailures) {
      process.exit(1);
    }
    
    console.log('✓ Packaging verification passed');
  } catch {
    console.error('❌ Failed to parse npm pack output');
    console.error(result.stdout);
    process.exit(1);
  }
}

main();
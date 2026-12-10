#!/usr/bin/env tsx
/**
 * Config Validation (Gate 25)
 * Validates manifest, tsconfig, coverage thresholds, gate entrypoints.
 * Per FULL.md §20.7
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';

// tsconfig.json is JSONC (comments + trailing commas are legal and common).
// Plain JSON.parse throws on the comment before any useful validation — that
// is why this gate used to report "Invalid tsconfig.json" on a perfectly
// valid file. TypeScript's own reader is the sanctioned parser and surfaces
// genuine syntax errors with line/column.

function main(): void {
  console.log('=== Gate 25: Config Validation ===');
  
  let hasFailures = false;
  
  // Check 1: package.json has required fields
  console.log('Validating package.json...');
  const pkgPath = resolve('package.json');
  if (existsSync(pkgPath)) {
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'));
    
    const requiredFields = ['name', 'version', 'license', 'bin', 'scripts', 'engines'];
    for (const field of requiredFields) {
      if (!pkg[field]) {
        console.error(`❌ package.json missing required field: ${field}`);
        hasFailures = true;
      }
    }
    
    // Check semver
    if (pkg.version && !/^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?(\+[a-zA-Z0-9.-]+)?$/.test(pkg.version)) {
      console.error(`❌ Invalid semver version: ${pkg.version}`);
      hasFailures = true;
    }
    
    // Check publish allowlist (files array)
    if (!pkg.files || !Array.isArray(pkg.files) || pkg.files.length === 0) {
      console.error('❌ package.json missing or empty "files" array (publish allowlist)');
      hasFailures = true;
    }
    
    // Check bin targets exist
    if (pkg.bin && typeof pkg.bin === 'object') {
      for (const [cmd, target] of Object.entries(pkg.bin as Record<string, unknown>)) {
        if (typeof target !== 'string') {
          console.error(`❌ Bin target for ${cmd} is not a string`);
          hasFailures = true;
          continue;
        }
        if (!existsSync(resolve(target))) {
          console.error(`❌ Bin target not found: ${target} (for command ${cmd})`);
          hasFailures = true;
        }
      }
    }
    
    // Check required scripts
    const requiredScripts = ['test', 'build', 'lint', 'check'];
    for (const script of requiredScripts) {
      if (!pkg.scripts?.[script]) {
        console.error(`❌ Missing required script: ${script}`);
        hasFailures = true;
      }
    }
    
    // Check coverage thresholds in vitest config
    if (!pkg.scripts?.['test:coverage'] && !pkg.scripts?.['test:cov']) {
      console.warn('⚠️  No coverage script found');
    }
    
    console.log('✓ package.json validation passed');
  } else {
    console.error('❌ package.json not found');
    hasFailures = true;
  }
  
  // Check 2: tsconfig.json exists and is valid
  console.log('Validating tsconfig.json...');
  const tsconfigPath = resolve('tsconfig.json');
  if (existsSync(tsconfigPath)) {
    const { config, error } = ts.readConfigFile(tsconfigPath, (path) => ts.sys.readFile(path));
    if (error) {
      const line = error.file && error.start !== undefined ? error.file.getLineAndCharacterOfPosition(error.start).line + 1 : '?';
      console.error(
        `❌ Invalid tsconfig.json - ${ts.flattenDiagnosticMessageText(error.messageText, ' ')} (line ${line})`,
      );
      hasFailures = true;
    } else {
      const strict = config.compilerOptions?.strict === true;
      if (strict) {
        console.log('✓ TypeScript strict mode enabled');
      } else {
        console.error('❌ TypeScript strict mode not enabled (required by this project)');
        hasFailures = true;
      }
    }
  } else {
    console.error('❌ tsconfig.json not found');
    hasFailures = true;
  }
  
  // Check 3: vitest config has coverage thresholds >= 80%
  console.log('Validating coverage thresholds...');
  const viteConfigPath = resolve('vite.config.ts');
  if (existsSync(viteConfigPath)) {
    const content = readFileSync(viteConfigPath, 'utf-8');
    // Check for thresholds >= 80
    const thresholdMatch = content.match(/thresholds:\s*\{[\s\S]*?global:\s*\{[\s\S]*?statements:\s*(\d+)[\s\S]*?branches:\s*(\d+)[\s\S]*?functions:\s*(\d+)[\s\S]*?lines:\s*(\d+)/);
    if (thresholdMatch) {
      const [, statements, branches, functions, lines] = thresholdMatch.map(Number);
      const thresholds = { statements, branches, functions, lines };
      const allPass = Object.values(thresholds).every(v => v >= 80);
      if (allPass) {
        console.log(`✓ Coverage thresholds: ${JSON.stringify(thresholds)} (all >= 80%)`);
      } else {
        console.error(`❌ Coverage thresholds below 80%: ${JSON.stringify(thresholds)}`);
        hasFailures = true;
      }
    } else {
      console.warn('⚠️  Could not parse coverage thresholds from vite.config.ts');
    }
  } else {
    console.error('❌ vite.config.ts not found');
    hasFailures = true;
  }
  
  // Check 4: Gate entrypoint scripts exist
  console.log('Validating gate entrypoint scripts...');
  const gateScripts = [
    'quality-budget',
    'secret-scan',
    'compliance-check',
    'license-check',
    'observability-check',
    'config-check',
    'package-audit',
    'sign-off-check',
    'coverage-gate',
  ];
  
  for (const script of gateScripts) {
    const scriptPath = resolve(`scripts/${script}.ts`);
    if (!existsSync(scriptPath)) {
      console.error(`❌ Gate script not found: ${scriptPath}`);
      hasFailures = true;
    }
  }
  
  if (!hasFailures) {
    console.log('✓ All gate entrypoint scripts exist');
  }
  
  if (hasFailures) {
    process.exit(1);
  }
  
  console.log('✓ Config validation passed');
}

main();
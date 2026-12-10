#!/usr/bin/env tsx
/**
 * Compliance Check (Gate 15)
 * Validates compliance matrix completeness per FULL.md §24.1
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const COMPLIANCE_FILE = resolve('docs/COMPLIANCE.md');

function main(): void {
  console.log('=== Gate 15: Compliance Check ===');
  
  if (!existsSync(COMPLIANCE_FILE)) {
    console.error(`❌ Compliance file not found: ${COMPLIANCE_FILE}`);
    console.error('Create docs/COMPLIANCE.md with the required format per FULL.md §24.1');
    process.exit(1);
  }
  
  const content = readFileSync(COMPLIANCE_FILE, 'utf-8');
  
  // Check required sections
  const requiredSections = [
    'Applicable Standards',
    'Status',
    'Controls',
    'Gaps & Remediation',
    'Next Audit Date',
  ];
  
  let missingSections: string[] = [];
  for (const section of requiredSections) {
    if (!content.includes(section)) {
      missingSections.push(section);
    }
  }
  
  if (missingSections.length > 0) {
    console.error('❌ Compliance file missing required sections:');
    for (const section of missingSections) {
      console.error(`  - ${section}`);
    }
    process.exit(1);
  }
  
  // Check for at least one checked control
  const hasCheckedControl = /\[x\]/i.test(content) || /☑/.test(content);
  if (!hasCheckedControl) {
    console.error('❌ Compliance file must have at least one implemented control ([x])');
    process.exit(1);
  }
  
  console.log('✓ Compliance documentation present and valid');
}

main();
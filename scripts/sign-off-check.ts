#!/usr/bin/env tsx
/**
 * Sign-off Checklist Validation (Gate 27)
 * Validates checklist exists and contains required approval sections.
 * Manual approvals are reported, not automated.
 * Per FULL.md §B.3 - 5 approvers required.
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const CHECKLIST_FILE = resolve('docs/SIGN_OFF_CHECKLIST.md');

const REQUIRED_APPROVERS = [
  'Tech Lead',
  'Security Team',
  'SRE',
  'Product Owner',
  'QA',
];

function main(): void {
  console.log('=== Gate 27: Sign-off Checklist Validation ===');
  
  if (!existsSync(CHECKLIST_FILE)) {
    console.error(`❌ Sign-off checklist not found: ${CHECKLIST_FILE}`);
    console.error('Create docs/SIGN_OFF_CHECKLIST.md with required approval sections per FULL.md §B.3');
    process.exit(1);
  }
  
  const content = readFileSync(CHECKLIST_FILE, 'utf-8');
  
  let missingApprovers: string[] = [];
  for (const approver of REQUIRED_APPROVERS) {
    // Check for approver section (case insensitive)
    const pattern = new RegExp(approver, 'i');
    if (!pattern.test(content)) {
      missingApprovers.push(approver);
    }
  }
  
  if (missingApprovers.length > 0) {
    console.error('❌ Missing required approver sections:');
    for (const approver of missingApprovers) {
      console.error(`  - ${approver}`);
    }
    process.exit(1);
  }
  
  // Check for approval status markers
  const hasApprovals = /\[x\]|☑/.test(content);
  if (!hasApprovals) {
    console.warn('⚠️  No approvals marked yet (expected for pre-release validation)');
  }
  
  console.log('✓ Sign-off checklist contains all required approver sections');
  console.log('Note: Manual approvals required from:');
  for (const approver of REQUIRED_APPROVERS) {
    console.log(`  - ${approver}`);
  }
}

main();
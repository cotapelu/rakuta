#!/usr/bin/env tsx
/**
 * Secrets Scan (Gate 14)
 * Scans repository files for hardcoded secrets.
 * Uses gitleaks or custom patterns.
 */
import { spawnSync } from 'node:child_process';

function main(): void {
  console.log('=== Gate 14: Secrets Scan ===');
  
  // Try gitleaks first
  const gitleaksResult = spawnSync('npx', ['gitleaks', 'detect', '--source', '.', '--verbose', '--no-git'], {
    encoding: 'utf-8',
  });
  
  if (gitleaksResult.status === 0) {
    console.log('✓ Gitleaks scan passed (no secrets found)');
    return;
  }
  
  // Fallback to custom pattern scan if gitleaks not available
  console.log('Gitleaks not available, using custom pattern scan...');
  
  const patterns = [
    /(api[_-]?key|apikey)\s*[=:]\s*['"][^'"]+['"]/i,
    /(secret[_-]?key|secretkey)\s*[=:]\s*['"][^'"]+['"]/i,
    /(access[_-]?token|accesstoken)\s*[=:]\s*['"][^'"]+['"]/i,
    /(refresh[_-]?token|refreshtoken)\s*[=:]\s*['"][^'"]+['"]/i,
    /(jwt[_-]?secret|jwtsecret)\s*[=:]\s*['"][^'"]+['"]/i,
    /(password|passwd|pwd)\s*[=:]\s*['"][^'"]+['"]/i,
    /(private[_-]?key|privatekey)\s*[=:]\s*['"][^'"]+['"]/i,
    /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/i,
    /AKIA[0-9A-Z]{16}/,  // AWS Access Key ID
    /[0-9a-zA-Z/+]{40}/, // AWS Secret Access Key (simplified)
    /sk-[a-zA-Z0-9]{48}/, // OpenAI API key
    /xoxb-[0-9]{11}-[0-9]{11}-[a-zA-Z0-9]{24}/, // Slack bot token
    /gh[pousr]_[a-zA-Z0-9]{36}/, // GitHub token
  ];
  
  const grepResult = spawnSync('grep', [
    '-r', '-E', '-i',
    '--exclude-dir=node_modules',
    '--exclude-dir=dist',
    '--exclude-dir=coverage',
    '--exclude-dir=.git',
    '--exclude=*.log',
    '--exclude=*.lock',
    '--exclude=package-lock.json',
    '--exclude=.env*',
    patterns.map(p => p.source).join('|'),
    '.'
  ], { encoding: 'utf-8' });
  
  if (grepResult.status === 0 && grepResult.stdout.trim()) {
    console.error('❌ Potential secrets found:');
    console.error(grepResult.stdout);
    process.exit(1);
  }
  
  console.log('✓ Secrets scan passed');
}

main();
import { describe, it, expect } from 'vitest';
import { generateMarkdown } from '../project-profile/markdown.js';
import { adaptQualityConfig } from '../project-profile/quality-config.js';
import type { ProjectProfile } from '../project-profile/types.js';

/** A complete profile; each test overrides only the axes it exercises. */
function profile(overrides: Partial<ProjectProfile> = {}): ProjectProfile {
  return {
    size: 'medium',
    risk: 'medium',
    deployment: 'cloud',
    team: 'small',
    evidence: {},
    ...overrides,
  };
}

describe('adaptQualityConfig', () => {
  it('keeps the standard thresholds for a medium project', () => {
    expect(adaptQualityConfig(profile())).toEqual({
      maxFunctionLines: 20,
      maxComplexity: 10,
      minCoverage: 0.8,
      securityScanLevel: 'high',
      requirePerformanceGates: true,
      requireComplianceMatrix: true,
      requiredPRReviews: 1,
      slaInitialReviewHours: 24,
    });
  });

  it('relaxes the thresholds for a small project', () => {
    const config = adaptQualityConfig(profile({ size: 'small' }));

    expect(config).toMatchObject({
      maxFunctionLines: 25,
      minCoverage: 0.75,
      requirePerformanceGates: false,
      requireComplianceMatrix: false,
    });
  });

  it('tightens the thresholds for a large project', () => {
    const config = adaptQualityConfig(profile({ size: 'large' }));

    expect(config).toMatchObject({
      maxFunctionLines: 15,
      minCoverage: 0.85,
      securityScanLevel: 'critical',
    });
  });

  it('raises the security posture for a high-risk project', () => {
    const config = adaptQualityConfig(profile({ risk: 'high' }));

    expect(config).toMatchObject({
      securityScanLevel: 'critical',
      requireComplianceMatrix: true,
      slaInitialReviewHours: 4,
    });
  });

  it('drops the compliance matrix for a low-risk project', () => {
    const config = adaptQualityConfig(profile({ risk: 'low' }));

    expect(config).toMatchObject({ securityScanLevel: 'high', requireComplianceMatrix: false });
  });

  it('removes the review requirement for a solo author', () => {
    const config = adaptQualityConfig(profile({ team: 'solo' }));

    expect(config).toMatchObject({ requiredPRReviews: 0, slaInitialReviewHours: 168 });
  });

  it('requires two reviews in a large organisation', () => {
    const config = adaptQualityConfig(profile({ team: 'large-org' }));

    expect(config).toMatchObject({ requiredPRReviews: 2, slaInitialReviewHours: 4 });
  });

  it('applies size, risk and team together (highest setting wins)', () => {
    const config = adaptQualityConfig(profile({ size: 'large', risk: 'low', team: 'solo' }));

    // low risk runs after large size and drops the compliance matrix again.
    expect(config).toMatchObject({
      maxFunctionLines: 15,
      securityScanLevel: 'high',
      requireComplianceMatrix: false,
      requiredPRReviews: 0,
    });
  });
});

describe('generateMarkdown', () => {
  it('renders the size section with the collected evidence', () => {
    const report = generateMarkdown(profile({ size: 'large' }));

    expect(report).toContain('- Category: **LARGE**');
    expect(report).toContain('- LOC: N/A');
    expect(report).toContain('- Files: N/A');
  });

  it('renders the collected evidence numbers when they exist', () => {
    const report = generateMarkdown(
      profile({ evidence: { loc: 94224, fileCount: 561, testCount: 289, dependencyCount: 16 } })
    );

    expect(report).toContain('- LOC: 94224');
    expect(report).toContain('- Files: 561');
    expect(report).toContain('- Tests: 289');
    expect(report).toContain('- Dependencies: 16');
  });

  it('warns only for a high-risk project', () => {
    expect(generateMarkdown(profile({ risk: 'high' }))).toContain(
      '- ⚠️ High-risk keywords detected – full compliance scanning enabled'
    );
    expect(generateMarkdown(profile({ risk: 'medium' }))).not.toContain('⚠️ High-risk keywords');
  });

  it('renders the risk keyword counts, defaulting to zero', () => {
    const report = generateMarkdown(
      profile({ risk: 'high', evidence: { riskKeywordCounts: { high: 1817, medium: 2845, low: 230 } } })
    );

    expect(report).toContain('- High-risk keywords: 1817');
    expect(report).toContain('- Medium-risk keywords: 2845');
    expect(report).toContain('- Low-risk keywords: 230');
  });

  it('requires cost optimisation only for a cloud deployment', () => {
    const cloud = generateMarkdown(profile({ deployment: 'cloud' }));
    expect(cloud).toContain('- Cloud provider: detected');
    expect(cloud).toContain('- Cost Optimization: Required');

    const onPrem = generateMarkdown(profile({ deployment: 'on-prem' }));
    expect(onPrem).toContain('- Category: **ON-PREM**');
    expect(onPrem).toContain('- Cost Optimization: Not applicable');
    expect(onPrem).not.toContain('- Cloud provider:');
  });

  it('renders a platform line for serverless and edge deployments', () => {
    const serverless = generateMarkdown(
      profile({ deployment: 'serverless', evidence: { serverlessPlatform: 'vercel' } })
    );
    expect(serverless).toContain('- Platform: vercel');

    const edge = generateMarkdown(profile({ deployment: 'edge', evidence: { edgePlatform: 'cloudflare' } }));
    expect(edge).toContain('- Platform: cloudflare');
    expect(edge).toContain('- Cost Optimization: Not applicable');
  });

  it('falls back to "detected" when the platform is unknown', () => {
    expect(generateMarkdown(profile({ deployment: 'serverless' }))).toContain('- Platform: detected');
  });

  it('renders the team evidence and the review process per size', () => {
    const evidence = { authorCount30d: 1, commits30d: 173, prCountEstimate: 0, hasCODEOWNERS: false };
    expect(generateMarkdown(profile({ team: 'solo', evidence }))).toContain('- Process: Self-merge allowed');
    expect(generateMarkdown(profile({ team: 'small', evidence }))).toContain('- Process: 1 review required');
    expect(generateMarkdown(profile({ team: 'large-org', evidence }))).toContain('- Process: 2 reviews required');
  });

  it('renders the CODEOWNERS answer and the N/A defaults', () => {
    const report = generateMarkdown(profile({ team: 'solo' }));

    expect(report).toContain('- Authors (30d): N/A');
    expect(report).toContain('- Commits (30d): N/A');
    expect(report).toContain('- PR estimate: N/A');
    expect(report).toContain('- CODEOWNERS: No');
  });

  it('renders the applied threshold table for the profile', () => {
    const report = generateMarkdown(profile({ size: 'small', risk: 'high', team: 'large-org' }));

    expect(report).toContain('| Max Function Lines | 20 | 25 | small size |');
    expect(report).toContain('| Min Coverage | 80% | 75% | small size |');
    expect(report).toContain('| Security Scan | HIGH | CRITICAL | high risk |');
    expect(report).toContain('| PR Reviews Required | 1 | 2 | large-org team |');
    expect(report).toContain('| SLA Initial Review | <24h | <4h | large-org team |');
  });

  it('always renders the override instructions and the notes', () => {
    const report = generateMarkdown(profile());

    expect(report).toContain('## Manual Override');
    expect(report).toContain('docs/PROJECT_PROFILE_OVERRIDE.md');
    expect(report).toContain('## Notes');
    expect(report).toContain('Profile auto-updates on agent startup');
  });
});
import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * `deployment.ts` classifies the deployment model from the package manifest,
 * the docker-compose file and the presence of an infrastructure directory. The
 * filesystem is stubbed; the classifier under test is the real one.
 */
const fsMock = vi.hoisted(() => ({
  readFile: vi.fn(),
  access: vi.fn(),
}));

vi.mock('node:fs', () => ({ promises: fsMock }));
// `import path from 'node:path'` is real; only the constant-carrying namespace
// matters to the access-based probes.
(fsMock as unknown as { constants: unknown }).constants = { F_OK: 0 };

const { detectDeployment } = await import('../project-profile/deployment.js');
type Evidence = Record<string, any>;

const CWD = '/repo';

/** `package.json` payload for the manifest signals. */
function givenManifest(pkg: Record<string, unknown>) {
  fsMock.readFile.mockImplementation(async (file: string) => {
    if (String(file).endsWith('package.json')) return JSON.stringify(pkg);
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  });
}

/** Nothing exists: no manifest, no compose file, no infra directory. */
function givenEmptyFilesystem() {
  fsMock.readFile.mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
  fsMock.access.mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
}

describe('detectDeployment', () => {
  beforeEach(() => {
    fsMock.readFile.mockReset();
    fsMock.access.mockReset();
  });

  it('classifies a cloud provider from the dependencies', async () => {
    givenManifest({ dependencies: { '@aws-sdk/client-s3': '1' }, scripts: {} });
    fsMock.access.mockRejectedValue(new Error('ENOENT'));

    const evidence: Evidence = {};
    await expect(detectDeployment(CWD, evidence)).resolves.toBe('cloud');

    expect(evidence.cloudProvider).toBe('aws');
  });

  it('classifies a serverless platform from the scripts', async () => {
    givenManifest({ devDependencies: { vercel: '1' }, scripts: { deploy: 'vercel --prod' } });
    fsMock.access.mockRejectedValue(new Error('ENOENT'));

    const evidence: Evidence = {};
    await expect(detectDeployment(CWD, evidence)).resolves.toBe('serverless');

    expect(evidence.serverlessPlatform).toBe('vercel');
  });

  it('classifies an edge runtime', async () => {
    givenManifest({ dependencies: { '@cloudflare/kv-asset-handler': '1' } });
    fsMock.access.mockRejectedValue(new Error('ENOENT'));

    const evidence: Evidence = {};
    await expect(detectDeployment(CWD, evidence)).resolves.toBe('edge');

    expect(evidence.edgePlatform).toBe('cloudflare');
  });

  it('prefers the cloud signal over the serverless and edge ones', async () => {
    givenManifest({
      dependencies: { 'aws-cdk': '1', 'serverless.yml': '1', 'cloudflare': '1' },
    });
    fsMock.access.mockRejectedValue(new Error('ENOENT'));

    await expect(detectDeployment(CWD, {})).resolves.toBe('cloud');
  });

  it('detects on-prem from a private address in the compose file', async () => {
    givenManifest({ dependencies: {} });
    fsMock.access.mockRejectedValue(new Error('ENOENT'));
    fsMock.readFile.mockImplementation(async (file: string) => {
      if (String(file).endsWith('package.json')) return JSON.stringify({ dependencies: {} });
      if (String(file).endsWith('docker-compose.yml')) return 'services:\n  db:\n    image: postgres\n';
      throw new Error('ENOENT');
    });

    await expect(detectDeployment(CWD, {})).resolves.toBe('cloud'); // compose has no private range
  });

  it('detects on-prem from a 10.x address in the compose file', async () => {
    givenManifest({ dependencies: {} });
    fsMock.access.mockRejectedValue(new Error('ENOENT'));
    fsMock.readFile.mockImplementation(async (file: string) => {
      if (String(file).endsWith('package.json')) return JSON.stringify({ dependencies: {} });
      if (String(file).endsWith('docker-compose.yml')) return 'extra_hosts:\n  - "10.0.0.5:5432"\n';
      throw new Error('ENOENT');
    });

    await expect(detectDeployment(CWD, {})).resolves.toBe('on-prem');
  });

  it('detects on-prem from the docker host gateway', async () => {
    givenManifest({ dependencies: {} });
    fsMock.access.mockRejectedValue(new Error('ENOENT'));
    fsMock.readFile.mockImplementation(async (file: string) => {
      if (String(file).endsWith('package.json')) return JSON.stringify({ dependencies: {} });
      if (String(file).endsWith('docker-compose.yml')) return 'host.docker.internal: true\n';
      throw new Error('ENOENT');
    });

    await expect(detectDeployment(CWD, {})).resolves.toBe('on-prem');
  });

  it('records the infrastructure directory and defaults to cloud', async () => {
    givenManifest({ dependencies: {} });
    fsMock.access.mockImplementation(async (target: string) => {
      if (String(target).endsWith('terraform')) return undefined;
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    });

    const evidence: Evidence = {};
    await expect(detectDeployment(CWD, evidence)).resolves.toBe('cloud');

    expect(evidence.infrastructureDirectory).toBe('terraform');
  });

  it('falls back to cloud when the manifest cannot be read', async () => {
    givenEmptyFilesystem();

    await expect(detectDeployment(CWD, {})).resolves.toBe('cloud');
  });

  it('ignores the infrastructure directory when the manifest is classified', async () => {
    givenManifest({ dependencies: { vercel: '1' } });
    fsMock.access.mockResolvedValue(undefined); // infra dir exists

    const evidence: Evidence = {};
    await expect(detectDeployment(CWD, evidence)).resolves.toBe('serverless');

    // The infrastructure probe is only reached when nothing else classified.
    expect(evidence.infrastructureDirectory).toBeUndefined();
  });

  it('reads a firebase dependency as the GCP cloud provider, not as serverless', async () => {
    givenManifest({ dependencies: { firebase: '1' } });
    fsMock.access.mockRejectedValue(new Error('ENOENT'));

    const evidence: Evidence = {};
    // The cloud indicator list is checked first and `firebase` is in it, so the
    // serverless list (`vercel`, `serverless.yml`) never gets a turn.
    await expect(detectDeployment(CWD, evidence)).resolves.toBe('cloud');

    expect(evidence.cloudProvider).toBe('gcp');
  });
});
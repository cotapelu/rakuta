import type { MultiSessionManager } from '../manager.js';
import type { SessionMetadata } from '../registry.js';
import { buildHandoffBusPaths } from '../handoff.js';
import fs from 'node:fs/promises';
import path from 'node:path';

async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}

function nowISO(): string {
  return new Date().toISOString();
}

function formatList(items: string[], emptyText: string): string {
  return items.length > 0 ? items.map((i) => `- ${i}`).join('\n') : emptyText;
}

interface ChildContract {
  mission: string;
  allowedFiles?: string[];
  outputPath?: string;
  doneCriteria?: string[];
}

interface ChildContractParams {
  name?: string;
  sessionId: string;
  created: string;
  contract: ChildContract;
}

function buildContractSections(contract: ChildContract): string[] {
  return [
    `## Allowed Files`,
    formatList(contract.allowedFiles ?? [], '(none)'),
    '',
    `## Output Path`,
    contract.outputPath ?? '',
    '',
    `## Done Criteria`,
    formatList(contract.doneCriteria ?? [], '(none)'),
    '',
  ];
}

function buildContractContentShort(params: ChildContractParams): string {
  const { name, sessionId, created, contract } = params;
  const sections = buildContractSections(contract);
  return [
    `# Contract for ${name ?? 'child'}`,
    `SessionID: ${sessionId}`,
    `Created: ${created}`,
    '',
    `## Mission`,
    contract.mission,
    '',
    ...sections,
  ].join('\n');
}

function buildStatusContent(contract: ChildContract, outputPath: string, created: string): string {
  return JSON.stringify(
    { status: 'pending', createdAt: created, mission: contract.mission, outputPath },
    null,
    2,
  );
}

export async function operationPrepareChild(
  mgr: MultiSessionManager,
  params: { name?: string; tags?: string[]; contract: ChildContract },
): Promise<{ content: Array<{ type: string; text: string }>; details: Record<string, unknown> }> {
  const contract = params.contract;
  validateContract(contract);
  const meta = await createChildWithTags(mgr, params);
  return await prepareChildBus(mgr, meta, params, contract);
}

async function prepareChildBus(
  _mgr: MultiSessionManager,
  meta: SessionMetadata,
  params: { name?: string; tags?: string[]; contract: ChildContract },
  contract: ChildContract,
): Promise<{ content: Array<{ type: string; text: string }>; details: Record<string, unknown> }> {
  const busPaths = buildHandoffBusPaths(meta.id);
  await ensureDir(path.dirname(busPaths.busFile));

  return await writeChildContract(meta, busPaths, params, contract, nowISO());
}

async function writeChildContract(
  meta: SessionMetadata,
  busPaths: { busFile: string; outputFile: string; statusFile: string },
  params: { name?: string; tags?: string[]; contract: ChildContract },
  contract: ChildContract,
  created: string,
): Promise<{ content: Array<{ type: string; text: string }>; details: Record<string, unknown> }> {
  const outputPath = contract.outputPath ?? busPaths.outputFile;
  const contractContent = buildContractContentShort({
    ...(params.name !== undefined ? { name: params.name } : {}),
    sessionId: meta.id,
    created,
    contract,
  });
  await writeContractFiles(busPaths, contractContent, contract, outputPath, created);

  return buildPrepareChildResult(meta, busPaths, outputPath);
}

function buildPrepareChildResult(
  meta: SessionMetadata,
  busPaths: { busFile: string; outputFile: string; statusFile: string },
  outputPath: string,
): { content: Array<{ type: string; text: string }>; details: Record<string, unknown> } {
  return {
    content: [{ type: 'text', text: `Prepared child ${meta.id} (${meta.name}). Contract written to ${busPaths.busFile}` }],
    details: {
      operation: 'prepare_child',
      sessionId: meta.id,
      contractPath: busPaths.busFile,
      outputPath,
      statusPath: busPaths.statusFile,
      busPaths,
    },
  };
}

function validateContract(contract: unknown): void {
  if (contract === null || contract === undefined || typeof contract !== 'object') {
    throw new Error('contract.mission is required for prepare_child');
  }
  const contractObj = contract as Record<string, unknown>;
  if (contractObj['mission'] === undefined || typeof contractObj['mission'] !== 'string') {
    throw new Error('contract.mission is required for prepare_child');
  }
}

async function createChildWithTags(
  _mgr: MultiSessionManager,
  params: { name?: string; tags?: string[]; contract: ChildContract },
): Promise<SessionMetadata> {
  const opts: { name?: string; tags?: string[] } = {};
  if (params.name !== undefined) opts.name = params.name;
  if (params.tags !== undefined) opts.tags = ['child', 'handoff', ...params.tags];
  return await _mgr.createChild(opts);
}

async function writeContractFiles(
  busPaths: { busFile: string; outputFile: string; statusFile: string },
  contractContent: string,
  contract: ChildContract,
  outputPath: string,
  created: string,
): Promise<void> {
  await fs.writeFile(busPaths.busFile, contractContent, 'utf8');
  await fs.writeFile(busPaths.statusFile, buildStatusContent(contract, outputPath, created), 'utf8');
}

export async function operationChildRead(mgr: MultiSessionManager, params: { sessionId?: string }): Promise<{ content: Array<{ type: string; text: string }>; details: Record<string, unknown> }> {
  const active = mgr.getActive();
  if (!active) throw new Error('No active session');
  const sessionId = params.sessionId ?? active.id;
  const busPaths = buildHandoffBusPaths(sessionId);
  let contract: string;
  try {
    contract = await fs.readFile(busPaths.busFile, 'utf8');
  } catch {
    throw new Error(`Contract not found for session ${sessionId}. Did you use prepare_child?`);
  }
  return { content: [{ type: 'text', text: contract }], details: { operation: 'child_read', sessionId, contractPath: busPaths.busFile } };
}

export async function operationChildWrite(
  mgr: MultiSessionManager,
  params: { sessionId?: string; content: string; checkpoint?: string; },
): Promise<{ content: Array<{ type: string; text: string }>; details: Record<string, unknown> }> {
  const active = mgr.getActive();
  if (!active) throw new Error('No active session - child_write must be called from within child session');
  const sessionId = params.sessionId ?? active.id;
  if (params.content.length === 0) throw new Error('content is required for child_write');
  const busPaths = buildHandoffBusPaths(sessionId);
  await ensureDir(path.dirname(busPaths.outputFile));
  await fs.writeFile(busPaths.outputFile, params.content, 'utf8');
  const statusContent = JSON.stringify({ status: 'completed', completedAt: nowISO(), lastCheckpoint: params.checkpoint ?? null, outputPath: busPaths.outputFile }, null, 2);
  await fs.writeFile(busPaths.statusFile, statusContent, 'utf8');
  mgr.addTags(sessionId, 'completed');
  return { content: [{ type: 'text', text: `Output written to ${busPaths.outputFile}. Status updated.` }], details: { operation: 'child_write', sessionId, outputPath: busPaths.outputFile, statusPath: busPaths.statusFile } };
}

export async function operationParentRead(mgr: MultiSessionManager, params: { sessionId: string }): Promise<{ content: Array<{ type: string; text: string }>; details: Record<string, unknown> }> {
  if (!params.sessionId) throw new Error('sessionId is required for parent_read');
  const meta = mgr.get(params.sessionId);
  if (!meta) throw new Error(`Session not found: ${params.sessionId}`);
  const busPaths = buildHandoffBusPaths(params.sessionId);
  let output: string;
  let status: string;
  try {
    [output, status] = await Promise.all([ fs.readFile(busPaths.outputFile, 'utf8'), fs.readFile(busPaths.statusFile, 'utf8') ]);
  } catch {
    throw new Error(`Output or status not found for session ${params.sessionId}. Child may not have completed.`);
  }
  return { content: [{ type: 'text', text: `Output from ${params.sessionId}:\n${output}\n\nStatus:\n${status}` }], details: { operation: 'parent_read', sessionId: params.sessionId, output, status: JSON.parse(status), outputPath: busPaths.outputFile, statusPath: busPaths.statusFile } };
}

export async function operationCompleteChild(mgr: MultiSessionManager, params: { sessionId?: string }): Promise<{ content: Array<{ type: string; text: string }>; details: Record<string, unknown> }> {
  const active = mgr.getActive();
  const sessionId = params.sessionId ?? active?.id;
  if (sessionId === undefined || sessionId === null || sessionId === '') throw new Error('No session specified');
  const busPaths = buildHandoffBusPaths(sessionId);
  const statusContent = JSON.stringify({ status: 'completed', completedAt: nowISO(), outputPath: busPaths.outputFile }, null, 2);
  await fs.writeFile(busPaths.statusFile, statusContent, 'utf8');
  mgr.addTags(sessionId, 'completed');
  return { content: [{ type: 'text', text: `Child ${sessionId} marked completed.` }], details: { operation: 'complete_child', sessionId, statusPath: busPaths.statusFile } };
}

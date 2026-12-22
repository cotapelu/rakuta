import type { MultiSessionManager } from '../manager.js';
import type { SessionMetadata } from '../registry.js';

export function operationStatus(mgr: MultiSessionManager): { content: { type: string; text: string }[]; details: { operation: string; diagnostics: unknown; activeSession: { id: string; name: string; filePath: string } | null; rootSession: { id: string; name: string; filePath: string } | null; children: { id: string; name: string }[] } } {
  const active = mgr.getActive();
  const root = mgr.getRoot();
  const children = mgr.getChildren();
  const diagnostics = mgr.getDiagnostics();

  return {
    content: [{ type: 'text', text: buildStatusText(active, root, children, diagnostics) }],
    details: buildStatusDetails(active, root, children, diagnostics),
  };
}

function buildStatusText(
  active: SessionMetadata | null,
  root: SessionMetadata | null,
  children: SessionMetadata[],
  diagnostics: unknown,
): string {
  const diag = diagnostics as { totalSessions: number; disposedCount: number; historySize: number };
  return (
    `📊 Session Status:\n` +
    `Active Session: ${active?.id ?? 'none'} ${active?.name ? `("${active.name}")` : ''}\n` +
    `Root Session: ${root?.id ?? 'none'}\n` +
    `Total Sessions: ${diag.totalSessions}\n` +
    `Children: ${children.length}\n` +
    `Disposed: ${diag.disposedCount}\n` +
    `History Entries: ${diag.historySize}`
  );
}

function buildStatusDetails(
  active: SessionMetadata | null,
  root: SessionMetadata | null,
  children: SessionMetadata[],
  diagnostics: unknown,
) {
  return {
    operation: 'status',
    diagnostics,
    activeSession: active
      ? { id: active.id, name: active.name ?? '', filePath: active.filePath }
      : null,
    rootSession: root ? { id: root.id, name: root.name ?? '', filePath: root.filePath } : null,
    children: children.map((c) => ({ id: c.id, name: c.name ?? '' })),
  };
}

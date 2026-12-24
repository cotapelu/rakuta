import type { MultiSessionManager } from '../manager.js';
import type { SessionMetadata, SessionTreeNode } from '../registry.js';
import { renderTree, countNodes } from '../utils.js';

export function operationTree(mgr: MultiSessionManager): { content: { type: string; text: string }[]; details: { operation: string; rootId: string | null; totalNodes: number } } {
  const tree = mgr.getTree();
  const rootInfo = mgr.getRoot();
  const lines = renderTree(tree.roots);

  return {
    content: [{ type: 'text', text: buildTreeText(rootInfo, lines) }],
    details: buildTreeDetails(rootInfo, tree),
  };
}

function buildTreeText(
  rootInfo: SessionMetadata | null,
  lines: string[],
): string {
  return (
    `🌳 Session Tree:\n` +
    (rootInfo !== null ? `Root: ${rootInfo.id} "${rootInfo.name ?? '(unnamed)'}"\n` : '') +
    lines.join('\n')
  );
}

function buildTreeDetails(
  rootInfo: SessionMetadata | null,
  tree: { roots: SessionTreeNode[] },
): { operation: string; rootId: string | null; totalNodes: number } {
  return {
    operation: 'tree',
    rootId: rootInfo?.id ?? null,
    totalNodes: tree.roots.reduce((acc, n) => acc + countNodes(n), 0),
  };
}

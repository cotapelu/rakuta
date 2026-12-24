import type { MultiSessionManager } from '../manager.js';
import type { SessionMetadata, SessionTreeNode } from '../registry.js';
import { renderTree, countNodes } from '../utils.js';

export function operationTree(mgr: MultiSessionManager): { content: { type: string; text: string }[]; details: { operation: string; rootId: string | null | undefined; totalNodes: number } } {
  const tree = mgr.getTree();
  const rootInfo = mgr.getRoot();
  const lines = renderTree(tree.roots);

  return {
    content: [{ type: 'text', text: buildTreeText(rootInfo, lines) }],
    details: buildTreeDetails(rootInfo, tree),
  };
}

function buildTreeText(
  rootInfo: SessionMetadata | null | undefined,
  lines: string[],
): string {
  return (
    `🌳 Session Tree:\n` +
    (rootInfo !== null && rootInfo !== undefined ? `Root: ${rootInfo.id} "${rootInfo.name ?? '(unnamed)'}"\n` : '') +
    lines.join('\n')
  );
}

function buildTreeDetails(
  rootInfo: SessionMetadata | null | undefined,
  tree: { roots: SessionTreeNode[] },
): { operation: string; rootId: string | null | undefined; totalNodes: number } {
  return {
    operation: 'tree',
    rootId: rootInfo?.id ?? undefined,
    totalNodes: tree.roots.reduce((acc, n) => acc + countNodes(n), 0),
  };
}

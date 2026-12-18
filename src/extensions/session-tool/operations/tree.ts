import type { MultiSessionManager } from '../manager.js';
import { renderTree, countNodes } from '../utils.js';

export function operationTree(mgr: MultiSessionManager) {
  const tree = mgr.getTree();
  const rootInfo = mgr.getRoot();
  const lines = renderTree(tree.roots);

  return {
    content: [{ type: 'text', text: buildTreeText(rootInfo, lines) }],
    details: buildTreeDetails(rootInfo, tree),
  };
}

function buildTreeText(
  rootInfo: import('../registry.js').SessionMetadata | null,
  lines: string[],
): string {
  return (
    `🌳 Session Tree:\n` +
    (rootInfo ? `Root: ${rootInfo.id} "${rootInfo.name ?? '(unnamed)'}"\n` : '') +
    lines.join('\n')
  );
}

function buildTreeDetails(
  rootInfo: import('../registry.js').SessionMetadata | null,
  tree: { roots: import('../registry.js').SessionTreeNode[] },
) {
  return {
    operation: 'tree',
    rootId: rootInfo?.id,
    totalNodes: tree.roots.reduce((acc, n) => acc + countNodes(n), 0),
  };
}

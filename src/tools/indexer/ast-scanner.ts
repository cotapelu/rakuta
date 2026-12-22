import { readFile, readdir } from 'fs/promises';
import { join, relative, extname } from 'path';
import * as ts from 'typescript';

const DEFAULT_LIMIT = 50;

export interface SymbolMatch {
  file: string;
  name: string;
  kind: string;
  line: number;
  column: number;
}

/** Get kind string for a TS node */
function getSymbolKind(node: ts.Node): string | null {
  const kind = node.kind;
  if (kind === ts.SyntaxKind.FunctionDeclaration) return 'function';
  if (kind === ts.SyntaxKind.ClassDeclaration) return 'class';
  if (kind === ts.SyntaxKind.InterfaceDeclaration) return 'interface';
  if (kind === ts.SyntaxKind.MethodDeclaration) return 'method';
  if (kind === ts.SyntaxKind.Constructor) return 'constructor';
  if (kind === ts.SyntaxKind.TypeAliasDeclaration) return 'type';
  if (kind === ts.SyntaxKind.VariableDeclaration) return 'variable';
  return null;
}

/** Get symbol name from node */
function getSymbolName(node: ts.Node): string | null {
  if (ts.isVariableDeclaration(node)) {
    return (node.name as ts.Identifier).text;
  }
  // Constructors don't have a name property; they are identified by the 'constructor' keyword
  if (node.kind === ts.SyntaxKind.Constructor) {
    return 'constructor';
  }
  const named = node as { name?: { getText?: () => string; text?: string } };
  if (named.name) {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- name nullish fallback intentional
    return named.name.getText?.() ?? named.name.text ?? null;
  }
  return null;
}

/** Does this node match the kind and query filters? Its kind and name, or null. */
function matchSymbol(
  node: ts.Node,
  options: { query?: string; kind?: string },
): { name: string; kind: string } | null {
  const kind = getSymbolKind(node);
  if (!kind || (options.kind !== 'all' && kind !== options.kind)) return null;
  const name = getSymbolName(node);
  if (!name) return null;
  const lowerQuery = options.query?.toLowerCase();
  if (lowerQuery && !name.toLowerCase().includes(lowerQuery)) return null;
  return { name, kind };
}

function isWalkLimitReached(results: SymbolMatch[], limit: number): boolean {
  return results.length >= limit;
}

function buildMatchResult(
  match: { name: string; kind: string },
  node: ts.Node,
  sourceFile: ts.SourceFile,
  cwd: string,
): { file: string; name: string; kind: string; line: number; column: number } {
  const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getFullStart());
  return {
    file: relative(cwd, sourceFile.fileName),
    name: match.name,
    kind: match.kind,
    line: line + 1,
    column: character + 1,
  };
}

function processChildNodes(
  node: ts.Node,
  sourceFile: ts.SourceFile,
  cwd: string,
  results: SymbolMatch[],
  options: { query?: string; kind?: string; limit: number },
): void {
  ts.forEachChild(node, child => walk(child, sourceFile, cwd, results, options));
}

/** Walk AST recursively and collect matches */
function walk(
  node: ts.Node,
  sourceFile: ts.SourceFile,
  cwd: string,
  results: SymbolMatch[],
  options: { query?: string; kind?: string; limit: number }
) {
  if (isWalkLimitReached(results, options.limit)) return;

  const match = matchSymbol(node, options);
  if (match) {
    results.push(buildMatchResult(match, node, sourceFile, cwd));
  }
  processChildNodes(node, sourceFile, cwd, results, options);
}

/** Directories that hold no first-party source and dominate the walk. */
const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage', '.tmp']);

/**
 * Recursively collect .ts files.
 *
 * `node_modules`, build output and VCS metadata are skipped: upstream walks
 * into them too, which makes a single query take seconds and return hits from
 * dependency sources the caller cannot edit. A dot-directory prefix is skipped
 * for the same reason (`.piclaw`, `.vitest`, ...).
 */
async function collectTsFiles(dir: string): Promise<string[]> {
  const files: string[] = [];
  async function walkDir(current: string) {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        await walkDir(full);
      } else if (entry.isFile() && extname(full) === '.ts') {
        files.push(full);
      }
    }
  }
  await walkDir(dir);
  return files;
}

/** Scan helper (Batch 44) */
async function scanFiles(
  files: string[],
  cwd: string,
  kind: string,
  limit: number,
  matches: SymbolMatch[],
  query?: string
): Promise<void> {
  for (const file of files) {
    if (matches.length >= limit) break;
    try {
      const sourceText = await readFile(file, 'utf-8');
      const sourceFile = ts.createSourceFile(relative(cwd, file), sourceText, ts.ScriptTarget.Latest, true);
      const walkOptions: { query?: string; kind?: string; limit: number } = { kind, limit };
      if (query !== undefined) walkOptions.query = query;
      walk(sourceFile, sourceFile, cwd, matches, walkOptions);
    } catch {
      // ignore files that can't be read or parsed
    }
  }
}

/** Main scan function */
export async function scanCodebase(
  cwd: string,
  options: {
    query?: string;
    kind?: string;
    filePattern?: string;
    limit?: number;
  } = {}
): Promise<{ matches: SymbolMatch[] }> {
  const { kind = 'all', limit = DEFAULT_LIMIT, query } = options;
  let files: string[];
  try {
    files = await collectTsFiles(cwd);
  } catch {
    return { matches: [] };
  }
  const matches: SymbolMatch[] = [];
  await scanFiles(files, cwd, kind, limit, matches, query);
  return { matches: matches.slice(0, limit) };
}

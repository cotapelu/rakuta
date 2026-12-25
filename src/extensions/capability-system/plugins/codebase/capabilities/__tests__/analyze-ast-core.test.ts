/**
 * analyze-ast-core tests — coverage for AST walker and symbol dedup helpers
 * (was ~73% statements / ~50% functions).
 */

import { describe, it, expect } from 'vitest';
import { walk, addSymbol, type AnalysisResult, type SymbolDef } from '../analyze-ast-core.js';

describe('walk', () => {
  it('calls visitor on root node', () => {
    const visited: string[] = [];
    walk({ type: 'Program', body: [] }, (node) => visited.push(node.type));
    expect(visited).toEqual(['Program']);
  });

  it('walks into nested objects', () => {
    const visited: string[] = [];
    walk(
      {
        type: 'Program',
        body: [{ type: 'ExpressionStatement', expression: { type: 'Identifier', name: 'x' } }],
      },
      (node) => visited.push(node.type),
    );
    expect(visited).toEqual(['Program', 'ExpressionStatement', 'Identifier']);
  });

  it('walks into arrays of nodes', () => {
    const visited: string[] = [];
    walk(
      {
        type: 'Program',
        body: [
          { type: 'Identifier', name: 'a' },
          { type: 'Identifier', name: 'b' },
        ],
      },
      (node) => visited.push(node.type),
    );
    expect(visited).toEqual(['Program', 'Identifier', 'Identifier']);
  });

  it('passes parent to visitor', () => {
    const parents: string[] = [];
    walk(
      {
        type: 'Program',
        body: [{ type: 'Identifier', name: 'x' }],
      },
      (node, parent) => {
        if (node.type === 'Identifier') {
          parents.push(parent?.type ?? 'root');
        }
      },
    );
    expect(parents).toEqual(['Program']);
  });

  it('skips null and non-object values', () => {
    const visited: string[] = [];
    walk(
      { type: 'Program', body: null, name: 'string', count: 42 },
      (node) => visited.push(node.type),
    );
    expect(visited).toEqual(['Program']);
  });

  it('does not crash on empty object', () => {
    const visited: (string | undefined)[] = [];
    walk({}, (node) => visited.push(node.type));
    expect(visited).toEqual([undefined]);
  });
});

describe('addSymbol', () => {
  it('adds a new symbol to result', () => {
    const result: AnalysisResult = {
      file: 'src/foo.ts',
      exists: true,
      language: 'ts',
      lines: 10,
      imports: [],
      exports: [],
      symbols: [],
    };
    const symbol: SymbolDef = { name: 'foo', kind: 'function', line: 3 };
    addSymbol(result, symbol);
    expect(result.symbols).toEqual([symbol]);
  });

  it('does not add duplicate symbol', () => {
    const result: AnalysisResult = {
      file: 'src/foo.ts',
      exists: true,
      language: 'ts',
      lines: 10,
      imports: [],
      exports: [],
      symbols: [{ name: 'foo', kind: 'function', line: 3 }],
    };
    const symbol: SymbolDef = { name: 'foo', kind: 'function', line: 3 };
    addSymbol(result, symbol);
    expect(result.symbols).toHaveLength(1);
  });

  it('adds same name with different kind', () => {
    const result: AnalysisResult = {
      file: 'src/foo.ts',
      exists: true,
      language: 'ts',
      lines: 10,
      imports: [],
      exports: [],
      symbols: [{ name: 'foo', kind: 'function', line: 3 }],
    };
    addSymbol(result, { name: 'foo', kind: 'class', line: 3 });
    expect(result.symbols).toHaveLength(2);
  });

  it('adds same kind with different line', () => {
    const result: AnalysisResult = {
      file: 'src/foo.ts',
      exists: true,
      language: 'ts',
      lines: 10,
      imports: [],
      exports: [],
      symbols: [{ name: 'foo', kind: 'function', line: 3 }],
    };
    addSymbol(result, { name: 'foo', kind: 'function', line: 7 });
    expect(result.symbols).toHaveLength(2);
  });
});

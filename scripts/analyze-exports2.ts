import * as ts from "typescript";
import * as path from "path";

/**
 * Script: phân tích types.ts để xác định export nào là type, value, hoặc both.
 * Dùng TypeScript Compiler API với chương trình đầy đủ từ tsconfig.
 */

const SOURCE_FILE = path.resolve("src/types.ts");
const TS_CONFIG = path.resolve("tsconfig.json");

// Read tsconfig properly
const configResult = ts.readConfigFile(TS_CONFIG, ts.sys.readFile);
if ("error" in configResult) {
  console.error("Failed to read tsconfig:", configResult.error);
  process.exit(1);
}
const parsed = ts.parseJsonConfigFileContent(
  configResult.config,
  ts.sys,
  path.dirname(TS_CONFIG)
);

const options: ts.CompilerOptions = {
  ...parsed.options,
  noEmit: true,
};

// Create full program with all root files
const program = ts.createProgram(parsed.fileNames, options);
const checker = program.getTypeChecker();
const sourceFile = program.getSourceFile(SOURCE_FILE);
if (!sourceFile) {
  console.error("Cannot find source file in program");
  process.exit(1);
}

interface ExportInfo {
  name: string;
  isType: boolean;
  isValue: boolean;
  moduleSpecifier: string;
  line: number;
}

const exports: ExportInfo[] = [];

function visit(node: ts.Node) {
  if (ts.isExportDeclaration(node)) {
    const moduleSpecifier = node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : undefined;
    if (!moduleSpecifier || !node.exportClause) return;
    if (!ts.isNamedExports(node.exportClause)) return;

    for (const elem of node.exportClause.elements) {
      const name = elem.name.text;

      // For re-exports, resolve the symbol in the external module
      const symbol = checker.getSymbolAtLocation(elem.name);
      let isType = false;
      let isValue = false;

      if (symbol) {
        const flags = symbol.getFlags();
        // Type-only
        if (flags & ts.SymbolFlags.Type) isType = true;
        if (flags & ts.SymbolFlags.Interface) isType = true;
        if (flags & ts.SymbolFlags.TypeAlias) isType = true;
        if (flags & ts.SymbolFlags.Enum) isType = true;
        // Value
        if (flags & ts.SymbolFlags.Value) isValue = true;
        if (flags & ts.SymbolFlags.Function) isValue = true;
        if (flags & ts.SymbolFlags.Class) isValue = true;
        if (flags & ts.SymbolFlags.Method) isValue = true;
        if (flags & ts.SymbolFlags.Variable) isValue = true;
        if (flags & ts.SymbolFlags.EnumMember) isValue = true;
        // Class is both type and value
        if (flags & ts.SymbolFlags.Class) {
          isType = true;
        }
      }

      // If symbol not found directly, try resolving via the module
      if (!symbol) {
        // Try to resolve the external module and find the export
        const moduleSpecifier = node.moduleSpecifier;
        if (moduleSpecifier && ts.isStringLiteral(moduleSpecifier)) {
          const moduleSymbol = checker.getSymbolAtLocation(moduleSpecifier);
          if (moduleSymbol) {
            const exportsSymbol = checker.getExportsOfModule(moduleSymbol);
            const found = exportsSymbol.find((s) => s.name === name);
            if (found) {
              const flags = found.getFlags();
              if (flags & ts.SymbolFlags.Type) isType = true;
              if (flags & ts.SymbolFlags.Interface) isType = true;
              if (flags & ts.SymbolFlags.TypeAlias) isType = true;
              if (flags & ts.SymbolFlags.Enum) isType = true;
              if (flags & ts.SymbolFlags.Value) isValue = true;
              if (flags & ts.SymbolFlags.Function) isValue = true;
              if (flags & ts.SymbolFlags.Class) isValue = true;
              if (flags & ts.SymbolFlags.Method) isValue = true;
              if (flags & ts.SymbolFlags.Variable) isValue = true;
              if (flags & ts.SymbolFlags.EnumMember) isValue = true;
              if (flags & ts.SymbolFlags.Class) {
                isType = true;
              }
            }
          }
        }
      }

      exports.push({
        name,
        isType,
        isValue,
        moduleSpecifier,
        line: sourceFile
          ? sourceFile.getLineAndCharacterOfPosition(elem.name.getStart(sourceFile)).line + 1
          : 0,
      });
    }
  }
  ts.forEachChild(node, visit);
}

if (sourceFile) {
  visit(sourceFile);
}

// Group by module specifier + line
const blocks: Map<string, ExportInfo[]> = new Map();
for (const exp of exports) {
  const key = `${exp.moduleSpecifier}|${exp.line}`;
  const existing = blocks.get(key);
  if (existing) {
    existing.push(exp);
  } else {
    blocks.set(key, [exp]);
  }
}

console.log("=== BLOCKS WITH TYPE-ONLY EXPORTS (need export type) ===\n");
for (const [key, block] of blocks) {
  const parts = key.split("|");
  const moduleSpec = parts[0];
  const line = parts[1];
  const typeOnly = block.filter((e) => e.isType && !e.isValue).map((e) => e.name);
  const valueOnly = block.filter((e) => e.isValue && !e.isType).map((e) => e.name);
  const both = block.filter((e) => e.isType && e.isValue).map((e) => e.name);

  if (typeOnly.length > 0) {
    console.log(`--- ${moduleSpec} (line ${line}) ---`);
    if (typeOnly.length) console.log(`  TYPE-ONLY: ${typeOnly.join(", ")}`);
    if (valueOnly.length) console.log(`  VALUE-ONLY: ${valueOnly.join(", ")}`);
    if (both.length) console.log(`  BOTH: ${both.join(", ")}`);
    console.log("");
  }
}

console.log("=== BLOCKS NEEDING SPLIT (mixed type+value) ===\n");
for (const [key, block] of blocks) {
  const parts = key.split("|");
  const moduleSpec = parts[0];
  const line = parts[1];
  const typeOnly = block.filter((e) => e.isType && !e.isValue);
  const valueOnly = block.filter((e) => e.isValue && !e.isType);
  if (typeOnly.length > 0 && valueOnly.length > 0) {
    console.log(`${moduleSpec} (line ${line}):`);
    console.log(`  export type { ${typeOnly.map((e) => e.name).join(", ")} }`);
    console.log(`  export { ${valueOnly.map((e) => e.name).join(", ")} }`);
    console.log("");
  }
}

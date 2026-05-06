/**
 * AST-based parser for TypeScript, JavaScript, and Python.
 *
 * Uses the TypeScript Compiler API (pure JS) for TS/JS files, and
 * a regex-based scanner for Python — both avoiding native compilation.
 */

import ts from 'typescript';
import * as fs from 'node:fs';
import * as nodePath from 'node:path';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type Language = 'typescript' | 'javascript' | 'python';

export interface ImportEdge {
  source: string;
  target: string;
  symbols: string[];
}

export interface ParsedFile {
  filePath: string;
  language: Language;
  imports: ImportEdge[];
  exports: string[];
  functions: string[];
  classes: string[];
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build']);

const EXTENSION_TO_LANGUAGE: Record<string, Language> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.js': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.jsx': 'javascript',
  '.py': 'python',
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function detectLanguage(filePath: string): Language | null {
  const ext = nodePath.extname(filePath).toLowerCase();
  return EXTENSION_TO_LANGUAGE[ext] ?? null;
}

function shouldSkip(filePath: string): boolean {
  return filePath.split(/[\\/]/).some((part) => SKIP_DIRS.has(part));
}

function resolveImport(importPath: string, sourceDir: string): string {
  if (!importPath.startsWith('.')) return importPath;
  return nodePath.resolve(sourceDir, importPath);
}

function hasExportModifier(node: ts.Node): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  );
}

// ---------------------------------------------------------------------------
// TypeScript / JavaScript parsing via TS Compiler API
// ---------------------------------------------------------------------------

function parseTSJS(source: string, filePath: string): Omit<ParsedFile, 'language'> {
  const sourceDir = nodePath.dirname(filePath);

  const sf = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.ESNext,
    /* setParentNodes */ true,
    filePath.endsWith('.tsx') || filePath.endsWith('.jsx')
      ? ts.ScriptKind.TSX
      : ts.ScriptKind.TS,
  );

  const imports: ImportEdge[] = [];
  const exports: string[] = [];
  const functions: string[] = [];
  const classes: string[] = [];

  function visit(node: ts.Node): void {
    // --- Static ES6 imports ---
    if (ts.isImportDeclaration(node)) {
      const specifier = node.moduleSpecifier;
      if (ts.isStringLiteral(specifier)) {
        const target = resolveImport(specifier.text, sourceDir);
        const symbols: string[] = [];

        const clause = node.importClause;
        if (clause) {
          // default import
          if (clause.name) symbols.push(clause.name.text);

          const bindings = clause.namedBindings;
          if (bindings) {
            if (ts.isNamedImports(bindings)) {
              // { a, b as c }
              for (const el of bindings.elements) symbols.push(el.name.text);
            } else if (ts.isNamespaceImport(bindings)) {
              // * as ns
              symbols.push(`* as ${bindings.name.text}`);
            }
          }
        }

        imports.push({ source: filePath, target, symbols });
      }
      return; // don't recurse into imports
    }

    // --- require() / dynamic import() ---
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      const isRequire = ts.isIdentifier(expr) && expr.text === 'require';
      const isDynamicImport = expr.kind === ts.SyntaxKind.ImportKeyword;

      if ((isRequire || isDynamicImport) && node.arguments.length > 0) {
        const arg = node.arguments[0];
        if (ts.isStringLiteral(arg)) {
          imports.push({
            source: filePath,
            target: resolveImport(arg.text, sourceDir),
            symbols: [],
          });
        }
      }
    }

    // --- Export declarations ---
    if (ts.isExportDeclaration(node)) {
      if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const el of node.exportClause.elements) exports.push(el.name.text);
      }
      // `export * from` — no named symbols to record
      return;
    }

    // --- export default ---
    if (
      node.kind === ts.SyntaxKind.ExportAssignment ||
      (ts.canHaveModifiers(node) &&
        (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.DefaultKeyword) &&
        hasExportModifier(node))
    ) {
      exports.push('default');
    }

    // --- Function declarations ---
    if (ts.isFunctionDeclaration(node)) {
      if (node.name) {
        functions.push(node.name.text);
        if (hasExportModifier(node)) exports.push(node.name.text);
      } else if (hasExportModifier(node)) {
        exports.push('default');
      }
    }

    // --- Class declarations ---
    if (ts.isClassDeclaration(node)) {
      if (node.name) {
        classes.push(node.name.text);
        if (hasExportModifier(node)) exports.push(node.name.text);
      } else if (hasExportModifier(node)) {
        exports.push('default');
      }
    }

    // --- Variable statements (export const / let / var) ---
    if (ts.isVariableStatement(node) && hasExportModifier(node)) {
      for (const decl of node.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) exports.push(decl.name.text);
      }
    }

    // --- Method definitions inside classes ---
    if (ts.isMethodDeclaration(node) && ts.isIdentifier(node.name)) {
      functions.push(node.name.text);
    }

    ts.forEachChild(node, visit);
  }

  ts.forEachChild(sf, visit);

  return {
    filePath,
    imports,
    exports: [...new Set(exports)],
    functions: [...new Set(functions)],
    classes: [...new Set(classes)],
  };
}

// ---------------------------------------------------------------------------
// Python parsing via regex
// ---------------------------------------------------------------------------

const PY_IMPORT_RE = /^import\s+([\w.,\s]+?)(?:\s+as\s+\w+)?\s*$/;
const PY_FROM_IMPORT_RE = /^from\s+(\.*)(\S*)\s+import\s+(.+)$/;
const PY_FUNC_RE = /^def\s+(\w+)\s*\(/;
const PY_CLASS_RE = /^class\s+(\w+)\s*[:(]/;
const PY_ALL_RE = /__all__\s*=\s*\[([^\]]*)\]/s;

function parsePython(source: string, filePath: string): Omit<ParsedFile, 'language'> {
  const sourceDir = nodePath.dirname(filePath);
  const imports: ImportEdge[] = [];
  const functions: string[] = [];
  const classes: string[] = [];

  const lines = source.split('\n');
  for (const rawLine of lines) {
    const line = rawLine.trim();

    const importMatch = PY_IMPORT_RE.exec(line);
    if (importMatch) {
      for (const part of importMatch[1].split(',')) {
        const module = part.trim().split(/\s+/)[0];
        if (module) {
          imports.push({
            source: filePath,
            target: resolveImport(module.replace(/\./g, '/'), sourceDir),
            symbols: [],
          });
        }
      }
      continue;
    }

    const fromMatch = PY_FROM_IMPORT_RE.exec(line);
    if (fromMatch) {
      const dots = fromMatch[1]; // leading dots
      const module = fromMatch[2]; // module name (may be empty for `from . import ...`)
      const symbolsPart = fromMatch[3].trim();

      const moduleNoWildcard = module.replace(/\./g, '/');
      const relativePath = dots + moduleNoWildcard || '.';
      const target = resolveImport(
        dots.length > 0 ? relativePath : moduleNoWildcard,
        sourceDir,
      );

      let symbols: string[] = [];
      if (symbolsPart !== '*') {
        symbols = symbolsPart.split(',').map((s) => s.trim().split(/\s+/)[0]).filter(Boolean);
      }

      imports.push({ source: filePath, target, symbols });
      continue;
    }

    const funcMatch = PY_FUNC_RE.exec(line);
    if (funcMatch) {
      functions.push(funcMatch[1]);
      continue;
    }

    const classMatch = PY_CLASS_RE.exec(line);
    if (classMatch) {
      classes.push(classMatch[1]);
    }
  }

  // Determine exports
  let exportedNames: string[] = [];
  const allMatch = PY_ALL_RE.exec(source);
  if (allMatch) {
    exportedNames = (allMatch[1].match(/['"]([^'"]+)['"]/g) ?? []).map((s) => s.slice(1, -1));
  } else {
    exportedNames = [...functions, ...classes].filter((n) => !n.startsWith('_'));
  }

  return {
    filePath,
    imports,
    exports: [...new Set(exportedNames)],
    functions: [...new Set(functions)],
    classes: [...new Set(classes)],
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function parseFile(filePath: string): ParsedFile {
  if (shouldSkip(filePath)) throw new Error(`Skipping excluded path: ${filePath}`);

  const lang = detectLanguage(filePath);
  if (!lang) throw new Error(`Unsupported file type: ${filePath}`);

  const content = fs.readFileSync(filePath, 'utf-8');
  return parseSource(content, filePath);
}

/**
 * Parse source text directly without reading from disk.
 * The filePath is used for language detection and resolving relative imports.
 */
export function parseSource(source: string, filePath: string): ParsedFile {
  const lang = detectLanguage(filePath);
  if (!lang) throw new Error(`Unsupported file type: ${filePath}`);

  const partial = lang === 'python' ? parsePython(source, filePath) : parseTSJS(source, filePath);
  return { ...partial, language: lang };
}

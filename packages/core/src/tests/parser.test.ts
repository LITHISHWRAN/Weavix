import { describe, it, expect } from 'vitest';
import { parseSource } from '../ast/parser.js';

// ---------------------------------------------------------------------------
// TypeScript
// ---------------------------------------------------------------------------

describe('parseSource – TypeScript', () => {
  it('extracts named imports', () => {
    const src = `import { readFile, writeFile } from 'node:fs/promises';`;
    const result = parseSource(src, '/project/src/util.ts');
    expect(result.language).toBe('typescript');
    expect(result.imports).toHaveLength(1);
    expect(result.imports[0].target).toBe('node:fs/promises');
    expect(result.imports[0].symbols).toEqual(['readFile', 'writeFile']);
  });

  it('extracts default import', () => {
    const src = `import path from 'node:path';`;
    const result = parseSource(src, '/project/src/util.ts');
    expect(result.imports[0].symbols).toContain('path');
  });

  it('resolves relative import to absolute path', () => {
    const src = `import { foo } from './helpers';`;
    const result = parseSource(src, '/project/src/index.ts');
    expect(result.imports[0].target).toMatch(/helpers$/);
  });

  it('extracts namespace import', () => {
    const src = `import * as fs from 'node:fs';`;
    const result = parseSource(src, '/project/src/util.ts');
    expect(result.imports[0].symbols).toContain('* as fs');
  });

  it('extracts require() calls', () => {
    const src = `const db = require('better-sqlite3');`;
    const result = parseSource(src, '/project/src/db.ts');
    expect(result.imports.some((e) => e.target === 'better-sqlite3')).toBe(true);
  });

  it('extracts exported function names', () => {
    const src = `
      export function greet(name: string): string { return name; }
      export const PI = 3.14;
    `;
    const result = parseSource(src, '/project/src/util.ts');
    expect(result.exports).toContain('greet');
  });

  it('extracts exported class names', () => {
    const src = `export class MyService { run() {} }`;
    const result = parseSource(src, '/project/src/service.ts');
    expect(result.exports).toContain('MyService');
    expect(result.classes).toContain('MyService');
  });

  it('extracts function declarations', () => {
    const src = `
      function alpha() {}
      function beta() {}
    `;
    const result = parseSource(src, '/project/src/fns.ts');
    expect(result.functions).toContain('alpha');
    expect(result.functions).toContain('beta');
  });

  it('returns empty arrays for empty file', () => {
    const result = parseSource('', '/project/src/empty.ts');
    expect(result.imports).toHaveLength(0);
    expect(result.exports).toHaveLength(0);
    expect(result.functions).toHaveLength(0);
    expect(result.classes).toHaveLength(0);
  });

  it('extracts export default', () => {
    const src = `export default function main() {}`;
    const result = parseSource(src, '/project/src/main.ts');
    expect(result.exports).toContain('default');
  });

  it('extracts re-exports via export clause', () => {
    const src = `export { alpha, beta } from './util';`;
    const result = parseSource(src, '/project/src/barrel.ts');
    expect(result.exports).toContain('alpha');
    expect(result.exports).toContain('beta');
  });
});

// ---------------------------------------------------------------------------
// JavaScript
// ---------------------------------------------------------------------------

describe('parseSource – JavaScript', () => {
  it('parses JS imports', () => {
    const src = `import { useState } from 'react';`;
    const result = parseSource(src, '/project/app.js');
    expect(result.language).toBe('javascript');
    expect(result.imports[0].target).toBe('react');
    expect(result.imports[0].symbols).toContain('useState');
  });
});

// ---------------------------------------------------------------------------
// Python
// ---------------------------------------------------------------------------

describe('parseSource – Python', () => {
  it('extracts import statement', () => {
    const src = `import os\nimport sys`;
    const result = parseSource(src, '/project/main.py');
    expect(result.language).toBe('python');
    const targets = result.imports.map((e) => e.target);
    expect(targets.some((t) => t.includes('os'))).toBe(true);
    expect(targets.some((t) => t.includes('sys'))).toBe(true);
  });

  it('extracts from-import with symbols', () => {
    const src = `from pathlib import Path, PurePath`;
    const result = parseSource(src, '/project/util.py');
    expect(result.imports[0].symbols).toContain('Path');
    expect(result.imports[0].symbols).toContain('PurePath');
  });

  it('extracts class definitions', () => {
    const src = `
class Animal:
    pass

class Dog(Animal):
    pass
`;
    const result = parseSource(src, '/project/animals.py');
    expect(result.classes).toContain('Animal');
    expect(result.classes).toContain('Dog');
  });

  it('extracts function definitions', () => {
    const src = `
def greet(name):
    return name

def farewell():
    pass
`;
    const result = parseSource(src, '/project/greet.py');
    expect(result.functions).toContain('greet');
    expect(result.functions).toContain('farewell');
  });

  it('uses __all__ for exports when present', () => {
    const src = `
__all__ = ['greet', 'farewell']

def greet(): pass
def _private(): pass
`;
    const result = parseSource(src, '/project/api.py');
    expect(result.exports).toContain('greet');
    expect(result.exports).toContain('farewell');
    expect(result.exports).not.toContain('_private');
  });
});

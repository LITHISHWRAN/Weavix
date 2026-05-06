import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as nodePath from 'node:path';
import { GraphStore } from '../graph/store.js';

let tempDir: string;
let dbPath: string;
let store: GraphStore;

beforeEach(() => {
  tempDir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'contextforge-test-'));
  dbPath = nodePath.join(tempDir, 'test.db');
  store = new GraphStore(dbPath);
});

afterEach(() => {
  store.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('GraphStore – upsertFile', () => {
  it('inserts a new file record', () => {
    store.upsertFile('/src/a.ts', 'typescript', 1000, 42);
    const stats = store.getStats();
    expect(stats.fileCount).toBe(1);
  });

  it('updates an existing file on conflict', () => {
    store.upsertFile('/src/a.ts', 'typescript', 1000, 42);
    store.upsertFile('/src/a.ts', 'typescript', 2000, 99);
    expect(store.getStats().fileCount).toBe(1);
  });

  it('stores multiple files independently', () => {
    store.upsertFile('/src/a.ts', 'typescript', 1000, 10);
    store.upsertFile('/src/b.ts', 'typescript', 1001, 20);
    store.upsertFile('/src/c.py', 'python', 1002, 30);
    expect(store.getStats().fileCount).toBe(3);
  });
});

describe('GraphStore – upsertEdge', () => {
  it('inserts a new edge', () => {
    store.upsertEdge('/src/a.ts', '/src/b.ts', 'import', ['foo', 'bar']);
    expect(store.getStats().edgeCount).toBe(1);
  });

  it('replaces an existing edge on re-insert', () => {
    store.upsertEdge('/src/a.ts', '/src/b.ts', 'import', ['foo']);
    store.upsertEdge('/src/a.ts', '/src/b.ts', 'import', ['foo', 'bar']);
    expect(store.getStats().edgeCount).toBe(1);
  });
});

describe('GraphStore – getNeighbors', () => {
  beforeEach(() => {
    // Graph: a → b → c, a → d
    store.upsertFile('/src/a.ts', 'typescript', 0, 0);
    store.upsertFile('/src/b.ts', 'typescript', 0, 0);
    store.upsertFile('/src/c.ts', 'typescript', 0, 0);
    store.upsertFile('/src/d.ts', 'typescript', 0, 0);
    store.upsertEdge('/src/a.ts', '/src/b.ts', 'import', ['B']);
    store.upsertEdge('/src/b.ts', '/src/c.ts', 'import', ['C']);
    store.upsertEdge('/src/a.ts', '/src/d.ts', 'import', ['D']);
  });

  it('returns depth-1 neighbors', () => {
    const neighbors = store.getNeighbors('/src/a.ts', 1);
    const paths = neighbors.map((n) => n.path);
    expect(paths).toContain('/src/b.ts');
    expect(paths).toContain('/src/d.ts');
    expect(paths).not.toContain('/src/c.ts');
  });

  it('returns depth-2 neighbors', () => {
    const neighbors = store.getNeighbors('/src/a.ts', 2);
    const paths = neighbors.map((n) => n.path);
    expect(paths).toContain('/src/c.ts');
  });

  it('returns correct depth value', () => {
    const neighbors = store.getNeighbors('/src/a.ts', 2);
    const cNeighbor = neighbors.find((n) => n.path === '/src/c.ts');
    expect(cNeighbor?.depth).toBe(2);
  });

  it('returns inbound neighbors when starting from a leaf', () => {
    const neighbors = store.getNeighbors('/src/b.ts', 1);
    const paths = neighbors.map((n) => n.path);
    expect(paths).toContain('/src/a.ts'); // inbound
    expect(paths).toContain('/src/c.ts'); // outbound
  });

  it('does not revisit nodes', () => {
    const neighbors = store.getNeighbors('/src/a.ts', 3);
    const paths = neighbors.map((n) => n.path);
    const unique = new Set(paths);
    expect(paths.length).toBe(unique.size);
  });
});

describe('GraphStore – invalidateFile', () => {
  it('removes edges and embeddings for the given file', () => {
    store.upsertFile('/src/a.ts', 'typescript', 0, 0);
    store.upsertFile('/src/b.ts', 'typescript', 0, 0);
    store.upsertEdge('/src/a.ts', '/src/b.ts', 'import', []);
    store.upsertEmbedding('/src/a.ts', Buffer.from([1, 2, 3]), 'v1');

    store.invalidateFile('/src/a.ts');

    expect(store.getStats().edgeCount).toBe(0);
    expect(store.getStats().embeddingCount).toBe(0);
  });
});

describe('GraphStore – getStats', () => {
  it('returns zero counts for an empty store', () => {
    const stats = store.getStats();
    expect(stats.fileCount).toBe(0);
    expect(stats.edgeCount).toBe(0);
    expect(stats.embeddingCount).toBe(0);
  });

  it('counts embeddings correctly', () => {
    store.upsertFile('/src/a.ts', 'typescript', 0, 10);
    store.upsertEmbedding('/src/a.ts', Buffer.from([0.1, 0.2]), 'v1');
    expect(store.getStats().embeddingCount).toBe(1);
  });
});

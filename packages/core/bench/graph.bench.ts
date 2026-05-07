/**
 * Benchmark: TypeScript BFS (GraphStore) vs WASM BFS (WasmGraph)
 *
 * Usage:
 *   npx tsx bench/graph.bench.ts
 *
 * Generates a synthetic graph of 5000 nodes / 15000 edges,
 * runs 100 BFS queries with each implementation, and prints
 * ops/sec, p50, and p95 latencies.
 */

import * as os from 'node:os';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { GraphStore } from '../src/graph/store.js';
import { WasmGraph } from '../src/graph/wasmGraph.js';

// ---------------------------------------------------------------------------
// Synthetic graph generation
// ---------------------------------------------------------------------------

const NODE_COUNT = 5_000;
const EDGE_COUNT = 15_000;
const QUERY_COUNT = 100;
const BFS_DEPTH = 2;

function buildSyntheticGraph(store: GraphStore): string[] {
  const nodes: string[] = Array.from({ length: NODE_COUNT }, (_, i) => `/src/file_${i}.ts`);

  // Insert all nodes
  for (const node of nodes) {
    store.upsertFile(node, 'typescript', Date.now(), 100);
  }

  // Insert random edges (avoiding self-loops)
  const rng = mulberry32(0xdeadbeef);
  for (let i = 0; i < EDGE_COUNT; i++) {
    const src = nodes[Math.floor(rng() * NODE_COUNT)];
    let tgt = nodes[Math.floor(rng() * NODE_COUNT)];
    if (tgt === src) tgt = nodes[(nodes.indexOf(src) + 1) % NODE_COUNT];
    store.upsertEdge(src, tgt, 'import', []);
  }

  return nodes;
}

/** Fast deterministic RNG (Mulberry32). */
function mulberry32(seed: number): () => number {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Timing helpers
// ---------------------------------------------------------------------------

function hrNow(): bigint {
  return process.hrtime.bigint();
}

function toMs(ns: bigint): number {
  return Number(ns) / 1_000_000;
}

function percentile(sorted: number[], p: number): number {
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, idx)];
}

function runBenchmark(label: string, fn: () => void, iterations: number): void {
  const latencies: number[] = [];

  // Warm up
  for (let i = 0; i < Math.min(5, iterations); i++) fn();

  for (let i = 0; i < iterations; i++) {
    const t0 = hrNow();
    fn();
    latencies.push(toMs(hrNow() - t0));
  }

  latencies.sort((a, b) => a - b);
  const total = latencies.reduce((s, v) => s + v, 0);
  const opsPerSec = (iterations / (total / 1000)).toFixed(1);
  const p50 = percentile(latencies, 50).toFixed(3);
  const p95 = percentile(latencies, 95).toFixed(3);

  console.log(`${label}`);
  console.log(`  ops/sec : ${opsPerSec}`);
  console.log(`  p50     : ${p50} ms`);
  console.log(`  p95     : ${p95} ms`);
  console.log();
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'weavix-bench-'));
  const dbPath = path.join(tmpDir, 'bench.db');

  console.log('=== Weavix — Graph BFS Benchmark ===');
  console.log(`Nodes: ${NODE_COUNT.toLocaleString()}, Edges: ${EDGE_COUNT.toLocaleString()}, Queries: ${QUERY_COUNT}, BFS depth: ${BFS_DEPTH}`);
  console.log();

  // Build store + graph
  const store = new GraphStore(dbPath);
  const nodes = buildSyntheticGraph(store);

  // Pick 100 random seed nodes for queries (deterministic)
  const rng = mulberry32(0xcafebabe);
  const seeds = Array.from({ length: QUERY_COUNT }, () => nodes[Math.floor(rng() * NODE_COUNT)]);

  // ── TypeScript BFS ────────────────────────────────────────────────────────
  console.log('Building TypeScript BFS index... (SQLite in-process)');
  runBenchmark('TypeScript BFS (GraphStore.getNeighbors)', () => {
    const seed = seeds[Math.floor(Math.random() * seeds.length)];
    store.getNeighbors(seed, BFS_DEPTH);
  }, QUERY_COUNT);

  // ── WASM BFS ──────────────────────────────────────────────────────────────
  console.log('Loading WASM graph...');
  const wasmGraph = new WasmGraph();
  await wasmGraph.loadFromStore(store);

  if (!wasmGraph.isReady()) {
    console.warn('WASM module not available — skipping WASM benchmark.');
    console.warn('Run `npm run build` inside packages/graph-core to compile the WASM binary.');
  } else {
    console.log(`WASM graph loaded: ${wasmGraph.nodeCount().toLocaleString()} nodes, ${wasmGraph.edgeCount().toLocaleString()} edges`);
    console.log();

    runBenchmark('WASM BFS (WasmGraph.bfsNeighbors)', () => {
      const seed = seeds[Math.floor(Math.random() * seeds.length)];
      wasmGraph.bfsNeighbors(seed, BFS_DEPTH);
    }, QUERY_COUNT);

    wasmGraph.free();
  }

  store.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});

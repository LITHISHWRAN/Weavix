import type { GraphStore, NeighborEntry } from './store.js';

// ---------------------------------------------------------------------------
// WASM module type stubs — filled in at runtime after lazy load
// ---------------------------------------------------------------------------

interface WasmDependencyGraph {
  load_edges(edgesJson: string): void;
  bfs_neighbors(seed: string, maxDepth: number): string;
  pagerank(damping: number, iterations: number): string;
  shortest_path(from: string, to: string): string;
  node_count(): number;
  edge_count(): number;
  free(): void;
}

interface WasmModule {
  DependencyGraph: new () => WasmDependencyGraph;
}

interface BfsResult {
  path: string;
  distance: number;
}

interface ShortestPathResult {
  path: string[];
  cost: number;
}

// ---------------------------------------------------------------------------
// Lazy loader
// ---------------------------------------------------------------------------

let wasmModule: WasmModule | null = null;
let loadPromise: Promise<WasmModule | null> | null = null;

async function loadWasm(): Promise<WasmModule | null> {
  if (wasmModule) return wasmModule;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    try {
      // Dynamic import so the module is not bundled at startup
      const mod = await import('@weavix/graph-core' as string);
      wasmModule = mod as unknown as WasmModule;
      return wasmModule;
    } catch {
      // WASM package not built yet — fall back to TypeScript BFS
      return null;
    }
  })();

  return loadPromise;
}

// Kick off the load in the background immediately so it's ready sooner.
loadWasm();

// ---------------------------------------------------------------------------
// WasmGraph
// ---------------------------------------------------------------------------

export class WasmGraph {
  private inner: WasmDependencyGraph | null = null;
  private ready = false;

  /**
   * Populate graph from the SQLite-backed GraphStore edges.
   * Loads the WASM module first; if it isn't available, `isReady()` returns false
   * and callers should fall back to the TypeScript implementation.
   */
  async loadFromStore(store: GraphStore): Promise<void> {
    const mod = await loadWasm();
    if (!mod) return;

    // Collect all edges via a full BFS from every node at depth 1.
    // We use a private accessor approach — the GraphStore exposes getAllEdges.
    const edges = store.getAllEdges();

    this.inner = new mod.DependencyGraph();
    this.inner.load_edges(
      JSON.stringify(
        edges.map(e => ({ source: e.source_path, target: e.target_path, weight: 1 })),
      ),
    );
    this.ready = true;
  }

  isReady(): boolean {
    return this.ready && this.inner !== null;
  }

  /**
   * BFS from `seed` up to `maxDepth` hops.
   * Returns results in the same shape as `GraphStore.getNeighbors()`.
   */
  bfsNeighbors(seed: string, maxDepth: number): BfsResult[] {
    if (!this.inner) return [];
    const raw = this.inner.bfs_neighbors(seed, maxDepth);
    return JSON.parse(raw) as BfsResult[];
  }

  /**
   * Compute PageRank across the whole graph.
   */
  pagerank(damping = 0.85, iterations = 100): Record<string, number> {
    if (!this.inner) return {};
    const raw = this.inner.pagerank(damping, iterations);
    return JSON.parse(raw) as Record<string, number>;
  }

  /**
   * Shortest path between two file paths.
   */
  shortestPath(from: string, to: string): ShortestPathResult | null {
    if (!this.inner) return null;
    try {
      const raw = this.inner.shortest_path(from, to);
      return JSON.parse(raw) as ShortestPathResult;
    } catch {
      return null;
    }
  }

  nodeCount(): number {
    return this.inner?.node_count() ?? 0;
  }

  edgeCount(): number {
    return this.inner?.edge_count() ?? 0;
  }

  free(): void {
    this.inner?.free();
    this.inner = null;
    this.ready = false;
  }
}

// ---------------------------------------------------------------------------
// Helpers used by Ranker
// ---------------------------------------------------------------------------

/**
 * Wrap WASM bfs_neighbors result into the same NeighborEntry shape that
 * GraphStore.getNeighbors() returns so callers don't need branching logic.
 */
export function wasmBfsToNeighborEntries(results: BfsResult[]): Pick<NeighborEntry, 'path' | 'depth'>[] {
  return results.map(r => ({ path: r.path, depth: r.distance }));
}

import { readFileSync } from 'node:fs';
import { EmbeddingEngine } from '../embeddings/engine.js';
import { VectorStore, type ScoredFile } from '../embeddings/vectorStore.js';
import { GraphStore } from '../graph/store.js';
import { WasmGraph, wasmBfsToNeighborEntries } from '../graph/wasmGraph.js';
import { countTokens } from '../utils/tokens.js';

export interface RankOptions {
  query: string;
  seedFiles?: string[];
  tokenBudget: number;
  maxDepth: number;
}

export interface RankedFile {
  filePath: string;
  score: number;
  reason: string;
  tokenCount: number;
  includedChunks?: string[];
}

export interface RankedBundle {
  files: RankedFile[];
  totalTokens: number;
  truncated: boolean;
}

function classifyReason(filePath: string, graphDistance: number): string {
  if (/\.(test|spec)\.[tj]sx?$/.test(filePath)) return 'test file';
  if (filePath.endsWith('.d.ts')) return 'type definition';
  if (graphDistance >= 1) return 'direct import';
  return 'semantic match';
}

function readFileSafe(filePath: string): string {
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

export class Ranker {
  private wasmGraph: WasmGraph;
  private wasmLoaded = false;

  constructor(
    private readonly engine: EmbeddingEngine,
    private readonly vectorStore: VectorStore,
    private readonly graphStore: GraphStore,
  ) {
    this.wasmGraph = new WasmGraph();
    // Warm up WASM in the background — ranker.rank() will use it once ready
    this.wasmGraph.loadFromStore(graphStore).then(() => {
      this.wasmLoaded = this.wasmGraph.isReady();
    }).catch(() => {
      // WASM unavailable — TypeScript fallback stays active
    });
  }

  /**
   * BFS neighbours via WASM when loaded, TypeScript fallback otherwise.
   */
  private getNeighborPaths(
    filePath: string,
    depth: number,
  ): Array<{ path: string; depth: number }> {
    if (this.wasmLoaded) {
      return wasmBfsToNeighborEntries(this.wasmGraph.bfsNeighbors(filePath, depth));
    }
    return this.graphStore.getNeighbors(filePath, depth);
  }

  async rank(opts: RankOptions): Promise<RankedBundle> {
    const { query, seedFiles = [], tokenBudget, maxDepth } = opts;
    const bfsDepth = Math.min(maxDepth, 2);

    // 1. Embed the query
    const queryVector = await this.engine.embed(query);

    // 2. Top-20 semantic matches
    const semanticHits: ScoredFile[] = this.vectorStore.search(queryVector, 20);
    const semanticScoreMap = new Map<string, number>(
      semanticHits.map(h => [h.filePath, h.score]),
    );

    // 3. Collect all candidates: semantic hits + BFS neighbours
    const candidates = new Map<string, { semanticScore: number; graphDistance: number }>();

    for (const hit of semanticHits) {
      candidates.set(hit.filePath, { semanticScore: hit.score, graphDistance: 0 });
    }

    // BFS from every semantic hit up to bfsDepth hops (WASM or TS fallback)
    for (const hit of semanticHits) {
      for (const neighbor of this.getNeighborPaths(hit.filePath, bfsDepth)) {
        if (!candidates.has(neighbor.path)) {
          candidates.set(neighbor.path, {
            semanticScore: semanticScoreMap.get(neighbor.path) ?? 0,
            graphDistance: neighbor.depth,
          });
        }
      }
    }

    // Always include seed file direct imports (depth=1) regardless of semantic score
    for (const seedFile of seedFiles) {
      if (!candidates.has(seedFile)) {
        candidates.set(seedFile, {
          semanticScore: semanticScoreMap.get(seedFile) ?? 0,
          graphDistance: 0,
        });
      }
      for (const neighbor of this.getNeighborPaths(seedFile, 1)) {
        if (neighbor.depth === 1 && !candidates.has(neighbor.path)) {
          candidates.set(neighbor.path, {
            semanticScore: semanticScoreMap.get(neighbor.path) ?? 0,
            graphDistance: 1,
          });
        }
      }
    }

    // 4. Score each candidate
    const scored = Array.from(candidates.entries()).map(([filePath, { semanticScore, graphDistance }]) => ({
      filePath,
      score: 0.6 * semanticScore + 0.4 * (1 / (graphDistance + 1)),
      graphDistance,
    }));

    // 5. Sort descending
    scored.sort((a, b) => b.score - a.score);

    // 6. Greedy fill within token budget
    const files: RankedFile[] = [];
    let totalTokens = 0;
    let truncated = false;

    for (const { filePath, score, graphDistance } of scored) {
      const content = readFileSafe(filePath);
      const tokenCount = countTokens(content);
      if (totalTokens + tokenCount > tokenBudget) {
        truncated = true;
        continue;
      }
      files.push({
        filePath,
        score,
        reason: classifyReason(filePath, graphDistance),
        tokenCount,
      });
      totalTokens += tokenCount;
    }

    return { files, totalTokens, truncated };
  }
}

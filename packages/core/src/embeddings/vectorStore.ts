import { GraphStore, type EmbeddingRow } from '../graph/store.js';

export interface ScoredFile {
  filePath: string;
  score: number;
}

const MODEL_VERSION = 'bge-small-en-v1.5-v1';

function bufToFloat32(buf: Buffer): Float32Array {
  // Copy bytes into a new ArrayBuffer to avoid alignment issues
  const copy = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Float32Array(copy);
}

function float32ToBuf(vec: Float32Array): Buffer {
  return Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
}

// Cosine similarity — assumes both vectors are already L2-normalised.
function cosineSim(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
  }
  return dot;
}

export class VectorStore {
  private readonly graphStore: GraphStore;
  private readonly cache = new Map<string, Float32Array>();

  constructor(graphStore: GraphStore) {
    this.graphStore = graphStore;
    this.loadAll();
  }

  private loadAll(): void {
    const rows: EmbeddingRow[] = this.graphStore.getAllEmbeddings();
    for (const row of rows) {
      this.cache.set(row.file_path, bufToFloat32(row.vector));
    }
  }

  upsert(filePath: string, vector: Float32Array): void {
    const copy = vector.slice(); // own the data independently of the source buffer
    this.cache.set(filePath, copy);
    this.graphStore.upsertEmbedding(filePath, float32ToBuf(copy), MODEL_VERSION);
  }

  search(queryVector: Float32Array, topK: number): ScoredFile[] {
    const scored: ScoredFile[] = [];
    for (const [filePath, vec] of this.cache) {
      scored.push({ filePath, score: cosineSim(queryVector, vec) });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK);
  }
}

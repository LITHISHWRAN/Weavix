import { pipeline, env } from '@xenova/transformers';
import { join } from 'node:path';
import { homedir } from 'node:os';

const MODEL_NAME = 'Xenova/bge-small-en-v1.5';
const EMBEDDING_DIM = 384;
export const MAX_FILE_CHARS = 2000;

// Minimal types for the @xenova/transformers feature-extraction pipeline
interface EmbeddingTensor {
  data: Float32Array;
  dims: number[];
}
type PipelineFn = (
  input: string[],
  opts: Record<string, unknown>,
) => Promise<EmbeddingTensor>;

export class EmbeddingEngine {
  private pipe: PipelineFn | null = null;
  private ready = false;

  async initialize(): Promise<void> {
    if (this.ready) return;
    (env as unknown as Record<string, unknown>)['cacheDir'] = join(
      homedir(),
      '.weavix',
      'models',
    );
    const p = await pipeline('feature-extraction', MODEL_NAME, { quantized: true });
    this.pipe = p as unknown as PipelineFn;
    this.ready = true;
  }

  isModelReady(): boolean {
    return this.ready;
  }

  async embed(text: string): Promise<Float32Array> {
    const [result] = await this.embedBatch([text]);
    return result;
  }

  async embedBatch(texts: string[]): Promise<Float32Array[]> {
    if (!this.pipe) {
      throw new Error('EmbeddingEngine not initialized. Call initialize() first.');
    }
    const output = await this.pipe(texts, {
      pooling: 'mean',
      normalize: true,
      truncation: true,
      max_length: 512,
    });
    // output.data is a flat Float32Array of shape [batchSize * EMBEDDING_DIM]
    return Array.from({ length: texts.length }, (_, i) =>
      output.data.slice(i * EMBEDDING_DIM, (i + 1) * EMBEDDING_DIM),
    );
  }

  /** Trim file content to head bias (imports + signatures matter most). */
  truncateForFile(content: string): string {
    return content.slice(0, MAX_FILE_CHARS);
  }
}

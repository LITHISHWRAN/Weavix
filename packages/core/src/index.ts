export type { Language, ImportEdge, ParsedFile } from './ast/parser.js';
export { parseFile, parseSource } from './ast/parser.js';

export type {
  FileRow,
  EdgeRow,
  EmbeddingRow,
  GraphStats,
  NeighborEntry,
} from './graph/store.js';
export { GraphStore } from './graph/store.js';

export type { Disposable, FileSystemWatcher, VscodeWorkspace } from './watcher/index.js';
export { FileWatcher } from './watcher/index.js';

export { countTokens } from './utils/tokens.js';

export { EmbeddingEngine, MAX_FILE_CHARS } from './embeddings/engine.js';

export type { ScoredFile } from './embeddings/vectorStore.js';
export { VectorStore } from './embeddings/vectorStore.js';

export type { RankOptions, RankedFile, RankedBundle } from './ranker/index.js';
export { Ranker } from './ranker/index.js';

export { exportBundle } from './bundler/index.js';

export { WasmGraph, wasmBfsToNeighborEntries } from './graph/wasmGraph.js';

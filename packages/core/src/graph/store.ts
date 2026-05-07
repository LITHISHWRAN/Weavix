import Database, { type Database as DB } from 'better-sqlite3';
import * as nodePath from 'node:path';
import * as fs from 'node:fs';
import * as os from 'node:os';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface FileRow {
  id: number;
  path: string;
  language: string;
  last_modified: number;
  token_count: number;
}

export interface EdgeRow {
  id: number;
  source_path: string;
  target_path: string;
  edge_type: string;
  symbols: string;
}

export interface EmbeddingRow {
  id: number;
  file_path: string;
  vector: Buffer;
  model_version: string;
}

export interface GraphStats {
  fileCount: number;
  edgeCount: number;
  embeddingCount: number;
}

export interface NeighborEntry {
  path: string;
  language: string;
  edgeType: string;
  symbols: string[];
  depth: number;
}

// ---------------------------------------------------------------------------
// GraphStore
// ---------------------------------------------------------------------------

export class GraphStore {
  private readonly db: DB;

  constructor(dbPath?: string) {
    const resolvedPath = dbPath ?? nodePath.join(os.homedir(), '.weavix', 'graph.db');
    fs.mkdirSync(nodePath.dirname(resolvedPath), { recursive: true });

    this.db = new Database(resolvedPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS files (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        path          TEXT    NOT NULL UNIQUE,
        language      TEXT    NOT NULL DEFAULT '',
        last_modified INTEGER NOT NULL DEFAULT 0,
        token_count   INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS edges (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        source_path TEXT NOT NULL,
        target_path TEXT NOT NULL,
        edge_type   TEXT NOT NULL DEFAULT 'import',
        symbols     TEXT NOT NULL DEFAULT '[]'
      );

      CREATE INDEX IF NOT EXISTS idx_edges_source ON edges (source_path);
      CREATE INDEX IF NOT EXISTS idx_edges_target ON edges (target_path);

      CREATE TABLE IF NOT EXISTS embeddings (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        file_path     TEXT    NOT NULL UNIQUE,
        vector        BLOB    NOT NULL,
        model_version TEXT    NOT NULL DEFAULT ''
      );
    `);
  }

  upsertFile(
    path: string,
    language: string,
    lastModified: number,
    tokenCount: number,
  ): void {
    this.db
      .prepare(
        `INSERT INTO files (path, language, last_modified, token_count)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (path) DO UPDATE SET
           language      = excluded.language,
           last_modified = excluded.last_modified,
           token_count   = excluded.token_count`,
      )
      .run(path, language, lastModified, tokenCount);
  }

  upsertEdge(
    sourcePath: string,
    targetPath: string,
    edgeType: string,
    symbols: string[],
  ): void {
    // Delete existing edges for this source→target pair, then re-insert
    this.db
      .prepare(`DELETE FROM edges WHERE source_path = ? AND target_path = ? AND edge_type = ?`)
      .run(sourcePath, targetPath, edgeType);

    this.db
      .prepare(
        `INSERT INTO edges (source_path, target_path, edge_type, symbols)
         VALUES (?, ?, ?, ?)`,
      )
      .run(sourcePath, targetPath, edgeType, JSON.stringify(symbols));
  }

  /**
   * BFS traversal up to `depth` hops from `filePath`.
   * Returns all reachable neighbours (both inbound and outbound edges).
   */
  getNeighbors(filePath: string, depth: number): NeighborEntry[] {
    const visited = new Set<string>([filePath]);
    const results: NeighborEntry[] = [];
    let frontier = [filePath];

    const outbound = this.db.prepare<[string], EdgeRow>(
      `SELECT * FROM edges WHERE source_path = ?`,
    );
    const inbound = this.db.prepare<[string], EdgeRow>(
      `SELECT * FROM edges WHERE target_path = ?`,
    );
    const getFile = this.db.prepare<[string], FileRow>(
      `SELECT * FROM files WHERE path = ?`,
    );

    for (let d = 1; d <= depth && frontier.length > 0; d++) {
      const nextFrontier: string[] = [];

      for (const current of frontier) {
        const outEdges = outbound.all(current);
        for (const edge of outEdges) {
          if (!visited.has(edge.target_path)) {
            visited.add(edge.target_path);
            nextFrontier.push(edge.target_path);
            const file = getFile.get(edge.target_path);
            results.push({
              path: edge.target_path,
              language: file?.language ?? '',
              edgeType: edge.edge_type,
              symbols: JSON.parse(edge.symbols) as string[],
              depth: d,
            });
          }
        }

        const inEdges = inbound.all(current);
        for (const edge of inEdges) {
          if (!visited.has(edge.source_path)) {
            visited.add(edge.source_path);
            nextFrontier.push(edge.source_path);
            const file = getFile.get(edge.source_path);
            results.push({
              path: edge.source_path,
              language: file?.language ?? '',
              edgeType: edge.edge_type,
              symbols: JSON.parse(edge.symbols) as string[],
              depth: d,
            });
          }
        }
      }

      frontier = nextFrontier;
    }

    return results;
  }

  /**
   * Remove a file's edges and embedding so they are re-computed on next parse.
   */
  invalidateFile(filePath: string): void {
    this.db.prepare(`DELETE FROM edges WHERE source_path = ? OR target_path = ?`).run(filePath, filePath);
    this.db.prepare(`DELETE FROM embeddings WHERE file_path = ?`).run(filePath);
  }

  upsertEmbedding(filePath: string, vector: Buffer, modelVersion: string): void {
    this.db
      .prepare(
        `INSERT INTO embeddings (file_path, vector, model_version)
         VALUES (?, ?, ?)
         ON CONFLICT (file_path) DO UPDATE SET
           vector        = excluded.vector,
           model_version = excluded.model_version`,
      )
      .run(filePath, vector, modelVersion);
  }

  getAllEmbeddings(): EmbeddingRow[] {
    return this.db
      .prepare<[], EmbeddingRow>(`SELECT id, file_path, vector, model_version FROM embeddings`)
      .all();
  }

  getAllEdges(): EdgeRow[] {
    return this.db
      .prepare<[], EdgeRow>(`SELECT id, source_path, target_path, edge_type, symbols FROM edges`)
      .all();
  }

  getStats(): GraphStats {
    const fileCount = (
      this.db.prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM files`).get()
    )?.count ?? 0;
    const edgeCount = (
      this.db.prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM edges`).get()
    )?.count ?? 0;
    const embeddingCount = (
      this.db.prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM embeddings`).get()
    )?.count ?? 0;

    return { fileCount, edgeCount, embeddingCount };
  }

  close(): void {
    this.db.close();
  }
}

import * as fs from 'node:fs';
import { parseFile } from '../ast/parser.js';
import { countTokens } from '../utils/tokens.js';
import { GraphStore } from '../graph/store.js';

// ---------------------------------------------------------------------------
// Minimal VS Code API surface we depend on (accepted as constructor param so
// the class is testable without a real VS Code host).
// ---------------------------------------------------------------------------

export interface Disposable {
  dispose(): void;
}

export interface FileSystemWatcher extends Disposable {
  onDidChange(handler: (uri: { fsPath: string }) => void): Disposable;
  onDidCreate(handler: (uri: { fsPath: string }) => void): Disposable;
  onDidDelete(handler: (uri: { fsPath: string }) => void): Disposable;
}

export interface VscodeWorkspace {
  createFileSystemWatcher(glob: string): FileSystemWatcher;
}

// ---------------------------------------------------------------------------
// FileWatcher
// ---------------------------------------------------------------------------

const DEBOUNCE_MS = 500;
const SUPPORTED_GLOB = '**/*.{ts,tsx,js,mjs,cjs,jsx,py}';

export class FileWatcher implements Disposable {
  private readonly store: GraphStore;
  private readonly watcher: FileSystemWatcher;
  private readonly disposables: Disposable[] = [];
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(vscodeWorkspace: VscodeWorkspace, store: GraphStore) {
    this.store = store;
    this.watcher = vscodeWorkspace.createFileSystemWatcher(SUPPORTED_GLOB);

    this.disposables.push(
      this.watcher.onDidChange((uri) => this.schedule(uri.fsPath, 'change')),
      this.watcher.onDidCreate((uri) => this.schedule(uri.fsPath, 'create')),
      this.watcher.onDidDelete((uri) => this.handleDelete(uri.fsPath)),
      this.watcher,
    );
  }

  private schedule(fsPath: string, _event: 'change' | 'create'): void {
    const existing = this.timers.get(fsPath);
    if (existing !== undefined) clearTimeout(existing);

    const timer = setTimeout(() => {
      this.timers.delete(fsPath);
      this.handleChange(fsPath);
    }, DEBOUNCE_MS);

    this.timers.set(fsPath, timer);
  }

  private handleChange(fsPath: string): void {
    try {
      const stat = fs.statSync(fsPath);
      const parsed = parseFile(fsPath);
      const content = fs.readFileSync(fsPath, 'utf-8');
      const tokens = countTokens(content);

      this.store.upsertFile(fsPath, parsed.language, stat.mtimeMs, tokens);
      this.store.invalidateFile(fsPath);

      for (const edge of parsed.imports) {
        this.store.upsertEdge(edge.source, edge.target, 'import', edge.symbols);
      }
    } catch {
      // Silently skip files that can't be parsed (unsupported type, read error)
    }
  }

  private handleDelete(fsPath: string): void {
    this.store.invalidateFile(fsPath);
  }

  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    for (const d of this.disposables) d.dispose();
  }
}

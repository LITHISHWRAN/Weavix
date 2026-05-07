import * as vscode from 'vscode';
import * as path from 'node:path';
import * as fs from 'node:fs';
import {
  GraphStore,
  EmbeddingEngine,
  FileWatcher,
  VectorStore,
  Ranker,
  parseFile,
  countTokens,
  exportBundle,
  type VscodeWorkspace,
} from '@weavix/core';
import { QueryPanel } from './panels/QueryPanel.js';
import { BudgetPanel, type BudgetFile } from './panels/BudgetPanel.js';

// Module-level so deactivate() can tear them down
let store: GraphStore | undefined;
let watcher: FileWatcher | undefined;
let statusBar: vscode.StatusBarItem | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const cfg = () => vscode.workspace.getConfiguration('contextforge');

  // ── Core services ────────────────────────────────────────────────────────
  const dbPath = path.join(context.globalStorageUri.fsPath, 'graph.db');
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  store = new GraphStore(dbPath);
  const engine = new EmbeddingEngine();
  const vectorStore = new VectorStore(store);
  const ranker = new Ranker(engine, vectorStore, store);

  // Initialize the embedding model (downloads on first run, cached afterward)
  await engine.initialize();

  // ── Status bar ───────────────────────────────────────────────────────────
  statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.command = 'contextforge.query';
  statusBar.tooltip = 'ContextForge — click to open query panel';
  setStatusText('$(loading~spin) CF: indexing…');
  statusBar.show();
  context.subscriptions.push(statusBar);

  // ── Budget sidebar ───────────────────────────────────────────────────────
  const budgetPanel = new BudgetPanel(context.extensionUri);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(BudgetPanel.viewType, budgetPanel),
  );

  // ── Commands ─────────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand('contextforge.query', () => {
      const budget = cfg().get<number>('tokenBudget') ?? 8000;
      QueryPanel.createOrShow(context.extensionUri, ranker, budget, budgetPanel);
    }),

    vscode.commands.registerCommand('contextforge.showBudget', () => {
      vscode.commands.executeCommand('workbench.view.extension.contextforge-sidebar');
    }),

    vscode.commands.registerCommand('contextforge.exportBundle', async () => {
      const editor = vscode.window.activeTextEditor;
      const query = await vscode.window.showInputBox({
        prompt: 'Describe the task for the bundle…',
        placeHolder: 'e.g. add OAuth login flow',
      });
      if (!query) return;

      const budget = cfg().get<number>('tokenBudget') ?? 8000;
      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: 'ContextForge: building bundle…' },
        async () => {
          const bundle = await ranker.rank({
            query,
            seedFiles: editor ? [editor.document.uri.fsPath] : [],
            tokenBudget: budget,
            maxDepth: 2,
          });
          const content = exportBundle(bundle, 'markdown');
          await vscode.env.clipboard.writeText(content);
          vscode.window.showInformationMessage(
            `ContextForge: ${bundle.files.length} files (${bundle.totalTokens} tokens) copied!`,
          );
        },
      );
    }),

    vscode.commands.registerCommand('contextforge.rebuildIndex', async () => {
      const patterns = cfg().get<string[]>('indexIgnorePatterns') ?? defaultIgnore();
      await buildIndex(engine, vectorStore, patterns, budgetPanel);
    }),
  );

  // ── Active editor → refresh budget sidebar ───────────────────────────────
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((editor: vscode.TextEditor | undefined) => {
      if (editor && store) refreshBudget(editor.document.uri.fsPath, store, budgetPanel, cfg().get<number>('tokenBudget') ?? 8000);
    }),
  );

  // ── Incremental file watcher ─────────────────────────────────────────────
  watcher = new FileWatcher(vscode.workspace as unknown as VscodeWorkspace, store);
  context.subscriptions.push({ dispose: () => watcher?.dispose() });

  // ── Initial workspace index (non-blocking — progress bar handles it) ─────
  const patterns = cfg().get<string[]>('indexIgnorePatterns') ?? defaultIgnore();
  buildIndex(engine, vectorStore, patterns, budgetPanel).catch(console.error);
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function defaultIgnore(): string[] {
  return ['**/node_modules/**', '**/dist/**', '**/.git/**'];
}

async function buildIndex(
  engine: EmbeddingEngine,
  vectorStore: VectorStore,
  ignorePatterns: string[],
  budgetPanel: BudgetPanel,
): Promise<void> {
  if (!store) return;
  setStatusText('$(loading~spin) CF: indexing…');

  const excludeGlob = `{${ignorePatterns.join(',')}}`;
  const files = await vscode.workspace.findFiles('**/*.{ts,tsx,js,jsx,mjs,cjs,py}', excludeGlob);

  let indexed = 0;
  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'ContextForge: indexing workspace',
      cancellable: true,
    },
    async (
      progress: vscode.Progress<{ message?: string; increment?: number }>,
      token: vscode.CancellationToken,
    ) => {
      for (let i = 0; i < files.length; i++) {
        if (token.isCancellationRequested) break;
        const filePath = files[i].fsPath;
        progress.report({
          message: `${i + 1}/${files.length}: ${path.basename(filePath)}`,
          increment: 100 / files.length,
        });
        await indexFile(filePath, engine, vectorStore);
        indexed++;
      }
    },
  );

  setStatusText(`$(graph) CF: ${indexed} files indexed`);
  budgetPanel.setFileCount(indexed);
}

async function indexFile(
  filePath: string,
  engine: EmbeddingEngine,
  vectorStore: VectorStore,
): Promise<void> {
  if (!store) return;
  try {
    const stat = fs.statSync(filePath);
    const content = fs.readFileSync(filePath, 'utf8');
    if (!content.trim()) return;

    const parsed = parseFile(filePath);
    const tokenCount = countTokens(content);
    store.upsertFile(filePath, parsed.language, stat.mtimeMs, tokenCount);
    for (const edge of parsed.imports) {
      store.upsertEdge(edge.source, edge.target, 'import', edge.symbols);
    }

    const vector = await engine.embed(engine.truncateForFile(content));
    vectorStore.upsert(filePath, vector);
  } catch {
    // skip unsupported or unreadable files
  }
}

function refreshBudget(
  filePath: string,
  graphStore: GraphStore,
  budgetPanel: BudgetPanel,
  budget: number,
): void {
  try {
    const neighbors = graphStore.getNeighbors(filePath, 2);
    const files: BudgetFile[] = [];

    // Seed file itself
    const seedTokens = safeTokenCount(filePath);
    if (seedTokens > 0) {
      files.push({ filePath, tokenCount: seedTokens, reason: 'semantic match' });
    }

    for (const n of neighbors) {
      const tc = safeTokenCount(n.path);
      if (tc === 0) continue;
      const reason: BudgetFile['reason'] =
        /\.(test|spec)\.[tj]sx?$/.test(n.path) ? 'test file' :
        n.path.endsWith('.d.ts') ? 'type definition' :
        n.edgeType === 'import' ? 'direct import' :
        'semantic match';
      files.push({ filePath: n.path, tokenCount: tc, reason });
    }

    const totalTokens = files.reduce((s, f) => s + f.tokenCount, 0);
    budgetPanel.update({ files, totalTokens, budget });
  } catch {
    // file not indexed yet — ignore
  }
}

function safeTokenCount(filePath: string): number {
  try {
    return countTokens(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return 0;
  }
}

function setStatusText(text: string): void {
  if (statusBar) statusBar.text = text;
}

export function deactivate(): void {
  store?.close();
  watcher?.dispose();
}

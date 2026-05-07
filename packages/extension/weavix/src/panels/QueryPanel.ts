import * as vscode from 'vscode';
import * as path from 'node:path';
import type { Ranker } from '@weavix/core';
import { type BudgetPanel, type BudgetFile } from './BudgetPanel.js';

// ── Panel ────────────────────────────────────────────────────────────────────

export class QueryPanel {
  static readonly viewType = 'contextforge.queryPanel';
  private static instance: QueryPanel | undefined;

  private readonly panel: vscode.WebviewPanel;
  private readonly disposables: vscode.Disposable[] = [];

  static createOrShow(
    extensionUri: vscode.Uri,
    ranker: Ranker,
    defaultBudget: number,
    budgetPanel: BudgetPanel,
  ): void {
    const column = vscode.window.activeTextEditor
      ? vscode.window.activeTextEditor.viewColumn
      : undefined;

    if (QueryPanel.instance) {
      QueryPanel.instance.panel.reveal(column);
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      QueryPanel.viewType,
      'ContextForge Query',
      column ?? vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [extensionUri],
      },
    );

    QueryPanel.instance = new QueryPanel(panel, ranker, defaultBudget, budgetPanel);
  }

  private constructor(
    panel: vscode.WebviewPanel,
    private readonly ranker: Ranker,
    private readonly defaultBudget: number,
    private readonly budgetPanel: BudgetPanel,
  ) {
    this.panel = panel;
    this.panel.webview.html = this.buildHtml();

    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);

    this.panel.webview.onDidReceiveMessage(
      async (msg: WebviewMessage) => this.handleMessage(msg),
      null,
      this.disposables,
    );
  }

  private async handleMessage(msg: WebviewMessage): Promise<void> {
    switch (msg.type) {
      case 'query':
        await this.runQuery(msg.text, msg.budget, msg.seedFile);
        break;
      case 'openFile':
        vscode.workspace.openTextDocument(msg.filePath).then(doc =>
          vscode.window.showTextDocument(doc),
        );
        break;
      case 'export':
        this.panel.webview.postMessage({ type: 'exportStart' });
        // bundle content is built by extension via exportBundle; here we just
        // copy the already-formatted markdown from the last query result
        await vscode.env.clipboard.writeText(msg.content);
        vscode.window.showInformationMessage('ContextForge: bundle copied to clipboard!');
        this.panel.webview.postMessage({ type: 'exportDone' });
        break;
    }
  }

  private async runQuery(query: string, budget: number, seedFile?: string): Promise<void> {
    this.panel.webview.postMessage({ type: 'loading' });
    try {
      const editor = vscode.window.activeTextEditor;
      const seedFiles: string[] = [];
      if (seedFile) seedFiles.push(seedFile);
      else if (editor) seedFiles.push(editor.document.uri.fsPath);

      const bundle = await this.ranker.rank({ query, seedFiles, tokenBudget: budget, maxDepth: 2 });

      // Update budget sidebar
      const budgetFiles: BudgetFile[] = bundle.files.map(f => ({
        filePath: f.filePath,
        tokenCount: f.tokenCount,
        reason: f.reason as BudgetFile['reason'],
        score: f.score,
      }));
      this.budgetPanel.update({ files: budgetFiles, totalTokens: bundle.totalTokens, budget });

      // Build export markdown for the "Export" button
      const markdown = buildMarkdown(bundle.files);

      this.panel.webview.postMessage({ type: 'results', bundle, markdown });
    } catch (err) {
      this.panel.webview.postMessage({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  }

  private dispose(): void {
    QueryPanel.instance = undefined;
    this.panel.dispose();
    for (const d of this.disposables) d.dispose();
  }

  private buildHtml(): string {
    const nonce = getNonce();
    const budget = this.defaultBudget;

    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <meta http-equiv="Content-Security-Policy"
        content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline';"/>
  <meta name="viewport" content="width=device-width,initial-scale=1.0"/>
  <title>ContextForge Query</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

    body {
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
      padding: 20px 24px;
      max-width: 860px;
      margin: 0 auto;
    }

    h1 {
      font-size: 16px;
      font-weight: 600;
      margin-bottom: 18px;
      display: flex;
      align-items: center;
      gap: 8px;
      color: var(--vscode-foreground);
    }

    h1 .badge {
      font-size: 10px;
      font-weight: 400;
      background: var(--vscode-badge-background);
      color: var(--vscode-badge-foreground);
      border-radius: 10px;
      padding: 1px 7px;
    }

    .form-group { margin-bottom: 12px; }

    label {
      display: block;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: .06em;
      opacity: .65;
      margin-bottom: 5px;
    }

    textarea {
      width: 100%;
      min-height: 72px;
      resize: vertical;
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      border: 1px solid var(--vscode-input-border, transparent);
      border-radius: 4px;
      padding: 8px 10px;
      font-family: inherit;
      font-size: inherit;
      outline: none;
    }

    textarea:focus {
      border-color: var(--vscode-focusBorder);
    }

    .budget-row {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }

    .budget-btn {
      padding: 4px 12px;
      border-radius: 4px;
      border: 1px solid var(--vscode-button-secondaryBorder, var(--vscode-contrastBorder, transparent));
      background: var(--vscode-button-secondaryBackground, var(--vscode-editor-inactiveSelectionBackground));
      color: var(--vscode-button-secondaryForeground, var(--vscode-foreground));
      cursor: pointer;
      font-family: inherit;
      font-size: 12px;
    }

    .budget-btn.active, .budget-btn:hover {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      border-color: transparent;
    }

    .budget-custom {
      width: 90px;
      padding: 4px 8px;
      border-radius: 4px;
      border: 1px solid var(--vscode-input-border, transparent);
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      font-family: inherit;
      font-size: 12px;
      outline: none;
    }

    .budget-custom:focus { border-color: var(--vscode-focusBorder); }

    .actions {
      display: flex;
      gap: 8px;
      margin-top: 14px;
    }

    button.primary {
      padding: 6px 18px;
      border-radius: 4px;
      border: none;
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      cursor: pointer;
      font-family: inherit;
      font-size: 13px;
      font-weight: 500;
    }

    button.primary:hover { background: var(--vscode-button-hoverBackground); }
    button.primary:disabled { opacity: .5; cursor: default; }

    button.secondary {
      padding: 6px 14px;
      border-radius: 4px;
      border: 1px solid var(--vscode-button-secondaryBorder, var(--vscode-contrastBorder, transparent));
      background: var(--vscode-button-secondaryBackground, transparent);
      color: var(--vscode-button-secondaryForeground, var(--vscode-foreground));
      cursor: pointer;
      font-family: inherit;
      font-size: 13px;
    }

    button.secondary:hover { background: var(--vscode-button-secondaryHoverBackground, var(--vscode-list-hoverBackground)); }
    button.secondary:disabled { opacity: .5; cursor: default; }

    .divider {
      border: none;
      border-top: 1px solid var(--vscode-editorWidget-border, var(--vscode-contrastBorder, rgba(128,128,128,.2)));
      margin: 20px 0;
    }

    .results-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 12px;
    }

    .results-title {
      font-size: 12px;
      font-weight: 600;
      opacity: .7;
      text-transform: uppercase;
      letter-spacing: .06em;
    }

    .results-summary {
      font-size: 11px;
      opacity: .6;
    }

    .file-card {
      border: 1px solid var(--vscode-editorWidget-border, rgba(128,128,128,.2));
      border-radius: 6px;
      margin-bottom: 8px;
      overflow: hidden;
    }

    .file-card-header {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 12px;
      background: var(--vscode-editor-background);
    }

    .file-card-header:hover {
      background: var(--vscode-list-hoverBackground);
    }

    .file-name {
      flex: 1;
      font-size: 12px;
      font-weight: 500;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .file-dir {
      font-size: 10px;
      opacity: 0.5;
    }

    .reason-badge {
      flex-shrink: 0;
      font-size: 10px;
      padding: 1px 7px;
      border-radius: 8px;
      font-weight: 500;
    }

    .reason-semantic  { background: rgba(155,89,182,.25); color: #c39bd3; }
    .reason-import    { background: rgba(26,188,156,.25);  color: #76d7c4; }
    .reason-test      { background: rgba(243,156,18,.25);  color: #f9e79f; }
    .reason-typedef   { background: rgba(127,140,141,.25); color: #aab7b8; }

    .file-tokens {
      font-size: 10px;
      opacity: .55;
      flex-shrink: 0;
    }

    .open-btn {
      flex-shrink: 0;
      padding: 2px 9px;
      border-radius: 3px;
      border: 1px solid var(--vscode-button-secondaryBorder, rgba(128,128,128,.4));
      background: transparent;
      color: var(--vscode-foreground);
      cursor: pointer;
      font-size: 10px;
      font-family: inherit;
    }

    .open-btn:hover { background: var(--vscode-list-hoverBackground); }

    .score-bar-wrap {
      height: 3px;
      background: var(--vscode-editor-inactiveSelectionBackground, rgba(128,128,128,.15));
    }

    .score-bar-fill {
      height: 100%;
      border-radius: 0 0 0 0;
      transition: width .3s ease;
    }

    .truncated-notice {
      font-size: 11px;
      opacity: .6;
      padding: 8px 12px;
      background: var(--vscode-inputValidation-warningBackground, rgba(243,156,18,.1));
      border-radius: 4px;
      margin-bottom: 8px;
    }

    .spinner {
      display: inline-block;
      width: 14px;
      height: 14px;
      border: 2px solid var(--vscode-foreground);
      border-top-color: transparent;
      border-radius: 50%;
      animation: spin .7s linear infinite;
      vertical-align: middle;
      margin-right: 6px;
    }

    @keyframes spin { to { transform: rotate(360deg); } }

    .error-box {
      padding: 10px 14px;
      background: var(--vscode-inputValidation-errorBackground);
      border: 1px solid var(--vscode-inputValidation-errorBorder);
      border-radius: 4px;
      font-size: 12px;
    }

    #results { display: none; }
    #loading { display: none; }
    #error-area { display: none; }

    ::-webkit-scrollbar { width: 4px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: var(--vscode-scrollbarSlider-background); border-radius: 2px; }
  </style>
</head>
<body>
  <h1>ContextForge <span class="badge">Query</span></h1>

  <div class="form-group">
    <label for="query">Task description</label>
    <textarea id="query" placeholder="e.g. add OAuth login with refresh token rotation…"></textarea>
  </div>

  <div class="form-group">
    <label>Token budget</label>
    <div class="budget-row">
      <button class="budget-btn" data-v="4000">4k</button>
      <button class="budget-btn${budget <= 8000 ? ' active' : ''}" data-v="8000">8k</button>
      <button class="budget-btn${budget === 16000 ? ' active' : ''}" data-v="16000">16k</button>
      <button class="budget-btn${budget === 32000 ? ' active' : ''}" data-v="32000">32k</button>
      <input class="budget-custom" type="number" id="custom-budget"
             placeholder="custom" min="1000" max="200000"/>
    </div>
  </div>

  <div class="actions">
    <button class="primary" id="submit">Find Context</button>
    <button class="secondary" id="export-btn" style="display:none">Export to Clipboard</button>
  </div>

  <div id="loading" style="margin-top:18px">
    <span class="spinner"></span> Ranking files…
  </div>

  <div id="error-area">
    <hr class="divider"/>
    <div class="error-box" id="error-msg"></div>
  </div>

  <div id="results">
    <hr class="divider"/>
    <div class="results-header">
      <span class="results-title">Results</span>
      <span class="results-summary" id="summary"></span>
    </div>
    <div id="truncated-notice" class="truncated-notice" style="display:none">
      ⚠ Bundle truncated — some files were excluded to fit the token budget.
    </div>
    <div id="file-list"></div>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    let currentBudget = ${budget};
    let currentMarkdown = '';

    const REASON_CLASS = {
      'semantic match': 'reason-semantic',
      'direct import':  'reason-import',
      'test file':      'reason-test',
      'type definition':'reason-typedef',
    };
    const REASON_COLOR = {
      'semantic match': '#9b59b6',
      'direct import':  '#1abc9c',
      'test file':      '#f39c12',
      'type definition':'#7f8c8d',
    };

    // ── Budget buttons ─────────────────────────────────────────────────────
    document.querySelectorAll('.budget-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.budget-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        currentBudget = parseInt(btn.dataset.v, 10);
        document.getElementById('custom-budget').value = '';
      });
    });

    document.getElementById('custom-budget').addEventListener('input', e => {
      const v = parseInt(e.target.value, 10);
      if (!isNaN(v) && v > 0) {
        currentBudget = v;
        document.querySelectorAll('.budget-btn').forEach(b => b.classList.remove('active'));
      }
    });

    // ── Submit ─────────────────────────────────────────────────────────────
    document.getElementById('submit').addEventListener('click', submitQuery);
    document.getElementById('query').addEventListener('keydown', e => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submitQuery();
    });

    function submitQuery() {
      const text = document.getElementById('query').value.trim();
      if (!text) return;
      vscode.postMessage({ type: 'query', text, budget: currentBudget });
    }

    // ── Export ─────────────────────────────────────────────────────────────
    document.getElementById('export-btn').addEventListener('click', () => {
      document.getElementById('export-btn').disabled = true;
      vscode.postMessage({ type: 'export', content: currentMarkdown });
    });

    // ── Message handler ────────────────────────────────────────────────────
    window.addEventListener('message', e => {
      const msg = e.data;
      switch (msg.type) {
        case 'loading':
          setLoading(true);
          break;
        case 'results':
          setLoading(false);
          renderResults(msg.bundle);
          currentMarkdown = msg.markdown || '';
          document.getElementById('export-btn').style.display = '';
          document.getElementById('export-btn').disabled = false;
          document.getElementById('error-area').style.display = 'none';
          break;
        case 'error':
          setLoading(false);
          document.getElementById('error-area').style.display = 'block';
          document.getElementById('error-msg').textContent = 'Error: ' + msg.message;
          document.getElementById('results').style.display = 'none';
          break;
        case 'exportDone':
          document.getElementById('export-btn').disabled = false;
          break;
      }
    });

    function setLoading(on) {
      document.getElementById('loading').style.display = on ? 'block' : 'none';
      document.getElementById('submit').disabled = on;
      if (on) {
        document.getElementById('results').style.display = 'none';
        document.getElementById('error-area').style.display = 'none';
      }
    }

    function renderResults(bundle) {
      document.getElementById('results').style.display = 'block';
      const { files, totalTokens, truncated } = bundle;

      document.getElementById('summary').textContent =
        files.length + ' files · ' + fmtK(totalTokens) + ' tokens';

      document.getElementById('truncated-notice').style.display =
        truncated ? 'block' : 'none';

      const list = document.getElementById('file-list');
      list.innerHTML = '';

      const maxScore = files.reduce((m, f) => Math.max(m, f.score || 0), 0.001);

      for (const f of files) {
        const scoreW = Math.round(((f.score || 0) / maxScore) * 100);
        const cls = REASON_CLASS[f.reason] || 'reason-typedef';
        const col = REASON_COLOR[f.reason] || '#7f8c8d';
        const name = basename(f.filePath);
        const dir  = dirpart(f.filePath);

        const card = document.createElement('div');
        card.className = 'file-card';
        card.innerHTML =
          '<div class="file-card-header">' +
            '<span class="file-name" title="' + esc(f.filePath) + '">' +
              esc(name) +
              (dir ? '<span class="file-dir"> — ' + esc(dir) + '</span>' : '') +
            '</span>' +
            '<span class="reason-badge ' + cls + '">' + esc(f.reason) + '</span>' +
            '<span class="file-tokens">' + fmtK(f.tokenCount) + ' tok</span>' +
            '<button class="open-btn" data-path="' + esc(f.filePath) + '">Open</button>' +
          '</div>' +
          '<div class="score-bar-wrap">' +
            '<div class="score-bar-fill" style="width:' + scoreW + '%;background:' + col + '"></div>' +
          '</div>';

        card.querySelector('.open-btn').addEventListener('click', ev => {
          ev.stopPropagation();
          vscode.postMessage({ type: 'openFile', filePath: f.filePath });
        });

        list.appendChild(card);
      }
    }

    function basename(p) { return p.split(/[\\/]/).pop() || p; }
    function dirpart(p) {
      const parts = p.replace(/\\\\/g, '/').split('/');
      return parts.length > 1 ? parts.slice(-2, -1)[0] : '';
    }
    function fmtK(n) { return n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n); }
    function esc(s) {
      return String(s)
        .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
        .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
    }
  </script>
</body>
</html>`;
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function getNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let nonce = '';
  for (let i = 0; i < 32; i++) nonce += chars[Math.floor(Math.random() * chars.length)];
  return nonce;
}

function buildMarkdown(files: Array<{ filePath: string; score: number; reason: string; tokenCount: number }>): string {
  const header = `# ContextForge Bundle\n**${files.length} files · ${files.reduce((s, f) => s + f.tokenCount, 0)} tokens**\n\n`;
  const blocks = files.map(f => {
    const ext = path.extname(f.filePath).slice(1);
    return `## ${f.filePath}\n\`\`\`${ext}\n<!-- file content not embedded here — use exportBundle command -->\n\`\`\`\n`;
  });
  return header + blocks.join('\n');
}

// ── Message types ─────────────────────────────────────────────────────────────

type WebviewMessage =
  | { type: 'query'; text: string; budget: number; seedFile?: string }
  | { type: 'openFile'; filePath: string }
  | { type: 'export'; content: string };

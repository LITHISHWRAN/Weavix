import * as vscode from 'vscode';

// ── Shared types ─────────────────────────────────────────────────────────────

export interface BudgetFile {
  filePath: string;
  tokenCount: number;
  reason: 'semantic match' | 'direct import' | 'test file' | 'type definition';
  score?: number;
}

export interface BudgetData {
  files: BudgetFile[];
  totalTokens: number;
  budget: number;
}

// ── Panel ────────────────────────────────────────────────────────────────────

export class BudgetPanel implements vscode.WebviewViewProvider {
  static readonly viewType = 'contextforge.budgetView';

  private view?: vscode.WebviewView;
  private fileCount = 0;

  constructor(private readonly extensionUri: vscode.Uri) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.extensionUri],
    };

    webviewView.webview.html = this.buildHtml();

    // Send initial idle state
    this.sendData({ files: [], totalTokens: 0, budget: 8000 });
  }

  /** Called from extension.ts after a query or active-editor change. */
  update(data: BudgetData): void {
    this.view?.webview.postMessage({ type: 'update', data });
  }

  /** Called after initial workspace index completes. */
  setFileCount(count: number): void {
    this.fileCount = count;
    this.view?.webview.postMessage({ type: 'fileCount', count });
  }

  private sendData(data: BudgetData): void {
    this.view?.webview.postMessage({ type: 'update', data });
  }

  private buildHtml(): string {
    const nonce = getNonce();
    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <meta http-equiv="Content-Security-Policy"
        content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline';"/>
  <meta name="viewport" content="width=device-width,initial-scale=1.0"/>
  <title>Token Budget</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

    body {
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      color: var(--vscode-foreground);
      background: var(--vscode-sideBar-background, var(--vscode-editor-background));
      padding: 10px;
      min-height: 100vh;
    }

    .idle {
      display: flex;
      align-items: center;
      justify-content: center;
      height: 120px;
      opacity: 0.5;
      font-size: 12px;
      text-align: center;
      line-height: 1.5;
    }

    .stats {
      display: grid;
      grid-template-columns: 1fr 1fr 1fr;
      gap: 6px;
      margin-bottom: 10px;
    }

    .stat-card {
      background: var(--vscode-editor-inactiveSelectionBackground, rgba(128,128,128,.1));
      border-radius: 4px;
      padding: 6px 8px;
      text-align: center;
    }

    .stat-value {
      font-size: 13px;
      font-weight: 600;
      color: var(--vscode-textLink-foreground);
    }

    .stat-label {
      font-size: 10px;
      opacity: 0.7;
      margin-top: 1px;
    }

    .bar-container {
      height: 18px;
      border-radius: 4px;
      overflow: hidden;
      background: var(--vscode-editor-inactiveSelectionBackground, rgba(128,128,128,.15));
      display: flex;
      margin-bottom: 10px;
    }

    .bar-segment {
      height: 100%;
      transition: width 0.3s ease;
      position: relative;
    }

    .bar-segment:hover::after {
      content: attr(data-tip);
      position: absolute;
      bottom: calc(100% + 4px);
      left: 50%;
      transform: translateX(-50%);
      background: var(--vscode-editorHoverWidget-background);
      border: 1px solid var(--vscode-editorHoverWidget-border);
      border-radius: 3px;
      padding: 3px 7px;
      font-size: 11px;
      white-space: nowrap;
      pointer-events: none;
      z-index: 100;
    }

    .legend {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 10px;
    }

    .legend-item {
      display: flex;
      align-items: center;
      gap: 4px;
      font-size: 10px;
      opacity: 0.8;
    }

    .legend-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      flex-shrink: 0;
    }

    .file-list {
      display: flex;
      flex-direction: column;
      gap: 3px;
      max-height: 280px;
      overflow-y: auto;
    }

    .file-row {
      display: flex;
      align-items: center;
      gap: 5px;
      padding: 3px 4px;
      border-radius: 3px;
      font-size: 11px;
    }

    .file-row:hover {
      background: var(--vscode-list-hoverBackground);
    }

    .file-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      flex-shrink: 0;
    }

    .file-name {
      flex: 1;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      opacity: 0.9;
    }

    .file-tokens {
      opacity: 0.55;
      white-space: nowrap;
      font-size: 10px;
    }

    .section-title {
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      opacity: 0.55;
      margin-bottom: 5px;
    }

    ::-webkit-scrollbar { width: 4px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: var(--vscode-scrollbarSlider-background); border-radius: 2px; }
  </style>
</head>
<body>
  <div id="idle" class="idle">
    Run a query or open a file<br>to see its token budget.
  </div>
  <div id="content" style="display:none">
    <div class="stats" id="stats"></div>
    <div class="bar-container" id="bar"></div>
    <div class="legend">
      <div class="legend-item"><div class="legend-dot" style="background:#9b59b6"></div>semantic</div>
      <div class="legend-item"><div class="legend-dot" style="background:#1abc9c"></div>import</div>
      <div class="legend-item"><div class="legend-dot" style="background:#f39c12"></div>test</div>
      <div class="legend-item"><div class="legend-dot" style="background:#7f8c8d"></div>type def</div>
    </div>
    <div class="section-title">Files</div>
    <div class="file-list" id="fileList"></div>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const COLORS = {
      'semantic match': '#9b59b6',
      'direct import':  '#1abc9c',
      'test file':      '#f39c12',
      'type definition':'#7f8c8d',
    };

    function basename(p) {
      return p.split(/[\\/]/).pop() || p;
    }

    function fmtK(n) {
      return n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n);
    }

    function render(data) {
      const { files, totalTokens, budget } = data;
      if (!files || files.length === 0) {
        document.getElementById('idle').style.display = 'flex';
        document.getElementById('content').style.display = 'none';
        return;
      }

      document.getElementById('idle').style.display = 'none';
      document.getElementById('content').style.display = 'block';

      // Stats row
      const pct = budget > 0 ? Math.round((totalTokens / budget) * 100) : 0;
      const savings = Math.max(0, 100 - pct);
      document.getElementById('stats').innerHTML =
        stat(fmtK(totalTokens) + ' / ' + fmtK(budget), 'tokens') +
        stat(String(files.length), 'files') +
        stat('~' + savings + '%', 'savings');

      // Stacked bar
      const bar = document.getElementById('bar');
      bar.innerHTML = '';
      for (const f of files) {
        const w = budget > 0 ? (f.tokenCount / budget) * 100 : 0;
        const seg = document.createElement('div');
        seg.className = 'bar-segment';
        seg.style.width = w + '%';
        seg.style.background = COLORS[f.reason] || '#7f8c8d';
        seg.setAttribute('data-tip', basename(f.filePath) + ' · ' + fmtK(f.tokenCount) + ' tok');
        bar.appendChild(seg);
      }

      // File list
      const list = document.getElementById('fileList');
      list.innerHTML = '';
      for (const f of files) {
        list.insertAdjacentHTML('beforeend',
          '<div class="file-row">' +
            '<div class="file-dot" style="background:' + (COLORS[f.reason] || '#7f8c8d') + '"></div>' +
            '<span class="file-name" title="' + f.filePath + '">' + basename(f.filePath) + '</span>' +
            '<span class="file-tokens">' + fmtK(f.tokenCount) + '</span>' +
          '</div>'
        );
      }
    }

    function stat(value, label) {
      return '<div class="stat-card"><div class="stat-value">' + value + '</div><div class="stat-label">' + label + '</div></div>';
    }

    window.addEventListener('message', e => {
      const msg = e.data;
      if (msg.type === 'update') render(msg.data);
    });
  </script>
</body>
</html>`;
  }
}

function getNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let nonce = '';
  for (let i = 0; i < 32; i++) nonce += chars[Math.floor(Math.random() * chars.length)];
  return nonce;
}

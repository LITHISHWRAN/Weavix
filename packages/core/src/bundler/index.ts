import { readFileSync } from 'node:fs';
import type { RankedBundle } from '../ranker/index.js';

function readFileSafe(filePath: string): string {
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

function fileExtension(filePath: string): string {
  const dot = filePath.lastIndexOf('.');
  return dot >= 0 ? filePath.slice(dot + 1) : '';
}

export function exportBundle(bundle: RankedBundle, format: 'markdown' | 'xml'): string {
  if (format === 'xml') {
    const fileBlocks = bundle.files
      .map(f => `  <file path="${f.filePath}"><![CDATA[${readFileSafe(f.filePath)}]]></file>`)
      .join('\n');
    return `<context>\n${fileBlocks}\n</context>`;
  }

  // Markdown
  const header = [
    `# Context Bundle`,
    `**Files:** ${bundle.files.length} | **Tokens:** ${bundle.totalTokens}${bundle.truncated ? ' _(truncated)_' : ''}`,
    '',
  ].join('\n');

  const blocks = bundle.files.map(f => {
    const ext = fileExtension(f.filePath);
    const content = readFileSafe(f.filePath);
    return [`## ${f.filePath}`, `\`\`\`${ext}`, content, '```', ''].join('\n');
  });

  return header + blocks.join('\n');
}

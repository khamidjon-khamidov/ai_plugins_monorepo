import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const pagesDir = path.join(rootDir, 'pages');

fs.mkdirSync(distDir, { recursive: true });
fs.mkdirSync(pagesDir, { recursive: true });

// 1. Bundle Node.js MCP stdio server -> dist/server.mjs
await esbuild.build({
  entryPoints: [path.join(rootDir, 'src', 'server', 'index.ts')],
  outfile: path.join(distDir, 'server.mjs'),
  bundle: true,
  minify: true,
  platform: 'node',
  format: 'esm',
  target: ['node20'],
  banner: {
    js: [
      '#!/usr/bin/env node',
      "import { createRequire as __createRequire } from 'node:module';",
      'const require = __createRequire(import.meta.url);',
    ].join('\n'),
  },
});
fs.chmodSync(path.join(distDir, 'server.mjs'), 0o755);

// 2. Bundle React 19 UI -> single-file HTML for MCP App (dist/board.html) AND GitHub Pages (pages/index.html)
const uiBuild = await esbuild.build({
  entryPoints: [path.join(rootDir, 'src', 'ui', 'main.tsx')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2022'],
  jsx: 'automatic',
  define: {
    'process.env.NODE_ENV': '"production"',
  },
  write: false,
});

const uiJs = uiBuild.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');
const css = fs.readFileSync(path.join(rootDir, 'src', 'ui', 'styles.css'), 'utf8');

function renderHtml({ staticMode }) {
  const bootScript = staticMode
    ? `<script>window.__DESIGN_BOARD_STATIC__=true;window.__DESIGN_BOARD_DATA_BASE__="./board-data";</script>`
    : '';
  return `<!DOCTYPE html>
<html lang="uz">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="light dark" />
  <title>Kashfiyotchim Design Board</title>
  <style>${css}</style>
  ${bootScript}
</head>
<body>
  <div id="root"></div>
  <script>${uiJs}</script>
</body>
</html>
`;
}

// Single-file MCP App UI (no external assets, satisfies strict default CSP)
fs.writeFileSync(path.join(distDir, 'board.html'), renderHtml({ staticMode: false }), 'utf8');

// Standalone GitHub Pages external viewer (zero login, reads ./board-data/manifest.json + PNGs)
fs.writeFileSync(path.join(pagesDir, 'index.html'), renderHtml({ staticMode: true }), 'utf8');
fs.writeFileSync(path.join(pagesDir, '.nojekyll'), '', 'utf8');

console.log('Built:');
console.log(`  - ${path.join(distDir, 'server.mjs')}`);
console.log(`  - ${path.join(distDir, 'board.html')}`);
console.log(`  - ${path.join(pagesDir, 'index.html')}`);

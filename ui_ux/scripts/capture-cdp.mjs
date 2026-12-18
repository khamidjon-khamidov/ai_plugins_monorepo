#!/usr/bin/env node
/**
 * Headless Chrome CDP screenshot runner for Kashfiyotchim Design Board.
 * Zero npm dependencies (uses Node 22 built-in WebSocket + fetch).
 *
 * Environment / CLI args:
 *   --screens-file <path>      Path to screens.json
 *   --out-dir <path>           Output dir (default: ~/.kashfiyotchim-board)
 *   --app <member|admin>       Which app group to capture in this pass
 *   --base-url <url>           Frontend base URL (e.g. http://localhost:5702)
 *   --screen <id>              Optional single screen id filter (repeatable)
 *   --running-challenge <id>   Resolved running challenge id
 *   --detail-user <id>         Resolved member user id for a-user-detail
 *   --chrome <path>            Chrome binary path
 */

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function parseArgs(argv) {
  const args = { screens: [] };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--screens-file') { args.screensFile = v; i++; }
    else if (k === '--out-dir') { args.outDir = v; i++; }
    else if (k === '--app') { args.app = v; i++; }
    else if (k === '--base-url') { args.baseUrl = v; i++; }
    else if (k === '--screen') { args.screens.push(v); i++; }
    else if (k === '--section') { args.section = v; i++; }
    else if (k === '--section-title') { args.sectionTitle = v; i++; }
    else if (k === '--running-challenge') { args.runningChallenge = v; i++; }
    else if (k === '--detail-user') { args.detailUser = v; i++; }
    else if (k === '--chrome') { args.chrome = v; i++; }
  }
  return args;
}

function findChrome(override) {
  const candidates = [
    override,
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('Google Chrome / Chromium not found. Set CHROME_PATH or pass --chrome.');
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function formatTashkentTimestamp(date = new Date()) {
  const fmt = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Tashkent',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return fmt.format(date).replace('T', ' ');
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.ws = null;
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', (err) => reject(err));
      ws.addEventListener('message', (evt) => {
        const msg = JSON.parse(String(evt.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
          else res(msg.result);
        } else if (msg.method) {
          const set = this.listeners.get(msg.method);
          if (set) {
            for (const fn of set) {
              try { fn(msg.params, msg.sessionId); } catch (e) { console.error(e); }
            }
          }
        }
      });
      ws.addEventListener('close', () => {
        for (const { reject: rej } of this.pending.values()) {
          rej(new Error('CDP WebSocket closed'));
        }
        this.pending.clear();
      });
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(fn);
    return () => this.listeners.get(method)?.delete(fn);
  }

  close() {
    try { this.ws?.close(); } catch {}
  }
}

async function launchChrome(chromeBin, userDataDir) {
  const proc = spawn(
    chromeBin,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-background-networking',
      '--disable-default-apps',
      '--disable-extensions',
      '--disable-sync',
      '--metrics-recording-only',
      '--no-first-run',
      '--mute-audio',
      '--hide-scrollbars',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => reject(new Error(`Chrome failed to start in 15s:\n${stderr}`)), 15000);
    proc.stderr.on('data', (chunk) => {
      const s = chunk.toString('utf8');
      stderr += s;
      const m = s.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (${code}):\n${stderr}`));
    });
  });

  return { proc, wsUrl };
}

function listExistingParts(dir, screenId) {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir);
  const numbered = entries
    .filter((f) => new RegExp(`^${escapeRegExp(screenId)}\\.\\d+\\.png$`).test(f))
    .sort((a, b) => {
      const na = parseInt(a.match(/\.(\d+)\.png$/)?.[1] || '0', 10);
      const nb = parseInt(b.match(/\.(\d+)\.png$/)?.[1] || '0', 10);
      return na - nb;
    });
  if (numbered.length > 0) return numbered;
  if (entries.includes(`${screenId}.png`)) return [`${screenId}.png`];
  return [];
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function rotateToPrevious(currentDir, previousDir, screenId) {
  const existingCurrent = listExistingParts(currentDir, screenId);
  if (existingCurrent.length === 0) {
    return listExistingParts(previousDir, screenId);
  }
  // Remove old previous files for this screen
  for (const oldPrev of listExistingParts(previousDir, screenId)) {
    fs.rmSync(path.join(previousDir, oldPrev), { force: true });
  }
  for (const file of existingCurrent) {
    fs.renameSync(path.join(currentDir, file), path.join(previousDir, file));
  }
  return existingCurrent;
}

const DISABLE_ANIMATIONS_JS = `
(() => {
  const style = document.createElement('style');
  style.id = '__design_board_no_anim__';
  style.textContent = \`
    *, *::before, *::after {
      animation-duration: 0.001ms !important;
      animation-delay: 0ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.001ms !important;
      transition-delay: 0ms !important;
      scroll-behavior: auto !important;
      caret-color: transparent !important;
    }
  \`;
  (document.head || document.documentElement).appendChild(style);
})();
`;

const SERIALIZE_FRAME_JS = `
(async (totalWidth, totalHeight) => {
  const assetCache = new Map();

  async function toDataUrl(url) {
    if (!url || url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('#')) return url;
    if (assetCache.has(url)) return assetCache.get(url);
    try {
      const abs = new URL(url, location.href).href;
      if (!abs.startsWith('http://127.0.0.1') && !abs.startsWith('http://localhost') && !abs.startsWith('https://')) {
        return url;
      }
      const res = await fetch(abs);
      if (!res.ok) return url;
      const blob = await res.blob();
      if (blob.size > 1_500_000) return url;
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      assetCache.set(url, dataUrl);
      return dataUrl;
    } catch {
      return url;
    }
  }

  // 1. Collect all CSS rules (Tailwind v4, custom styles, inline styles)
  let rawCssParts = [];
  for (const sheet of [...document.styleSheets]) {
    try {
      const rules = [...sheet.cssRules].map((r) => r.cssText).join('\\n');
      if (rules) rawCssParts.push(rules);
    } catch {
      if (sheet.href) {
        try {
          const r = await fetch(sheet.href);
          if (r.ok) rawCssParts.push(await r.text());
        } catch {}
      }
    }
  }
  let fullCss = rawCssParts.join('\\n');

  // Inline local url(...) references in CSS (images/SVGs/fonts)
  const urlMatches = [...fullCss.matchAll(/url\\((['"]?)([^)'"]+)\\1\\)/g)];
  const uniqueUrls = [...new Set(urlMatches.map((m) => m[2]).filter((u) => u && !u.startsWith('data:') && !u.startsWith('#')))];
  for (const u of uniqueUrls) {
    const inlined = await toDataUrl(u);
    if (inlined !== u) {
      fullCss = fullCss.split(u).join(inlined);
    }
  }

  // Extract @property / @font-face rules that Chromium requires at document scope for Shadow DOM
  const globalRules = [];
  fullCss = fullCss.replace(/@(font-face|property)[^{]*\\{[^}]*\\}/g, (match) => {
    globalRules.push(match);
    return match;
  });

  // Rewrite :root / html / body selectors so everything matches inside Shadow DOM
  const shadowCss = fullCss
    .replace(/:root\\b/g, ':host, .db-shadow-root')
    .replace(/(^|[},\\s])html\\b(?![-_a-zA-Z0-9])/g, '$1.db-shadow-root')
    .replace(/(^|[},\\s])body\\b(?![-_a-zA-Z0-9])/g, '$1.db-shadow-body');

  // 2. Clone live body DOM cleanly (preserving input values, canvases, and inlined images)
  const bodyClone = document.body.cloneNode(true);
  for (const bad of bodyClone.querySelectorAll('script, noscript, link[rel="modulepreload"]')) {
    bad.remove();
  }

  // Sync live form values into cloned attributes
  const origInputs = document.body.querySelectorAll('input, textarea, select');
  const cloneInputs = bodyClone.querySelectorAll('input, textarea, select');
  for (let i = 0; i < origInputs.length && i < cloneInputs.length; i++) {
    const o = origInputs[i];
    const c = cloneInputs[i];
    if (o.tagName === 'TEXTAREA') {
      c.textContent = o.value || '';
    } else if (o.tagName === 'INPUT') {
      if (o.type === 'checkbox' || o.type === 'radio') {
        if (o.checked) c.setAttribute('checked', '');
        else c.removeAttribute('checked');
      } else {
        c.setAttribute('value', o.value || '');
      }
    } else if (o.tagName === 'SELECT') {
      const opts = c.querySelectorAll('option');
      for (const opt of opts) {
        if (opt.value === o.value) opt.setAttribute('selected', '');
        else opt.removeAttribute('selected');
      }
    }
  }

  // Convert any <canvas> to data-url <img>
  const origCanvases = document.body.querySelectorAll('canvas');
  const cloneCanvases = bodyClone.querySelectorAll('canvas');
  for (let i = 0; i < origCanvases.length && i < cloneCanvases.length; i++) {
    try {
      const img = document.createElement('img');
      img.src = origCanvases[i].toDataURL('image/png');
      img.className = cloneCanvases[i].className;
      img.style.cssText = cloneCanvases[i].style.cssText;
      cloneCanvases[i].replaceWith(img);
    } catch {}
  }

  // Inline all <img> sources as data URLs
  const imgs = [...bodyClone.querySelectorAll('img')];
  for (const img of imgs) {
    const src = img.getAttribute('src');
    if (src && !src.startsWith('data:')) {
      const inlined = await toDataUrl(src);
      img.setAttribute('src', inlined);
    }
    img.removeAttribute('srcset');
    img.removeAttribute('loading');
  }

  // Inline SVG <image href="...">
  const svgImgs = [...bodyClone.querySelectorAll('image')];
  for (const si of svgImgs) {
    const href = si.getAttribute('href') || si.getAttribute('xlink:href');
    if (href && !href.startsWith('data:')) {
      const inlined = await toDataUrl(href);
      si.setAttribute('href', inlined);
    }
  }

  // Capture html & body inline styles + computed background so theme tokens match 1:1
  const htmlStyle = document.documentElement.getAttribute('style') || '';
  const htmlClass = document.documentElement.className || '';
  const bodyStyle = document.body.getAttribute('style') || '';
  const bodyClass = document.body.className || '';
  const bodyBg = getComputedStyle(document.body).backgroundColor || '';
  const bodyColor = getComputedStyle(document.body).color || '';
  const bodyFont = getComputedStyle(document.body).fontFamily || '';

  return {
    width: totalWidth,
    height: totalHeight,
    globalCss: globalRules.join('\\n'),
    shadowCss,
    htmlClass,
    htmlStyle,
    bodyClass,
    bodyStyle: [
      bodyStyle,
      bodyBg ? 'background-color:' + bodyBg : '',
      bodyColor ? 'color:' + bodyColor : '',
      bodyFont ? 'font-family:' + bodyFont : '',
    ].filter(Boolean).join(';'),
    bodyHtml: bodyClone.innerHTML,
  };
})
`;

const EXTRACT_LAYERS_JS = `
(() => {
  const SKIP_COMPONENTS = new Set([
    'RouterProvider', 'DataRouter', 'Router', 'RenderedRoute', 'Outlet', 'Routes', 'Route',
    'QueryClientProvider', 'App', 'Providers', 'Pages', 'BaseLayout', 'ErrorBoundary',
    'StrictMode', 'Suspense', 'Fragment', 'Provider', 'Consumer', 'Anonymous', 'Icon', 'LucideIcon'
  ]);

  function toHex(rgbStr) {
    if (!rgbStr || rgbStr === 'transparent' || rgbStr === 'none') return undefined;
    const m = rgbStr.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/);
    if (!m) return undefined;
    const r = Number(m[1]), g = Number(m[2]), b = Number(m[3]);
    const a = m[4] !== undefined ? Number(m[4]) : 1;
    if (a < 0.02) return undefined;
    const hex = '#' + [r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('');
    return a < 0.99 ? hex + Math.round(a * 255).toString(16).padStart(2, '0') : hex;
  }

  function cleanSpacing(top, right, bottom, left) {
    const vals = [top, right, bottom, left].map((v) => Math.round(parseFloat(v) || 0));
    if (vals.every((v) => v === 0)) return undefined;
    if (vals[0] === vals[1] && vals[1] === vals[2] && vals[2] === vals[3]) return vals[0] + 'px';
    if (vals[0] === vals[2] && vals[1] === vals[3]) return vals[0] + 'px ' + vals[1] + 'px';
    return vals.map((v) => v + 'px').join(' ');
  }

  function getFiber(el) {
    for (const k of Object.keys(el)) {
      if (k.startsWith('__reactFiber$')) return el[k];
    }
    return null;
  }

  function getComponentName(fiber) {
    if (!fiber) return null;
    let t = fiber.type;
    if (!t || typeof t === 'string') return null;
    if (typeof t === 'object') {
      t = t.render || t.type || t;
    }
    const name = (typeof t === 'function' ? (t.displayName || t.name) : (t && (t.displayName || t.name))) || '';
    if (!name || name.length < 2 || name.startsWith('_') || /^[a-z]/.test(name)) return null;
    if (SKIP_COMPONENTS.has(name)) return null;
    return name;
  }

  function getSourceFile(fiber) {
    let cur = fiber;
    let steps = 0;
    while (cur && steps < 18) {
      if (cur._debugSource && cur._debugSource.fileName) {
        const raw = String(cur._debugSource.fileName);
        const idx = raw.indexOf('/src/');
        const rel = idx >= 0 ? raw.slice(idx + 1) : raw.split('/').slice(-3).join('/');
        return cur._debugSource.lineNumber ? rel + ':' + cur._debugSource.lineNumber : rel;
      }
      if (cur._debugStack && cur._debugStack.stack) {
        const m = String(cur._debugStack.stack).match(/(src\\/[^\\s:)]+\\.tsx?:\\d+)/);
        if (m) return m[1];
      }
      cur = cur.return;
      steps++;
    }
    return undefined;
  }

  function getReactInfo(el) {
    const start = getFiber(el);
    if (!start) return { component: undefined, componentPath: [], sourceFile: undefined };
    const stack = [];
    let nearestSource;
    let cur = start.return;
    let steps = 0;
    while (cur && steps < 40) {
      const name = getComponentName(cur);
      if (name && (stack.length === 0 || stack[stack.length - 1] !== name)) {
        stack.push(name);
        if (!nearestSource) nearestSource = getSourceFile(cur);
      }
      cur = cur.return;
      steps++;
    }
    stack.reverse();
    return {
      component: stack[stack.length - 1],
      componentPath: stack.slice(-4),
      sourceFile: nearestSource,
    };
  }

  function directText(el) {
    let out = '';
    for (const node of el.childNodes) {
      if (node.nodeType === 3) {
        out += node.textContent || '';
      }
    }
    return out.replace(/\\s+/g, ' ').trim();
  }

  let seq = 1;
  let totalNodes = 0;
  const MAX_NODES = 220;

  function walk(el, parentComponent, parentRect) {
    if (!el || totalNodes >= MAX_NODES) return [];
    const tag = el.tagName ? el.tagName.toLowerCase() : '';
    if (!tag || tag === 'script' || tag === 'style' || tag === 'link' || tag === 'meta' || tag === 'noscript') {
      return [];
    }

    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) {
      return [];
    }

    const r = el.getBoundingClientRect();
    const w = Math.round(r.width);
    const h = Math.round(r.height);
    if (w < 4 || h < 4) return [];

    const x = Math.round(r.left + window.scrollX);
    const y = Math.round(r.top + window.scrollY);
    const rect = { x, y, w, h };

    const reactInfo = getReactInfo(el);
    const isComponentBoundary = Boolean(reactInfo.component && reactInfo.component !== parentComponent);
    const cls = typeof el.className === 'string' ? el.className : '';
    const bgHex = toHex(cs.backgroundColor);
    const borderW = parseFloat(cs.borderTopWidth) || 0;
    const borderHex = borderW > 0 ? toHex(cs.borderTopColor) : undefined;
    const radius = parseFloat(cs.borderTopLeftRadius) > 0 ? Math.round(parseFloat(cs.borderTopLeftRadius)) + 'px' : undefined;
    const pad = cleanSpacing(cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft);
    const gapVal = cs.gap && cs.gap !== 'normal' && parseFloat(cs.gap) > 0 ? Math.round(parseFloat(cs.gap)) + 'px' : undefined;
    const dText = directText(el);
    const fullText = (el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 80);

    const isInteractive = tag === 'button' || tag === 'a' || tag === 'input' || tag === 'select' || tag === 'textarea';
    const isHeadingOrText = ['h1', 'h2', 'h3', 'h4', 'p', 'label'].includes(tag) || (tag === 'span' && dText.length > 0 && el.children.length === 0);
    const isSemanticBox = ['main', 'header', 'nav', 'section', 'article', 'form', 'aside', 'dialog'].includes(tag);
    const isVisualCard = cls.includes('kk-card') || Boolean(bgHex && (radius || borderHex || pad));
    const isMedia = (tag === 'img' || tag === 'svg') && w >= 16 && h >= 16;

    // Don't descend inside SVG internals
    let children = [];
    if (tag !== 'svg' && tag !== 'img') {
      for (const child of el.children) {
        const sub = walk(child, reactInfo.component || parentComponent, rect);
        if (sub.length > 0) children.push(...sub);
      }
    }

    const sameAsParent =
      parentRect &&
      Math.abs(parentRect.x - x) <= 1 &&
      Math.abs(parentRect.y - y) <= 1 &&
      Math.abs(parentRect.w - w) <= 1 &&
      Math.abs(parentRect.h - h) <= 1;

    const keep =
      isComponentBoundary ||
      isInteractive ||
      isSemanticBox ||
      isVisualCard ||
      isMedia ||
      (isHeadingOrText && (dText.length > 0 || fullText.length > 0));

    // Collapse pure pass-through wrappers
    if (!keep || (sameAsParent && !isComponentBoundary && !isInteractive && !isHeadingOrText && children.length > 0)) {
      return children;
    }

    totalNodes++;
    const kind = isInteractive
      ? (tag === 'input' || tag === 'select' || tag === 'textarea' ? 'input' : 'button')
      : isComponentBoundary
        ? 'component'
        : isMedia
          ? 'image'
          : isHeadingOrText && children.length === 0
            ? 'text'
            : isSemanticBox || isVisualCard
              ? 'section'
              : 'container';

    const labelText = (dText || (children.length === 0 ? fullText : '')).slice(0, 44);
    let name = reactInfo.component && isComponentBoundary
      ? reactInfo.component
      : labelText
        ? (kind === 'button' ? 'Button · ' + labelText : labelText)
        : (tag === 'nav' ? 'BottomNav' : tag === 'header' ? 'Header' : tag);

    const styles = {};
    if (kind === 'text' || kind === 'button' || dText.length > 0) {
      const ff = (cs.fontFamily || '').split(',')[0].replace(/['"]/g, '').trim();
      if (ff) styles.fontFamily = ff;
      styles.fontSize = Math.round(parseFloat(cs.fontSize) || 14) + 'px';
      styles.fontWeight = cs.fontWeight;
      const lh = parseFloat(cs.lineHeight);
      if (!Number.isNaN(lh)) styles.lineHeight = Math.round(lh) + 'px';
      const col = toHex(cs.color);
      if (col) styles.color = col;
    }
    if (bgHex) styles.background = bgHex;
    if (radius) styles.borderRadius = radius;
    if (pad) styles.padding = pad;
    if (gapVal) styles.gap = gapVal;
    if (borderHex) styles.border = Math.round(borderW) + 'px solid ' + borderHex;

    const node = {
      id: 'n' + (seq++),
      name,
      ...(reactInfo.component ? { component: reactInfo.component } : {}),
      ...(reactInfo.componentPath.length > 0 ? { componentPath: reactInfo.componentPath } : {}),
      ...(reactInfo.sourceFile ? { sourceFile: reactInfo.sourceFile } : {}),
      tag,
      kind,
      ...(labelText ? { text: labelText } : {}),
      ...(cls ? { classes: cls.trim().split(/\\s+/).slice(0, 8).join(' ') } : {}),
      rect,
      styles,
      ...(children.length > 0 ? { children } : {}),
    };
    return [node];
  }

  const root = document.getElementById('root') || document.body;
  const nodes = walk(root, undefined, null);
  return { nodeCount: totalNodes, nodes };
})();
`;

async function captureScreen(cdp, screen, opts) {
  const { width, height, deviceScaleFactor, maxSliceHeight } = opts.viewport;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });

  let offFetch = null;
  try {
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('Network.enable', {}, sessionId);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor,
      mobile: true,
    }, sessionId);
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    }, sessionId);

    const initScript = [
      DISABLE_ANIMATIONS_JS,
      screen.setupJs ? `try { ${screen.setupJs} } catch (e) { console.error('setupJs error', e); }` : '',
    ].filter(Boolean).join('\n');

    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: initScript }, sessionId);

    if (screen.interceptJson) {
      await cdp.send('Fetch.enable', {
        patterns: [{ urlPattern: `*${screen.interceptJson.urlContains}*`, requestStage: 'Response' }],
      }, sessionId);

      offFetch = cdp.on('Fetch.requestPaused', async (params, sid) => {
        if (sid !== sessionId) return;
        try {
          if (params.responseStatusCode && params.responseStatusCode >= 200 && params.responseStatusCode < 300) {
            const bodyRes = await cdp.send('Fetch.getResponseBody', { requestId: params.requestId }, sessionId);
            const raw = bodyRes.base64Encoded
              ? Buffer.from(bodyRes.body, 'base64').toString('utf8')
              : bodyRes.body;
            const parsed = JSON.parse(raw);
            const patched = { ...parsed, ...screen.interceptJson.merge };
            const outBody = Buffer.from(JSON.stringify(patched), 'utf8').toString('base64');
            const headers = (params.responseHeaders || []).filter(
              (h) => h.name.toLowerCase() !== 'content-length'
            );
            await cdp.send('Fetch.fulfillRequest', {
              requestId: params.requestId,
              responseCode: params.responseStatusCode,
              responseHeaders: headers,
              body: outBody,
            }, sessionId);
          } else {
            await cdp.send('Fetch.continueRequest', { requestId: params.requestId }, sessionId);
          }
        } catch {
          try {
            await cdp.send('Fetch.continueRequest', { requestId: params.requestId }, sessionId);
          } catch {}
        }
      });
    }

    const resolvedPath = screen.path
      .replace(/\{\{RUNNING_CHALLENGE_ID\}\}/g, String(opts.runningChallenge || '1'))
      .replace(/\{\{DETAIL_USER_ID\}\}/g, String(opts.detailUser || '1'));
    const fullUrl = `${opts.baseUrl.replace(/\/$/, '')}${resolvedPath}`;

    const loadDone = new Promise((resolve) => {
      const off = cdp.on('Page.loadEventFired', (_p, sid) => {
        if (sid === sessionId) { off(); resolve(); }
      });
      setTimeout(() => { off(); resolve(); }, 15000);
    });

    await cdp.send('Page.navigate', { url: fullUrl }, sessionId);
    await loadDone;

    // Wait for loading states ("yuklanmoqda" / skeleton pulse) to settle
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const state = await cdp.send('Runtime.evaluate', {
        expression: `(() => {
          const text = (document.body?.innerText || '').trim();
          const hasLoader = /yuklanmoqda/i.test(text);
          const hasPulse = !!document.querySelector('.animate-pulse');
          return { len: text.length, hasLoader, hasPulse };
        })()`,
        returnByValue: true,
      }, sessionId);
      const val = state.result?.value;
      if (val && val.len > 20 && !val.hasLoader && !val.hasPulse) break;
      await sleep(250);
    }

    await sleep(screen.waitMs || 1200);

    // Ensure animation-disabling style is present even if head was replaced
    await cdp.send('Runtime.evaluate', { expression: DISABLE_ANIMATIONS_JS }, sessionId);

    if (screen.postLoadJs) {
      await cdp.send('Runtime.evaluate', {
        expression: `(() => { ${screen.postLoadJs} })()`,
        awaitPromise: true,
      }, sessionId);
      await sleep(screen.postWaitMs || 500);
    }

    // Wait for fonts & images
    await cdp.send('Runtime.evaluate', {
      expression: `(async () => {
        try { await document.fonts.ready; } catch {}
        const imgs = [...document.querySelectorAll('img')];
        await Promise.all(imgs.map((img) => img.complete ? null : new Promise((r) => {
          img.addEventListener('load', r, { once: true });
          img.addEventListener('error', r, { once: true });
          setTimeout(r, 2000);
        })));
      })()`,
      awaitPromise: true,
    }, sessionId);

    // Extract visible card/page headings as auto-fallback sections
    const headingEval = await cdp.send('Runtime.evaluate', {
      expression: `(() => {
        const seen = new Set();
        const out = [];
        for (const el of document.querySelectorAll('h1, h2, h3')) {
          const style = getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden') continue;
          const t = (el.textContent || '').replace(/\\s+/g, ' ').trim();
          if (t && t.length >= 2 && t.length <= 60 && !seen.has(t)) {
            seen.add(t);
            out.push(t);
          }
        }
        return out;
      })()`,
      returnByValue: true,
    }, sessionId);
    const detectedSections = Array.isArray(headingEval.result?.value) ? headingEval.result.value : [];

    // Measure full rendered document height
    const metricsEval = await cdp.send('Runtime.evaluate', {
      expression: `(() => {
        window.scrollTo(0, 0);
        const h = Math.max(
          document.documentElement.scrollHeight || 0,
          document.body?.scrollHeight || 0,
          844
        );
        return { width: ${width}, height: Math.ceil(h) };
      })()`,
      returnByValue: true,
    }, sessionId);
    const totalHeight = screen.clipToViewport
      ? Math.max(height, 844)
      : Math.max(844, metricsEval.result?.value?.height || 844);

    // Match emulated viewport height to full page height so fixed bottom tab bars
    // sit cleanly at the bottom instead of floating across middle cards.
    if (!screen.clipToViewport && totalHeight > height) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width,
        height: totalHeight,
        deviceScaleFactor,
        mobile: true,
      }, sessionId);
      await sleep(120);
    }

    // Extract Figma-style component & DOM layer tree at exact screenshot coordinates
    let layerCount = 0;
    let hasLayers = false;
    try {
      const layerEval = await cdp.send('Runtime.evaluate', {
        expression: EXTRACT_LAYERS_JS,
        returnByValue: true,
      }, sessionId);
      const val = layerEval.result?.value;
      if (val && Array.isArray(val.nodes) && val.nodes.length > 0) {
        const layersDoc = {
          version: 1,
          screenId: screen.id,
          width,
          height: totalHeight,
          capturedAt: formatTashkentTimestamp(new Date()),
          nodeCount: val.nodeCount || val.nodes.length,
          nodes: val.nodes,
        };
        fs.writeFileSync(
          path.join(opts.layersDir, `${screen.id}.json`),
          JSON.stringify(layersDoc, null, 2) + '\n',
          'utf8'
        );
        layerCount = layersDoc.nodeCount;
        hasLayers = true;
      }
    } catch (err) {
      console.error(`  warning: layer extraction failed for ${screen.id}:`, err?.message || err);
    }

    // Serialize real self-contained HTML/CSS/SVG DOM frame (for Shadow DOM rendering — zero PNGs!)
    let hasFrame = false;
    let hasPreviousFrame = false;
    try {
      const frameEval = await cdp.send('Runtime.evaluate', {
        expression: `(${SERIALIZE_FRAME_JS})(${width}, ${totalHeight})`,
        awaitPromise: true,
        returnByValue: true,
      }, sessionId);
      const fv = frameEval.result?.value;
      if (fv && fv.bodyHtml) {
        const curFramePath = path.join(opts.framesDir, `${screen.id}.json`);
        const prevFramePath = path.join(opts.framesPrevDir, `${screen.id}.json`);
        if (fs.existsSync(curFramePath)) {
          fs.copyFileSync(curFramePath, prevFramePath);
        }
        hasPreviousFrame = fs.existsSync(prevFramePath);

        // Deduplicate shared CSS & fonts into content-hashed files (10-20x smaller!)
        const sharedCssDir = opts.sharedFramesDir || opts.framesDir;
        const cleanShadowCss = (fv.shadowCss || '').replace(/@font-face[^{]*\{[^}]*\}/g, '');
        const styleHash = crypto.createHash('sha1').update(cleanShadowCss).digest('hex').slice(0, 10);
        const styleRef = `_style-${styleHash}.css`;
        const stylePath = path.join(sharedCssDir, styleRef);
        if (!fs.existsSync(stylePath)) {
          fs.writeFileSync(stylePath, cleanShadowCss, 'utf8');
        }

        let globalRef;
        if (fv.globalCss && fv.globalCss.trim()) {
          const gHash = crypto.createHash('sha1').update(fv.globalCss).digest('hex').slice(0, 10);
          globalRef = `_global-${gHash}.css`;
          const globalPath = path.join(sharedCssDir, globalRef);
          if (!fs.existsSync(globalPath)) {
            fs.writeFileSync(globalPath, fv.globalCss, 'utf8');
          }
        }

        const frameDoc = {
          version: 1,
          screenId: screen.id,
          capturedAt: formatTashkentTimestamp(new Date()),
          width: fv.width,
          height: fv.height,
          styleRef,
          ...(globalRef ? { globalRef } : {}),
          htmlClass: fv.htmlClass,
          htmlStyle: fv.htmlStyle,
          bodyClass: fv.bodyClass,
          bodyStyle: fv.bodyStyle,
          bodyHtml: fv.bodyHtml,
        };
        fs.writeFileSync(curFramePath, JSON.stringify(frameDoc), 'utf8');
        hasFrame = true;
      }
    } catch (err) {
      console.error(`  warning: frame serialization failed for ${screen.id}:`, err?.message || err);
    }

    // Rotate any existing current PNG(s) to previous/
    const previousParts = rotateToPrevious(opts.currentDir, opts.previousDir, screen.id);

    // Capture full height in <= maxSliceHeight (4096px) vertical slices at 1x
    const parts = [];
    if (totalHeight <= maxSliceHeight) {
      const shot = await cdp.send('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width, height: totalHeight, scale: 1 },
      }, sessionId);
      const filename = `${screen.id}.png`;
      fs.writeFileSync(path.join(opts.currentDir, filename), Buffer.from(shot.data, 'base64'));
      parts.push(filename);
    } else {
      let y = 0;
      let idx = 1;
      while (y < totalHeight) {
        const sliceH = Math.min(maxSliceHeight, totalHeight - y);
        const shot = await cdp.send('Page.captureScreenshot', {
          format: 'png',
          fromSurface: true,
          captureBeyondViewport: true,
          clip: { x: 0, y, width, height: sliceH, scale: 1 },
        }, sessionId);
        const filename = `${screen.id}.${idx}.png`;
        fs.writeFileSync(path.join(opts.currentDir, filename), Buffer.from(shot.data, 'base64'));
        parts.push(filename);
        y += sliceH;
        idx++;
      }
    }

    const sections =
      Array.isArray(screen.sections) && screen.sections.length > 0
        ? screen.sections
        : detectedSections;

    return {
      id: screen.id,
      app: screen.app,
      name: screen.name,
      path: resolvedPath,
      sections,
      detectedSections,
      capturedAt: formatTashkentTimestamp(new Date()),
      capturedEpochMs: Date.now(),
      width,
      height: totalHeight,
      parts,
      hasPrevious: previousParts.length > 0,
      previousParts,
      hasLayers,
      layerCount,
      hasFrame,
      hasPreviousFrame,
    };
  } finally {
    if (offFetch) offFetch();
    try { await cdp.send('Target.closeTarget', { targetId }); } catch {}
  }
}

async function main() {
  const args = parseArgs(process.argv);
  if (!args.screensFile || !args.app || !args.baseUrl) {
    console.error('Usage: capture-cdp.mjs --screens-file <path> --app <member|admin> --base-url <url> [--out-dir <dir>] [--screen <id>]');
    process.exit(1);
  }

  const outDir = args.outDir || path.join(os.homedir(), '.kashfiyotchim-board');
  const sectionId = args.section
    ? String(args.section).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
    : '';
  const targetRoot = sectionId ? path.join(outDir, 'sections', sectionId) : outDir;
  const sharedFramesDir = path.join(outDir, 'frames');
  const currentDir = path.join(targetRoot, 'current');
  const previousDir = path.join(targetRoot, 'previous');
  const layersDir = path.join(targetRoot, 'layers');
  const framesDir = path.join(targetRoot, 'frames');
  const framesPrevDir = path.join(targetRoot, 'frames-previous');
  fs.mkdirSync(sharedFramesDir, { recursive: true });
  fs.mkdirSync(currentDir, { recursive: true });
  fs.mkdirSync(previousDir, { recursive: true });
  fs.mkdirSync(layersDir, { recursive: true });
  fs.mkdirSync(framesDir, { recursive: true });
  fs.mkdirSync(framesPrevDir, { recursive: true });

  const config = JSON.parse(fs.readFileSync(args.screensFile, 'utf8'));
  const viewport = config.viewport || { width: 390, height: 844, deviceScaleFactor: 1, maxSliceHeight: 4096 };
  const allDefinitions = config.screens;

  let targets = allDefinitions.filter((s) => s.app === args.app);
  if (args.screens.length > 0) {
    const wanted = new Set(args.screens);
    targets = targets.filter((s) => wanted.has(s.id));
  }

  if (targets.length === 0) {
    process.exit(0);
  }

  const chromeBin = findChrome(args.chrome);
  const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-board-chrome-'));
  let proc = null;
  let cdp = null;

  try {
    const launched = await launchChrome(chromeBin, tmpProfile);
    proc = launched.proc;
    cdp = new CDPClient(launched.wsUrl);
    await cdp.connect();

    const capturedById = new Map();
    for (const screen of targets) {
      process.stdout.write(`  capturing ${screen.id} (${screen.name})... `);
      const result = await captureScreen(cdp, screen, {
        viewport,
        baseUrl: args.baseUrl,
        currentDir,
        previousDir,
        layersDir,
        framesDir,
        sharedFramesDir,
        framesPrevDir,
        runningChallenge: args.runningChallenge,
        detailUser: args.detailUser,
      });
      if (sectionId) result.featureSectionId = sectionId;
      capturedById.set(screen.id, result);
      console.log(`ok (${result.width}x${result.height}, ${result.layerCount || 0} layers, dom=${result.hasFrame ? 'yes' : 'no'})`);
    }

    // Merge into manifest.json atomically.
    // If --section is set, update/create that subsection under manifest.newFeatures without touching Current!
    const manifestPath = path.join(outDir, 'manifest.json');
    let oldManifest = null;
    if (fs.existsSync(manifestPath)) {
      try {
        oldManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      } catch {}
    }

    let mergedScreens = oldManifest?.screens || [];
    let newFeatures = Array.isArray(oldManifest?.newFeatures) ? [...oldManifest.newFeatures] : [];
    const nowIso = new Date().toISOString();
    const nowLocal = formatTashkentTimestamp(new Date());

    if (sectionId) {
      const idx = newFeatures.findIndex((nf) => nf.id === sectionId);
      const existingSection = idx >= 0 ? newFeatures[idx] : null;
      const existingById = new Map((existingSection?.screens || []).map((s) => [s.id, s]));
      for (const [sid, rec] of capturedById.entries()) {
        existingById.set(sid, rec);
      }
      // Preserve screens.json canonical ordering
      const orderedSectionScreens = [];
      for (const def of allDefinitions) {
        if (existingById.has(def.id)) {
          orderedSectionScreens.push(existingById.get(def.id));
          existingById.delete(def.id);
        }
      }
      for (const extra of existingById.values()) orderedSectionScreens.push(extra);

      const defaultTitle =
        args.sectionTitle ||
        existingSection?.title ||
        sectionId
          .split(/[-_]+/)
          .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
          .join(' ');

      const updatedSection = {
        id: sectionId,
        title: defaultTitle,
        createdAt: existingSection?.createdAt || nowLocal,
        updatedAt: nowLocal,
        screens: orderedSectionScreens,
      };
      if (idx >= 0) newFeatures[idx] = updatedSection;
      else newFeatures.push(updatedSection);
    } else {
      const existingMap = new Map(mergedScreens.map((item) => [item.id, item]));
      const nextScreens = [];
      for (const def of allDefinitions) {
        if (capturedById.has(def.id)) {
          nextScreens.push(capturedById.get(def.id));
        } else if (existingMap.has(def.id)) {
          const prev = existingMap.get(def.id);
          nextScreens.push({
            ...prev,
            hasPrevious: listExistingParts(previousDir, def.id).length > 0,
            previousParts: listExistingParts(previousDir, def.id),
          });
        }
      }
      mergedScreens = nextScreens;
    }

    const manifest = {
      version: 2,
      updatedAt: nowIso,
      updatedAtLocal: nowLocal,
      outputDir: outDir,
      screens: mergedScreens,
      newFeatures,
    };

    const tmpManifest = `${manifestPath}.tmp.${process.pid}`;
    fs.writeFileSync(tmpManifest, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    fs.renameSync(tmpManifest, manifestPath);
  } finally {
    cdp?.close();
    if (proc) {
      try { proc.kill('SIGTERM'); } catch {}
    }
    try { fs.rmSync(tmpProfile, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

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
  const currentDir = path.join(outDir, 'current');
  const previousDir = path.join(outDir, 'previous');
  fs.mkdirSync(currentDir, { recursive: true });
  fs.mkdirSync(previousDir, { recursive: true });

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
        runningChallenge: args.runningChallenge,
        detailUser: args.detailUser,
      });
      capturedById.set(screen.id, result);
      console.log(`ok (${result.width}x${result.height}, ${result.parts.length} part${result.parts.length > 1 ? 's' : ''})`);
    }

    // Merge into manifest.json atomically, preserving order from screens.json
    const manifestPath = path.join(outDir, 'manifest.json');
    let existingMap = new Map();
    if (fs.existsSync(manifestPath)) {
      try {
        const old = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        for (const item of old.screens || []) {
          existingMap.set(item.id, item);
        }
      } catch {}
    }

    const mergedScreens = [];
    for (const def of allDefinitions) {
      if (capturedById.has(def.id)) {
        mergedScreens.push(capturedById.get(def.id));
      } else if (existingMap.has(def.id)) {
        const prev = existingMap.get(def.id);
        mergedScreens.push({
          ...prev,
          hasPrevious: listExistingParts(previousDir, def.id).length > 0,
          previousParts: listExistingParts(previousDir, def.id),
        });
      }
    }

    const manifest = {
      version: 1,
      updatedAt: new Date().toISOString(),
      updatedAtLocal: formatTashkentTimestamp(new Date()),
      outputDir: outDir,
      screens: mergedScreens,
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

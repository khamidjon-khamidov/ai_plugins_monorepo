import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { BoardCommentRecord, BoardManifest, CommentStatus } from '../shared/types.js';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const APP_URI = 'ui://design-board/app.html';
const BOARD_DIR = process.env.DESIGN_BOARD_DIR || path.join(os.homedir(), '.kashfiyotchim-board');
const CAPTURE_SCRIPT =
  process.env.DESIGN_BOARD_CAPTURE || path.join(PLUGIN_ROOT, 'scripts', 'capture.sh');

const MANIFEST_PATH = path.join(BOARD_DIR, 'manifest.json');
const COMMENTS_PATH = path.join(BOARD_DIR, 'comments.json');

// Track previous capturedAt timestamps in-process so re-captures mark screens as "Yangilandi"
const seenCapturedAt = new Map<string, string>();
const updatedScreenIds = new Set<string>();

function ensureBoardDir(): void {
  fs.mkdirSync(BOARD_DIR, { recursive: true });
}

function readManifest(): { manifest: BoardManifest | null; mtimeMs: number } {
  try {
    const stat = fs.statSync(MANIFEST_PATH);
    const raw = fs.readFileSync(MANIFEST_PATH, 'utf8');
    const manifest = JSON.parse(raw) as BoardManifest;

    // Detect screens whose capturedAt advanced since we last observed them
    for (const s of manifest.screens || []) {
      const prev = seenCapturedAt.get(s.id);
      if (prev && prev !== s.capturedAt) {
        updatedScreenIds.add(s.id);
        markCommentsUpdatedForScreen(s.id);
      }
      seenCapturedAt.set(s.id, s.capturedAt);
    }

    return { manifest, mtimeMs: Math.floor(stat.mtimeMs) };
  } catch {
    return { manifest: null, mtimeMs: 0 };
  }
}

function readComments(): BoardCommentRecord[] {
  try {
    if (!fs.existsSync(COMMENTS_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(COMMENTS_PATH, 'utf8'));
    return Array.isArray(parsed) ? (parsed as BoardCommentRecord[]) : [];
  } catch {
    return [];
  }
}

function writeComments(records: BoardCommentRecord[]): void {
  ensureBoardDir();
  const tmp = `${COMMENTS_PATH}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(records, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, COMMENTS_PATH);
}

function markCommentsUpdatedForScreen(screenId: string): void {
  const comments = readComments();
  let changed = false;
  const now = new Date().toISOString();
  for (const item of comments) {
    if (item.screenId === screenId && item.status === 'sent') {
      item.status = 'updated';
      item.updatedAt = now;
      changed = true;
    }
  }
  if (changed) writeComments(comments);
}

function readBoardHtml(): string {
  const override = process.env.DESIGN_BOARD_APP_HTML;
  const htmlPath = override || path.join(PLUGIN_ROOT, 'dist', 'board.html');
  if (fs.existsSync(htmlPath)) {
    return fs.readFileSync(htmlPath, 'utf8');
  }
  return `<!doctype html><html lang="uz"><head><meta charset="utf-8"><title>Design Board</title></head><body><p>Design Board UI bundle missing at ${htmlPath}. Run <code>npm run build</code> in ui_ux/.</p></body></html>`;
}

function isSafeFilename(name: string): boolean {
  return /^[a-z0-9][a-z0-9._-]*\.png$/i.test(name) && !name.includes('..');
}

const server = new McpServer(
  {
    name: 'design-board',
    version: '1.0.0',
  },
  {
    capabilities: {
      resources: {},
      tools: {},
    },
  }
);

// 1. Register the MCP App UI resource
server.registerResource(
  'design-board-ui',
  APP_URI,
  {
    title: 'Kashfiyotchim Design Board',
    description: 'Interactive side-pane Design Board for Kashfiyotchim Member & Admin Mini App screens',
    mimeType: 'text/html;profile=mcp-app',
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  } as any,
  async () => ({
    contents: [
      {
        uri: APP_URI,
        mimeType: 'text/html;profile=mcp-app',
        text: readBoardHtml(),
      },
    ],
  })
);

// 2. Main entrypoint tool: opens Design Board in Antigravity side pane or full sidebar view
server.registerTool(
  'open_board',
  {
    title: 'Design Board',
    description:
      'Opens the Kashfiyotchim Design Board panel displaying all 19 Member & Admin Mini App screens with section comments and Oldin/Keyin comparison.',
    inputSchema: {
      filter: z.enum(['all', 'member', 'admin']).optional().describe('Initial app filter'),
      screenId: z.string().optional().describe('Optional screen id to highlight/scroll to'),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Design Board' },
          { type: 'global', title: 'Design Board' },
        ],
      },
    } as Record<string, unknown>,
  },
  async (args) => {
    const { manifest, mtimeMs } = readManifest();
    const comments = readComments();
    const screenCount = manifest?.screens.length ?? 0;
    const memberCount = manifest?.screens.filter((s) => s.app === 'member').length ?? 0;
    const adminCount = manifest?.screens.filter((s) => s.app === 'admin').length ?? 0;

    return {
      content: [
        {
          type: 'text' as const,
          text:
            screenCount > 0
              ? `Design Board opened (${screenCount} screens: ${memberCount} Member, ${adminCount} Admin; last updated ${manifest?.updatedAtLocal}).`
              : `Design Board opened. No captured screens found in ${BOARD_DIR} yet — run capture_screens or capture.sh --all.`,
        },
      ],
      structuredContent: {
        initialFilter: args.filter || 'all',
        focusScreenId: args.screenId || null,
        manifest,
        manifestMtimeMs: mtimeMs,
        comments,
        updatedScreenIds: [...updatedScreenIds],
        boardDir: BOARD_DIR,
        captureScriptPath: CAPTURE_SCRIPT,
      },
    };
  }
);

// 3. Capture tool (callable by both agent and app UI)
server.registerTool(
  'capture_screens',
  {
    title: 'Capture Kashfiyotchim Screens',
    description:
      'Runs the isolated Kashfiyotchim capture script against a temporary shifted DB copy (:8091/:5702/:5703) without touching the user running stack.',
    inputSchema: {
      screenId: z.string().optional().describe('Single screen id (e.g. m-home). Omit or set all=true to capture all 19 screens.'),
      all: z.boolean().optional().describe('Capture all 19 Member & Admin screens'),
    },
  },
  async (args) => {
    const cliArgs = args.screenId && !args.all ? ['--screen', args.screenId] : ['--all'];
    try {
      const { stdout, stderr } = await execFileAsync('bash', [CAPTURE_SCRIPT, ...cliArgs], {
        timeout: 300_000,
        maxBuffer: 10 * 1024 * 1024,
        env: { ...process.env, DESIGN_BOARD_DIR: BOARD_DIR },
      });
      if (args.screenId) {
        updatedScreenIds.add(args.screenId);
        markCommentsUpdatedForScreen(args.screenId);
      }
      const { manifest, mtimeMs } = readManifest();
      return {
        content: [
          {
            type: 'text' as const,
            text: `Capture completed (${cliArgs.join(' ')}).\n${stdout.trim()}`,
          },
        ],
        structuredContent: {
          ok: true,
          manifest,
          manifestMtimeMs: mtimeMs,
          comments: readComments(),
          updatedScreenIds: [...updatedScreenIds],
          stdout: stdout.trim(),
          stderr: stderr.trim(),
        },
      };
    } catch (err: any) {
      return {
        isError: true,
        content: [
          {
            type: 'text' as const,
            text: `Capture failed: ${err?.message || String(err)}\n${err?.stderr || ''}`.trim(),
          },
        ],
        structuredContent: {
          ok: false,
          error: err?.message || String(err),
          stderr: err?.stderr || '',
        },
      };
    }
  }
);

// 4. App-only tool: lightweight 3s polling of manifest.json mtime + state
server.registerTool(
  'app_get_board_state',
  {
    title: 'Get Design Board State',
    description: 'Returns manifest metadata & comments; skips full payload when mtimeMs is unchanged.',
    inputSchema: {
      knownMtimeMs: z.number().optional(),
      force: z.boolean().optional(),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    } as Record<string, unknown>,
  },
  async (args) => {
    let currentMtime = 0;
    try {
      currentMtime = Math.floor(fs.statSync(MANIFEST_PATH).mtimeMs);
    } catch {
      currentMtime = 0;
    }

    if (!args.force && args.knownMtimeMs && args.knownMtimeMs === currentMtime && currentMtime > 0) {
      return {
        content: [{ type: 'text' as const, text: 'unchanged' }],
        structuredContent: {
          unchanged: true,
          manifestMtimeMs: currentMtime,
        },
      };
    }

    const { manifest, mtimeMs } = readManifest();
    return {
      content: [{ type: 'text' as const, text: 'state loaded' }],
      structuredContent: {
        unchanged: false,
        manifest,
        manifestMtimeMs: mtimeMs,
        comments: readComments(),
        updatedScreenIds: [...updatedScreenIds],
        boardDir: BOARD_DIR,
        captureScriptPath: CAPTURE_SCRIPT,
      },
    };
  }
);

// 5. App-only tool: lazy-load one PNG slice at a time (keeps memory & trajectory small)
server.registerTool(
  'app_get_screen_image',
  {
    title: 'Load Screen Image Part',
    description: 'Reads a single PNG slice from ~/.kashfiyotchim-board/{current|previous}/ as a data URL.',
    inputSchema: {
      version: z.enum(['current', 'previous']),
      part: z.string(),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    } as Record<string, unknown>,
  },
  async (args) => {
    if (!isSafeFilename(args.part)) {
      return {
        isError: true,
        content: [{ type: 'text' as const, text: 'Invalid image filename' }],
      };
    }
    const imgPath = path.join(BOARD_DIR, args.version, args.part);
    if (!fs.existsSync(imgPath)) {
      return {
        isError: true,
        content: [{ type: 'text' as const, text: `Image not found: ${args.version}/${args.part}` }],
      };
    }
    const bytes = fs.readFileSync(imgPath);
    const dataUrl = `data:image/png;base64,${bytes.toString('base64')}`;
    return {
      content: [{ type: 'text' as const, text: `${args.version}/${args.part} (${bytes.length} bytes)` }],
      structuredContent: {
        version: args.version,
        part: args.part,
        byteLength: bytes.length,
        dataUrl,
      },
    };
  }
);

// 6. App-only tool: persist comment record
server.registerTool(
  'app_save_comment',
  {
    title: 'Save Design Board Comment',
    description: 'Persists a Design Board comment & queue status in comments.json.',
    inputSchema: {
      record: z.object({
        id: z.string(),
        screenId: z.string(),
        screenName: z.string(),
        section: z.string().optional(),
        comment: z.string(),
        capturedAt: z.string(),
        messageText: z.string(),
        status: z.enum(['queued', 'sent', 'updated']),
        createdAt: z.string(),
        sentAt: z.string().optional(),
        updatedAt: z.string().optional(),
      }),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    } as Record<string, unknown>,
  },
  async (args) => {
    const comments = readComments();
    const idx = comments.findIndex((c) => c.id === args.record.id);
    if (idx >= 0) comments[idx] = args.record;
    else comments.push(args.record);
    writeComments(comments.slice(-200));
    return {
      content: [{ type: 'text' as const, text: `Saved comment ${args.record.id}` }],
      structuredContent: { comments: readComments() },
    };
  }
);

// 7. App-only tool: update comment status or clear updated badge
server.registerTool(
  'app_update_comment_status',
  {
    title: 'Update Comment Status',
    description: 'Updates a comment status (queued -> sent -> updated) or acknowledges a screen update.',
    inputSchema: {
      id: z.string().optional(),
      status: z.enum(['queued', 'sent', 'updated']).optional(),
      acknowledgeScreenId: z.string().optional(),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    } as Record<string, unknown>,
  },
  async (args) => {
    if (args.acknowledgeScreenId) {
      updatedScreenIds.delete(args.acknowledgeScreenId);
    }
    if (args.id && args.status) {
      const comments = readComments();
      const target = comments.find((c) => c.id === args.id);
      if (target) {
        target.status = args.status;
        if (args.status === 'sent') target.sentAt = new Date().toISOString();
        if (args.status === 'updated') target.updatedAt = new Date().toISOString();
        writeComments(comments);
      }
    }
    return {
      content: [{ type: 'text' as const, text: 'updated' }],
      structuredContent: {
        comments: readComments(),
        updatedScreenIds: [...updatedScreenIds],
      },
    };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('[design-board] fatal error:', err);
  process.exit(1);
});

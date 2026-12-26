import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { z } from 'zod';
import type {
  BoardCommentRecord,
  BoardManifest,
  BoardScreen,
  CommentStatus,
  ProjectGroupDef,
  ProjectSummary,
} from '../shared/types.js';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const APP_URI = 'ui://design-board/app.html';
const PROJECTS_CONFIG_PATH = path.join(PLUGIN_ROOT, 'scripts', 'projects.json');

interface ProjectConfigEntry {
  id: string;
  name: string;
  tagline: string;
  status: 'active' | 'planned';
  accentColor: string;
  platform: string;
  boardDir: string;
  repoPath?: string;
  fallbackRepoPaths?: string[];
  screenshotsSubdir?: string;
  captureScript?: string;
  syncScript?: string;
  captureCommandTemplate?: string;
  codeHint?: string;
  groups: ProjectGroupDef[];
  features?: Array<{ id: string; label: string; group?: string; color: string }>;
  screenFeatureMap?: Record<string, string>;
}

interface ProjectsConfig {
  version: number;
  defaultProjectId: string;
  projects: ProjectConfigEntry[];
}

function expandHome(p: string): string {
  if (!p) return p;
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

function loadProjectsConfig(): ProjectsConfig {
  try {
    const raw = fs.readFileSync(PROJECTS_CONFIG_PATH, 'utf8');
    return JSON.parse(raw) as ProjectsConfig;
  } catch {
    return {
      version: 2,
      defaultProjectId: 'kashfiyotchim',
      projects: [
        {
          id: 'kashfiyotchim',
          name: 'Kashfiyotchim',
          tagline: 'Member & Admin Telegram Mini Apps',
          status: 'active',
          accentColor: '#2465bf',
          platform: 'Telegram Mini App · React/TS',
          boardDir: '~/.kashfiyotchim-board',
          captureScript: 'scripts/capture.sh',
          groups: [
            { id: 'member', label: 'Member', color: '#2465bf' },
            { id: 'admin', label: 'Admin', color: '#7c3aed' },
          ],
        },
      ],
    };
  }
}

function getProjectConfig(projectId?: string): ProjectConfigEntry {
  const cfg = loadProjectsConfig();
  const id = projectId || cfg.defaultProjectId || 'kashfiyotchim';
  return cfg.projects.find((p) => p.id === id) || cfg.projects[0];
}

function getBoardDir(project: ProjectConfigEntry): string {
  if (project.id === 'kashfiyotchim' && process.env.DESIGN_BOARD_DIR) {
    return process.env.DESIGN_BOARD_DIR;
  }
  return expandHome(project.boardDir);
}

// Track capturedAt per project:screen to detect updates
const seenCapturedAt = new Map<string, string>();
const updatedScreensByProject = new Map<string, Set<string>>();

function getUpdatedSet(projectId: string): Set<string> {
  let set = updatedScreensByProject.get(projectId);
  if (!set) {
    set = new Set();
    updatedScreensByProject.set(projectId, set);
  }
  return set;
}

function normalizeScreen(raw: any, project: ProjectConfigEntry): BoardScreen {
  const group = raw.group || raw.app || project.groups[0]?.id || 'main';
  const feature = raw.feature || project.screenFeatureMap?.[raw.id] || group;
  return {
    ...raw,
    group,
    feature,
    app: raw.app || group,
    sections: Array.isArray(raw.sections) ? raw.sections : [],
    parts: Array.isArray(raw.parts) ? raw.parts : [`${raw.id}.png`],
    hasPrevious: Boolean(raw.hasPrevious),
    previousParts: Array.isArray(raw.previousParts) ? raw.previousParts : [],
  };
}

function isSafeSectionId(id?: string): id is string {
  return typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,60}$/i.test(id);
}

function getSectionAssetRoot(project: ProjectConfigEntry, sectionId?: string): string {
  const base = getBoardDir(project);
  return isSafeSectionId(sectionId) ? path.join(base, 'sections', sectionId) : base;
}

function readManifestForProject(project: ProjectConfigEntry): {
  manifest: BoardManifest | null;
  mtimeMs: number;
} {
  const boardDir = getBoardDir(project);
  const manifestPath = path.join(boardDir, 'manifest.json');
  try {
    const stat = fs.statSync(manifestPath);
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const screens: BoardScreen[] = (parsed.screens || []).map((s: any) => normalizeScreen(s, project));
    const newFeatures = Array.isArray(parsed.newFeatures)
      ? parsed.newFeatures
          .filter((nf: any) => nf && isSafeSectionId(nf.id))
          .map((nf: any) => ({
            id: String(nf.id),
            title: String(nf.title || nf.id),
            createdAt: String(nf.createdAt || parsed.updatedAtLocal || ''),
            updatedAt: String(nf.updatedAt || parsed.updatedAtLocal || ''),
            screens: (nf.screens || []).map((s: any) => ({
              ...normalizeScreen(s, project),
              featureSectionId: String(nf.id),
            })),
          }))
      : [];

    const manifest: BoardManifest = {
      version: parsed.version || 2,
      projectId: project.id,
      projectName: project.name,
      updatedAt: parsed.updatedAt || new Date(stat.mtimeMs).toISOString(),
      updatedAtLocal: parsed.updatedAtLocal || '',
      groups: parsed.groups || project.groups,
      features: parsed.features || project.features || project.groups.map((g) => ({ ...g, group: g.id })),
      screens,
      newFeatures,
    };

    const updatedSet = getUpdatedSet(project.id);
    for (const s of screens) {
      const key = `${project.id}:${s.id}`;
      const prev = seenCapturedAt.get(key);
      if (prev && prev !== s.capturedAt) {
        updatedSet.add(s.id);
        markCommentsUpdatedForScreen(project, s.id);
      }
      seenCapturedAt.set(key, s.capturedAt);
    }
    for (const nf of newFeatures) {
      for (const s of nf.screens) {
        const key = `${project.id}:${nf.id}:${s.id}`;
        const prev = seenCapturedAt.get(key);
        if (prev && prev !== s.capturedAt) {
          updatedSet.add(`${nf.id}:${s.id}`);
          markCommentsUpdatedForScreen(project, s.id);
        }
        seenCapturedAt.set(key, s.capturedAt);
      }
    }

    return { manifest, mtimeMs: Math.floor(stat.mtimeMs) };
  } catch {
    return { manifest: null, mtimeMs: 0 };
  }
}

function readComments(project: ProjectConfigEntry): BoardCommentRecord[] {
  const commentsPath = path.join(getBoardDir(project), 'comments.json');
  try {
    if (!fs.existsSync(commentsPath)) return [];
    const parsed = JSON.parse(fs.readFileSync(commentsPath, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item: any, idx: number) => ({
      ...item,
      projectId: item.projectId || project.id,
      pinNumber: typeof item.pinNumber === 'number' ? item.pinNumber : idx + 1,
      resolved: Boolean(item.resolved),
      replies: Array.isArray(item.replies) ? item.replies : [],
    }));
  } catch {
    return [];
  }
}

function writeComments(project: ProjectConfigEntry, records: BoardCommentRecord[]): void {
  const boardDir = getBoardDir(project);
  fs.mkdirSync(boardDir, { recursive: true });
  const commentsPath = path.join(boardDir, 'comments.json');
  const tmp = `${commentsPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(records, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, commentsPath);
}

function markCommentsUpdatedForScreen(project: ProjectConfigEntry, screenId: string): void {
  const comments = readComments(project);
  let changed = false;
  const now = new Date().toISOString();
  for (const item of comments) {
    if (item.screenId === screenId && item.status === 'sent') {
      item.status = 'updated';
      item.updatedAt = now;
      changed = true;
    }
  }
  if (changed) writeComments(project, comments);
}

function listProjectSummaries(): ProjectSummary[] {
  const cfg = loadProjectsConfig();
  return cfg.projects.map((p) => {
    const { manifest } = readManifestForProject(p);
    return {
      id: p.id,
      name: p.name,
      tagline: p.tagline,
      status: p.status,
      accentColor: p.accentColor,
      platform: p.platform,
      codeHint: p.codeHint,
      captureCommandTemplate: p.captureCommandTemplate,
      groups: manifest?.groups || p.groups,
      features: manifest?.features || p.features || [],
      screenCount: manifest?.screens.length ?? 0,
      updatedAtLocal: manifest?.updatedAtLocal,
    };
  });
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
    version: '2.0.0',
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
    title: 'Design Board Canvas',
    description: 'Figma-like infinite canvas Design Board for multiple projects (Kashfiyotchim, Goal Tracker, and more)',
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

// 2. Main entrypoint tool: opens Design Board canvas in Antigravity side pane or full sidebar view
server.registerTool(
  'open_board',
  {
    title: 'Design Board',
    description:
      'Opens the Figma-style multi-project Design Board canvas (Kashfiyotchim, Goal Tracker, and more) with collapsible Sections and batched To Do pins.',
    inputSchema: {
      projectId: z
        .string()
        .optional()
        .describe('Project id to open (e.g. "kashfiyotchim" or "goal-tracker"). Defaults to kashfiyotchim.'),
      group: z.string().optional().describe('Optional group filter (e.g. member, admin, todo, goals, notes)'),
      screenId: z.string().optional().describe('Optional screen id to focus on the canvas'),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Design Board', hideFloatingComposer: true },
          { type: 'global', title: 'Design Board' },
        ],
      },
    } as Record<string, unknown>,
  },
  async (args) => {
    const project = getProjectConfig(args.projectId);
    const { manifest, mtimeMs } = readManifestForProject(project);
    const comments = readComments(project);
    const projects = listProjectSummaries();
    const screenCount = manifest?.screens.length ?? 0;

    return {
      content: [
        {
          type: 'text' as const,
          text: `Design Board opened on ${project.name} (${screenCount} screens). Available projects: ${projects
            .map((p) => `${p.name} (${p.screenCount})`)
            .join(', ')}.`,
        },
      ],
      structuredContent: {
        activeProjectId: project.id,
        projects,
        initialGroup: args.group || 'all',
        focusScreenId: args.screenId || null,
        manifest,
        manifestMtimeMs: mtimeMs,
        comments,
        updatedScreenIds: [...getUpdatedSet(project.id)],
      },
    };
  }
);

// 3. Capture / sync screens for a project
server.registerTool(
  'capture_screens',
  {
    title: 'Capture or Sync Project Screens',
    description:
      'Re-captures Kashfiyotchim screens (isolated DB/ports) or syncs Goal Tracker screenshots into the Design Board.',
    inputSchema: {
      projectId: z.string().optional().describe('Project id ("kashfiyotchim" or "goal-tracker")'),
      screenId: z.string().optional().describe('Single screen id (e.g. m-home). Omit or set all=true for all screens.'),
      all: z.boolean().optional().describe('Capture/sync all screens for the project'),
      sectionId: z.string().optional().describe('Optional New Features subsection slug (updates in place if it exists)'),
      sectionTitle: z.string().optional().describe('Optional display title for a new subsection under New Features'),
    },
  },
  async (args) => {
    const project = getProjectConfig(args.projectId);
    try {
      let stdout = '';
      let stderr = '';

      if (project.captureScript) {
        const scriptPath = path.join(PLUGIN_ROOT, project.captureScript);
        const cliArgs = args.screenId && !args.all ? ['--screen', args.screenId] : ['--all'];
        if (isSafeSectionId(args.sectionId)) {
          cliArgs.push('--section', args.sectionId);
          if (args.sectionTitle) cliArgs.push('--section-title', args.sectionTitle);
        }
        const res = await execFileAsync('bash', [scriptPath, ...cliArgs], {
          timeout: 300_000,
          maxBuffer: 10 * 1024 * 1024,
          env: { ...process.env, DESIGN_BOARD_DIR: getBoardDir(project) },
        });
        stdout = res.stdout;
        stderr = res.stderr;
      } else if (project.syncScript) {
        const scriptPath = path.join(PLUGIN_ROOT, project.syncScript);
        const cliArgs = ['--out', getBoardDir(project), '--export'];
        if (args.screenId && !args.all) {
          cliArgs.push('--screens', args.screenId);
        }
        if (isSafeSectionId(args.sectionId)) {
          cliArgs.push('--section', args.sectionId);
          if (args.sectionTitle) cliArgs.push('--section-title', args.sectionTitle);
        }
        const res = await execFileAsync('node', [scriptPath, ...cliArgs], {
          timeout: 180_000,
          maxBuffer: 10 * 1024 * 1024,
        });
        stdout = res.stdout;
        stderr = res.stderr;
      } else {
        throw new Error(`No capture or sync script configured for project '${project.id}'.`);
      }

      if (args.screenId) {
        getUpdatedSet(project.id).add(args.screenId);
        markCommentsUpdatedForScreen(project, args.screenId);
      }

      const { manifest, mtimeMs } = readManifestForProject(project);
      return {
        content: [
          {
            type: 'text' as const,
            text: `${project.name} capture/sync completed.\n${stdout.trim()}`,
          },
        ],
        structuredContent: {
          ok: true,
          activeProjectId: project.id,
          projects: listProjectSummaries(),
          manifest,
          manifestMtimeMs: mtimeMs,
          comments: readComments(project),
          updatedScreenIds: [...getUpdatedSet(project.id)],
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
            text: `Capture/sync failed for ${project.name}: ${err?.message || String(err)}\n${err?.stderr || ''}`.trim(),
          },
        ],
        structuredContent: {
          ok: false,
          error: err?.message || String(err),
        },
      };
    }
  }
);

// 4. App-only tool: poll manifest.json mtime & switch projects
server.registerTool(
  'app_get_board_state',
  {
    title: 'Get Multi-Project Board State',
    description: 'Returns projects list, manifest metadata, and comments for projectId; skips payload when mtime unchanged.',
    inputSchema: {
      projectId: z.string().optional(),
      knownMtimeMs: z.number().optional(),
      force: z.boolean().optional(),
    },
    _meta: {
      ui: { visibility: ['app'] },
    } as Record<string, unknown>,
  },
  async (args) => {
    const project = getProjectConfig(args.projectId);
    const manifestPath = path.join(getBoardDir(project), 'manifest.json');
    let currentMtime = 0;
    try {
      currentMtime = Math.floor(fs.statSync(manifestPath).mtimeMs);
    } catch {
      currentMtime = 0;
    }

    if (!args.force && args.knownMtimeMs && args.knownMtimeMs === currentMtime && currentMtime > 0) {
      return {
        content: [{ type: 'text' as const, text: 'unchanged' }],
        structuredContent: {
          unchanged: true,
          activeProjectId: project.id,
          manifestMtimeMs: currentMtime,
        },
      };
    }

    const { manifest, mtimeMs } = readManifestForProject(project);
    return {
      content: [{ type: 'text' as const, text: 'state loaded' }],
      structuredContent: {
        unchanged: false,
        activeProjectId: project.id,
        projects: listProjectSummaries(),
        manifest,
        manifestMtimeMs: mtimeMs,
        comments: readComments(project),
        updatedScreenIds: [...getUpdatedSet(project.id)],
      },
    };
  }
);

// 5. App-only tool: lazy-load one PNG slice for a specific project
server.registerTool(
  'app_get_screen_image',
  {
    title: 'Load Screen Image Part',
    description: 'Reads a single PNG slice from the project board directory as a data URL.',
    inputSchema: {
      projectId: z.string().optional(),
      sectionId: z.string().optional(),
      version: z.enum(['current', 'previous']),
      part: z.string(),
    },
    _meta: {
      ui: { visibility: ['app'] },
    } as Record<string, unknown>,
  },
  async (args) => {
    if (!isSafeFilename(args.part)) {
      return {
        isError: true,
        content: [{ type: 'text' as const, text: 'Invalid image filename' }],
      };
    }
    const project = getProjectConfig(args.projectId);
    const rootDir = getSectionAssetRoot(project, args.sectionId);
    const imgPath = path.join(rootDir, args.version, args.part);
    if (!fs.existsSync(imgPath)) {
      return {
        isError: true,
        content: [{ type: 'text' as const, text: `Image not found: ${project.id}/${args.version}/${args.part}` }],
      };
    }
    const bytes = fs.readFileSync(imgPath);
    const dataUrl = `data:image/png;base64,${bytes.toString('base64')}`;
    return {
      content: [{ type: 'text' as const, text: `${project.id}/${args.version}/${args.part}` }],
      structuredContent: {
        projectId: project.id,
        version: args.version,
        part: args.part,
        byteLength: bytes.length,
        dataUrl,
      },
    };
  }
);

// 5b. App-only tool: load component/DOM layer tree for Figma Dev Mode inspection
server.registerTool(
  'app_get_screen_layers',
  {
    title: 'Load Screen Layer Tree',
    description: 'Reads layers/<screenId>.json for a project to power Figma Dev Mode hover boxes, redlines, and component inspection.',
    inputSchema: {
      projectId: z.string().optional(),
      sectionId: z.string().optional(),
      screenId: z.string(),
    },
    _meta: {
      ui: { visibility: ['app'] },
    } as Record<string, unknown>,
  },
  async (args) => {
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(args.screenId)) {
      return {
        isError: true,
        content: [{ type: 'text' as const, text: 'Invalid screenId' }],
      };
    }
    const project = getProjectConfig(args.projectId);
    const rootDir = getSectionAssetRoot(project, args.sectionId);
    const layerPath = path.join(rootDir, 'layers', `${args.screenId}.json`);
    if (!fs.existsSync(layerPath)) {
      return {
        content: [{ type: 'text' as const, text: 'no layers' }],
        structuredContent: { projectId: project.id, screenId: args.screenId, layers: null },
      };
    }
    try {
      const layers = JSON.parse(fs.readFileSync(layerPath, 'utf8'));
      return {
        content: [{ type: 'text' as const, text: `${args.screenId}: ${layers.nodeCount || 0} layers` }],
        structuredContent: { projectId: project.id, screenId: args.screenId, layers },
      };
    } catch {
      return {
        content: [{ type: 'text' as const, text: 'invalid layers json' }],
        structuredContent: { projectId: project.id, screenId: args.screenId, layers: null },
      };
    }
  }
);

// 5c. App-only tool: load real self-contained HTML/CSS/SVG DOM frame (zero PNGs!)
server.registerTool(
  'app_get_screen_frame',
  {
    title: 'Load Real HTML/CSS/SVG Screen Frame',
    description: 'Reads frames/<screenId>.json (or frames-previous/<screenId>.json) for Shadow DOM vector rendering.',
    inputSchema: {
      projectId: z.string().optional(),
      sectionId: z.string().optional(),
      screenId: z.string(),
      version: z.enum(['current', 'previous']).optional(),
    },
    _meta: {
      ui: { visibility: ['app'] },
    } as Record<string, unknown>,
  },
  async (args) => {
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(args.screenId)) {
      return {
        isError: true,
        content: [{ type: 'text' as const, text: 'Invalid screenId' }],
      };
    }
    const project = getProjectConfig(args.projectId);
    const rootDir = getSectionAssetRoot(project, args.sectionId);
    const folder = args.version === 'previous' ? 'frames-previous' : 'frames';
    const framePath = path.join(rootDir, folder, `${args.screenId}.json`);
    if (!fs.existsSync(framePath)) {
      return {
        content: [{ type: 'text' as const, text: 'no frame' }],
        structuredContent: { projectId: project.id, screenId: args.screenId, frame: null },
      };
    }
    try {
      const frame = JSON.parse(fs.readFileSync(framePath, 'utf8'));
      return {
        content: [{ type: 'text' as const, text: `${args.screenId} real DOM frame loaded` }],
        structuredContent: { projectId: project.id, screenId: args.screenId, frame },
      };
    } catch {
      return {
        content: [{ type: 'text' as const, text: 'invalid frame json' }],
        structuredContent: { projectId: project.id, screenId: args.screenId, frame: null },
      };
    }
  }
);

// 5d. App-only tool: load shared CSS asset for real DOM frames (cached once per app)
server.registerTool(
  'app_get_frame_css',
  {
    title: 'Load Shared Frame Stylesheet',
    description: 'Reads a deduplicated _style-*.css or _global-*.css file from frames/.',
    inputSchema: {
      projectId: z.string().optional(),
      file: z.string(),
    },
    _meta: {
      ui: { visibility: ['app'] },
    } as Record<string, unknown>,
  },
  async (args) => {
    if (!/^_(style|global)-[a-f0-9]+\.css$/i.test(args.file)) {
      return {
        isError: true,
        content: [{ type: 'text' as const, text: 'Invalid stylesheet ref' }],
      };
    }
    const project = getProjectConfig(args.projectId);
    const cssPath = path.join(getBoardDir(project), 'frames', args.file);
    if (!fs.existsSync(cssPath)) {
      return {
        content: [{ type: 'text' as const, text: 'missing' }],
        structuredContent: { css: '' },
      };
    }
    const css = fs.readFileSync(cssPath, 'utf8');
    // Keep under 900KB for Antigravity CallToolResult safety (skip giant embedded font binaries over MCP if >850KB)
    const safeCss = css.length > 850_000 ? css.replace(/@font-face[^{]*\{[^}]*\}/g, '') : css;
    return {
      content: [{ type: 'text' as const, text: `${args.file} (${safeCss.length} bytes)` }],
      structuredContent: { css: safeCss },
    };
  }
);

// 6. App-only tool: save / upsert a pin comment
server.registerTool(
  'app_save_comment',
  {
    title: 'Save Design Board Pin Comment',
    description: 'Persists a pin comment record for a project.',
    inputSchema: {
      projectId: z.string().optional(),
      record: z.object({
        id: z.string(),
        projectId: z.string(),
        pinNumber: z.number(),
        screenId: z.string(),
        screenName: z.string(),
        featureSectionId: z.string().optional(),
        featureSectionTitle: z.string().optional(),
        section: z.string().optional(),
        pin: z.object({ xPct: z.number(), yPct: z.number() }).optional(),
        target: z.any().optional(),
        comment: z.string(),
        capturedAt: z.string(),
        messageText: z.string(),
        status: z.enum(['draft', 'queued', 'sent', 'updated']),
        resolved: z.boolean().optional(),
        replies: z
          .array(
            z.object({
              id: z.string(),
              author: z.string(),
              text: z.string(),
              createdAt: z.string(),
            })
          )
          .optional(),
        createdAt: z.string(),
        sentAt: z.string().optional(),
        updatedAt: z.string().optional(),
      }),
    },
    _meta: {
      ui: { visibility: ['app'] },
    } as Record<string, unknown>,
  },
  async (args) => {
    const project = getProjectConfig(args.projectId || args.record.projectId);
    const comments = readComments(project);
    const idx = comments.findIndex((c) => c.id === args.record.id);
    if (idx >= 0) comments[idx] = args.record;
    else comments.push(args.record);
    writeComments(project, comments.slice(-300));
    return {
      content: [{ type: 'text' as const, text: `Saved pin #${args.record.pinNumber}` }],
      structuredContent: { comments: readComments(project) },
    };
  }
);

// 7. App-only tool: update status, resolve/reopen, add reply, or delete a pin comment
server.registerTool(
  'app_update_comment',
  {
    title: 'Update Pin Comment',
    description: 'Updates status, resolved flag, appends a reply, or deletes a pin comment.',
    inputSchema: {
      projectId: z.string().optional(),
      id: z.string().optional(),
      ids: z.array(z.string()).optional(),
      status: z.enum(['draft', 'queued', 'sent', 'updated']).optional(),
      resolved: z.boolean().optional(),
      delete: z.boolean().optional(),
      comment: z.string().optional(),
      messageText: z.string().optional(),
      replyText: z.string().optional(),
      acknowledgeScreenId: z.string().optional(),
    },
    _meta: {
      ui: { visibility: ['app'] },
    } as Record<string, unknown>,
  },
  async (args) => {
    const project = getProjectConfig(args.projectId);
    if (args.acknowledgeScreenId) {
      getUpdatedSet(project.id).delete(args.acknowledgeScreenId);
    }
    let comments = readComments(project);
    const targetIds = args.ids && args.ids.length > 0 ? args.ids : args.id ? [args.id] : [];
    if (targetIds.length > 0) {
      const idSet = new Set(targetIds);
      if (args.delete) {
        comments = comments.filter((c) => !idSet.has(c.id));
        writeComments(project, comments);
      } else {
        let changed = false;
        const nowIso = new Date().toISOString();
        for (const target of comments) {
          if (!idSet.has(target.id)) continue;
          if (args.status) {
            target.status = args.status;
            if (args.status === 'sent') target.sentAt = nowIso;
            if (args.status === 'updated') target.updatedAt = nowIso;
            changed = true;
          }
          if (typeof args.resolved === 'boolean') {
            target.resolved = args.resolved;
            changed = true;
          }
          if (typeof args.comment === 'string' && args.comment.trim()) {
            target.comment = args.comment.trim();
            if (typeof args.messageText === 'string' && args.messageText.trim()) {
              target.messageText = args.messageText;
            }
            changed = true;
          }
          if (args.replyText && args.replyText.trim()) {
            target.replies = [
              ...(target.replies || []),
              {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                author: 'You',
                text: args.replyText.trim(),
                createdAt: nowIso,
              },
            ];
            changed = true;
          }
        }
        if (changed) writeComments(project, comments);
      }
    }
    return {
      content: [{ type: 'text' as const, text: 'updated' }],
      structuredContent: {
        comments: readComments(project),
        updatedScreenIds: [...getUpdatedSet(project.id)],
      },
    };
  }
);

// 8. App-only tool: promote, rename, or delete a New Features subsection
server.registerTool(
  'app_manage_feature_section',
  {
    title: 'Manage New Features Subsection',
    description: 'Promotes a New Features subsection into Current, renames it, or deletes it.',
    inputSchema: {
      projectId: z.string().optional(),
      sectionId: z.string(),
      action: z.enum(['promote', 'delete', 'rename']),
      title: z.string().optional(),
    },
    _meta: {
      ui: { visibility: ['app'] },
    } as Record<string, unknown>,
  },
  async (args) => {
    if (!isSafeSectionId(args.sectionId)) {
      return { isError: true, content: [{ type: 'text' as const, text: 'Invalid sectionId' }] };
    }
    const project = getProjectConfig(args.projectId);
    const boardDir = getBoardDir(project);
    const manifestPath = path.join(boardDir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      return { isError: true, content: [{ type: 'text' as const, text: 'Manifest not found' }] };
    }

    const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const newFeatures: any[] = Array.isArray(raw.newFeatures) ? [...raw.newFeatures] : [];
    const idx = newFeatures.findIndex((nf) => nf && nf.id === args.sectionId);
    if (idx < 0) {
      return { isError: true, content: [{ type: 'text' as const, text: 'Section not found' }] };
    }

    const sec = newFeatures[idx];
    const secDir = path.join(boardDir, 'sections', args.sectionId);

    if (args.action === 'rename' && args.title && args.title.trim()) {
      sec.title = args.title.trim();
      newFeatures[idx] = sec;
    } else if (args.action === 'promote') {
      // Copy section assets into Current and update manifest.screens
      for (const sub of ['current', 'layers', 'frames']) {
        const srcSub = path.join(secDir, sub);
        const dstSub = path.join(boardDir, sub);
        if (!fs.existsSync(srcSub)) continue;
        fs.mkdirSync(dstSub, { recursive: true });
        for (const f of fs.readdirSync(srcSub)) {
          fs.copyFileSync(path.join(srcSub, f), path.join(dstSub, f));
        }
      }
      const curScreens: any[] = Array.isArray(raw.screens) ? [...raw.screens] : [];
      const curIdxById = new Map(curScreens.map((s, i) => [s.id, i]));
      for (const s of sec.screens || []) {
        const promoted = { ...s };
        delete promoted.featureSectionId;
        if (curIdxById.has(s.id)) {
          curScreens[curIdxById.get(s.id)!] = promoted;
        } else {
          curScreens.push(promoted);
        }
      }
      raw.screens = curScreens;
      newFeatures.splice(idx, 1);
      try { fs.rmSync(secDir, { recursive: true, force: true }); } catch {}
    } else if (args.action === 'delete') {
      newFeatures.splice(idx, 1);
      try { fs.rmSync(secDir, { recursive: true, force: true }); } catch {}
    }

    raw.newFeatures = newFeatures;
    raw.updatedAt = new Date().toISOString();
    const tmp = `${manifestPath}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(raw, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, manifestPath);

    const { manifest, mtimeMs } = readManifestForProject(project);
    return {
      content: [{ type: 'text' as const, text: `Section ${args.sectionId} ${args.action}d` }],
      structuredContent: {
        ok: true,
        activeProjectId: project.id,
        projects: listProjectSummaries(),
        manifest,
        manifestMtimeMs: mtimeMs,
        comments: readComments(project),
        updatedScreenIds: [...getUpdatedSet(project.id)],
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

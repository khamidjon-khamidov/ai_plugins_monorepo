import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type {
  GrowthPathData,
  GrowthPathPayload,
  PostInventoryItem,
  PostInventorySummary,
  StepStatus,
} from '../shared/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const APP_URI = 'ui://growth-path/app.html';

const DEFAULT_CHANNEL_ROOT =
  '/Users/khamidjon.khamidov/IdeaProjects/rd_monorepo/kashfiyotchim_channel';
const DATA_FILE =
  process.env.GROWTH_PATH_FILE ||
  path.join(DEFAULT_CHANNEL_ROOT, 'strategy', 'growth-path.json');
const CHANNEL_ROOT = path.resolve(path.dirname(DATA_FILE), '..');
const POSTS_DIR = process.env.GROWTH_PATH_POSTS_DIR || path.join(CHANNEL_ROOT, 'posts');

function readGrowthPath(): GrowthPathData {
  if (!fs.existsSync(DATA_FILE)) {
    return {
      version: 1,
      projectId: 'kashfiyotchim-channel',
      title: 'Kashfiyotchim 10K Growth Path',
      channel: '@Kashfiyotchim',
      currentSubs: 1698,
      startSubs: 1698,
      targetSubs: 10000,
      updatedAt: new Date().toISOString(),
      stages: [],
    };
  }
  const raw = fs.readFileSync(DATA_FILE, 'utf8');
  return JSON.parse(raw) as GrowthPathData;
}

function writeGrowthPath(data: GrowthPathData): void {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  data.updatedAt = new Date().toISOString();
  const tmp = `${DATA_FILE}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, DATA_FILE);
}

function parseFrontmatterField(raw: string, key: string): string | undefined {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return undefined;
  const lineRe = new RegExp(`^${key}:\\s*(.+)$`, 'm');
  const lm = m[1].match(lineRe);
  if (!lm) return undefined;
  return lm[1].trim().replace(/^["']|["']$/g, '');
}

function scanPosts(): PostInventorySummary {
  const items: PostInventoryItem[] = [];
  if (fs.existsSync(POSTS_DIR)) {
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.')) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.name.endsWith('.md') && entry.name.toLowerCase() !== 'readme.md') {
          try {
            const raw = fs.readFileSync(full, 'utf8');
            const statusRaw = (parseFrontmatterField(raw, 'status') || '').toUpperCase();
            const url = parseFrontmatterField(raw, 'published_url');
            const pillar = parseFrontmatterField(raw, 'pillar');
            const relPath = path.relative(CHANNEL_ROOT, full).replace(/\\/g, '/');
            let status: PostInventoryItem['status'] = 'draft';
            if (statusRaw.includes('POSTED')) status = 'posted';
            else if (statusRaw.includes('TESTED')) status = 'tested';
            items.push({
              relPath,
              status,
              title: pillar || path.basename(entry.name, '.md'),
              url,
            });
          } catch {
            // Skip unreadable draft file
          }
        }
      }
    };
    walk(POSTS_DIR);
  }

  items.sort((a, b) => {
    const rank = { posted: 0, tested: 1, draft: 2 };
    if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
    return b.relPath.localeCompare(a.relPath);
  });

  return {
    total: items.length,
    posted: items.filter((i) => i.status === 'posted').length,
    tested: items.filter((i) => i.status === 'tested').length,
    draft: items.filter((i) => i.status === 'draft').length,
    recent: items.slice(0, 6),
  };
}

function buildPayload(focusStageId?: string): GrowthPathPayload {
  return {
    data: readGrowthPath(),
    posts: scanPosts(),
    focusStageId: focusStageId || null,
    dataFilePath: DATA_FILE,
  };
}

function summaryText(payload: GrowthPathPayload): string {
  const { data, posts } = payload;
  const allSteps = data.stages.flatMap((s) => s.steps);
  const doneCount = allSteps.filter((s) => s.status === 'done').length;
  const activeCount = allSteps.filter((s) => s.status === 'in_progress').length;
  return `${data.title}: ${data.currentSubs.toLocaleString('en-US')} / ${data.targetSubs.toLocaleString('en-US')} subscribers · ${doneCount}/${allSteps.length} steps done (${activeCount} in progress) · Posts: ${posts.posted} posted, ${posts.tested} tested, ${posts.draft} draft.`;
}

function readAppHtml(): string {
  const override = process.env.GROWTH_PATH_APP_HTML;
  const htmlPath = override || path.join(PLUGIN_ROOT, 'dist', 'app.html');
  if (fs.existsSync(htmlPath)) {
    return fs.readFileSync(htmlPath, 'utf8');
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Growth Path</title></head><body><p>Growth Path UI bundle missing at ${htmlPath}. Run <code>npm run build</code> in growth-path/.</p></body></html>`;
}

function applyStepUpdate(
  stepId: string,
  updates: { status?: StepStatus; note?: string; url?: string }
): { data: GrowthPathData; found: boolean } {
  const data = readGrowthPath();
  let found = false;
  for (const stage of data.stages) {
    for (const step of stage.steps) {
      if (step.id === stepId) {
        if (updates.status) step.status = updates.status;
        if (updates.note !== undefined) step.note = updates.note;
        if (updates.url !== undefined) step.url = updates.url || undefined;
        found = true;
        break;
      }
    }
    if (found) break;
  }
  if (found) writeGrowthPath(data);
  return { data, found };
}

function applyAddStep(
  stageId: string,
  stepInput: { title: string; note?: string; category?: string; file?: string; url?: string }
): { data: GrowthPathData; found: boolean; newStepId?: string } {
  const data = readGrowthPath();
  const stage = data.stages.find((s) => s.id === stageId);
  if (!stage) return { data, found: false };
  const slug = stepInput.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 20);
  const newStepId = `${stageId}-${slug || 'step'}-${Math.random().toString(36).slice(2, 6)}`;
  stage.steps.push({
    id: newStepId,
    title: stepInput.title.trim(),
    note: stepInput.note?.trim() || undefined,
    category: stepInput.category?.trim() || 'Channel',
    status: 'todo',
    file: stepInput.file?.trim() || undefined,
    url: stepInput.url?.trim() || undefined,
  });
  writeGrowthPath(data);
  return { data, found: true, newStepId };
}

const server = new McpServer(
  {
    name: 'growth-path',
    version: '1.0.0',
  },
  {
    capabilities: {
      resources: {},
      tools: {},
    },
  }
);

// 1. UI resource (single-file HTML bundle)
server.registerResource(
  'growth-path-ui',
  APP_URI,
  {
    title: 'Growth Path',
    description: 'Interactive 6-month milestone roadmap for Kashfiyotchim 10K growth.',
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
        text: readAppHtml(),
      },
    ],
  })
);

// 2. Main entrypoint tool (side pane + global sidebar + inline)
server.registerTool(
  'open_growth_path',
  {
    title: 'Growth Path',
    description:
      'Opens the visual 6-month Growth Path showing actionable milestones for growing @Kashfiyotchim from 1.7K to 10K+ subscribers.',
    inputSchema: {
      stageId: z
        .string()
        .optional()
        .describe('Optional stage id to highlight and expand (e.g. "stage-0", "stage-1").'),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Growth Path', hideFloatingComposer: true },
          { type: 'global', title: 'Growth Path' },
        ],
      },
    } as Record<string, unknown>,
  },
  async (args) => {
    const payload = buildPayload(args.stageId);
    return {
      content: [{ type: 'text' as const, text: summaryText(payload) }],
      structuredContent: payload as unknown as Record<string, unknown>,
    };
  }
);

// 3. Model-visible update tool
server.registerTool(
  'update_growth_step',
  {
    title: 'Update Growth Path Step',
    description:
      'Updates a step status/note, updates current subscriber count, or adds a new step inside Kashfiyotchim growth-path.json.',
    inputSchema: {
      stepId: z.string().optional().describe('Existing step id to update.'),
      status: z.enum(['todo', 'in_progress', 'done']).optional(),
      note: z.string().optional(),
      url: z.string().optional(),
      currentSubs: z.number().int().min(0).optional().describe('Update live subscriber count.'),
      addToStageId: z.string().optional().describe('Stage id to append a new step to.'),
      newStepTitle: z.string().optional(),
      newStepCategory: z.string().optional(),
      newStepFile: z.string().optional(),
    },
  },
  async (args) => {
    const changes: string[] = [];
    if (typeof args.currentSubs === 'number') {
      const data = readGrowthPath();
      data.currentSubs = args.currentSubs;
      writeGrowthPath(data);
      changes.push(`currentSubs=${args.currentSubs}`);
    }
    if (args.stepId && (args.status || args.note !== undefined || args.url !== undefined)) {
      const { found } = applyStepUpdate(args.stepId, {
        status: args.status,
        note: args.note,
        url: args.url,
      });
      if (!found) {
        return {
          isError: true,
          content: [{ type: 'text' as const, text: `Step "${args.stepId}" not found.` }],
        };
      }
      changes.push(`updated ${args.stepId}${args.status ? ` -> ${args.status}` : ''}`);
    }
    if (args.addToStageId && args.newStepTitle) {
      const res = applyAddStep(args.addToStageId, {
        title: args.newStepTitle,
        note: args.note,
        category: args.newStepCategory,
        file: args.newStepFile,
        url: args.url,
      });
      if (!res.found) {
        return {
          isError: true,
          content: [{ type: 'text' as const, text: `Stage "${args.addToStageId}" not found.` }],
        };
      }
      changes.push(`added ${res.newStepId} to ${args.addToStageId}`);
    }
    const payload = buildPayload(args.addToStageId);
    const msg = changes.length ? `Updated (${changes.join(', ')}). ${summaryText(payload)}` : summaryText(payload);
    return {
      content: [{ type: 'text' as const, text: msg }],
      structuredContent: payload as unknown as Record<string, unknown>,
    };
  }
);

// 4. App-only tools (visibility: ["app"])
server.registerTool(
  'app_get_state',
  {
    title: 'Get Growth Path State',
    description: 'Reads the latest growth-path.json and post folder counts.',
    inputSchema: {},
    _meta: { ui: { visibility: ['app'] } } as Record<string, unknown>,
  },
  async () => {
    const payload = buildPayload();
    return {
      content: [{ type: 'text' as const, text: 'ok' }],
      structuredContent: payload as unknown as Record<string, unknown>,
    };
  }
);

server.registerTool(
  'app_update_step',
  {
    title: 'App Update Step',
    description: 'Toggles step status or updates its note.',
    inputSchema: {
      stepId: z.string(),
      status: z.enum(['todo', 'in_progress', 'done']).optional(),
      note: z.string().optional(),
    },
    _meta: { ui: { visibility: ['app'] } } as Record<string, unknown>,
  },
  async (args) => {
    const { found } = applyStepUpdate(args.stepId, {
      status: args.status,
      note: args.note,
    });
    if (!found) {
      return {
        isError: true,
        content: [{ type: 'text' as const, text: `Step "${args.stepId}" not found` }],
      };
    }
    const payload = buildPayload();
    return {
      content: [{ type: 'text' as const, text: 'updated' }],
      structuredContent: payload as unknown as Record<string, unknown>,
    };
  }
);

server.registerTool(
  'app_add_step',
  {
    title: 'App Add Step',
    description: 'Adds a new step to a stage.',
    inputSchema: {
      stageId: z.string(),
      title: z.string().min(1),
      note: z.string().optional(),
      category: z.string().optional(),
    },
    _meta: { ui: { visibility: ['app'] } } as Record<string, unknown>,
  },
  async (args) => {
    const { found } = applyAddStep(args.stageId, {
      title: args.title,
      note: args.note,
      category: args.category,
    });
    if (!found) {
      return {
        isError: true,
        content: [{ type: 'text' as const, text: `Stage "${args.stageId}" not found` }],
      };
    }
    const payload = buildPayload(args.stageId);
    return {
      content: [{ type: 'text' as const, text: 'added' }],
      structuredContent: payload as unknown as Record<string, unknown>,
    };
  }
);

server.registerTool(
  'app_update_subs',
  {
    title: 'App Update Subscribers',
    description: 'Updates the current subscriber count.',
    inputSchema: {
      currentSubs: z.number().int().min(0).max(10000000),
    },
    _meta: { ui: { visibility: ['app'] } } as Record<string, unknown>,
  },
  async (args) => {
    const data = readGrowthPath();
    data.currentSubs = args.currentSubs;
    writeGrowthPath(data);
    const payload = buildPayload();
    return {
      content: [{ type: 'text' as const, text: 'updated' }],
      structuredContent: payload as unknown as Record<string, unknown>,
    };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('[growth-path] fatal error:', err);
  process.exit(1);
});

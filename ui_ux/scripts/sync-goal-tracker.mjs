#!/usr/bin/env node
/**
 * Syncs Goal Tracker reference screenshots from goal-tracker/design/screenshots/
 * into ~/.design-board/goal-tracker/ with SHA-256 change detection (rotating changed
 * images to previous/ for Oldin/Keyin compare) and rich screen metadata from README.
 *
 * Usage:
 *   node ui_ux/scripts/sync-goal-tracker.mjs [--src <screenshots-dir>] [--out <board-dir>]
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_SRC_CANDIDATES = [
  process.env.GOAL_TRACKER_SCREENSHOTS_DIR,
  path.join(os.homedir(), 'IdeaProjects/mobile_platform/goal-tracker/design/screenshots'),
  path.join(os.homedir(), 'StudioProjects/mobile_platform-vb-agy/goal-tracker/design/screenshots'),
  path.join(os.homedir(), 'StudioProjects/mobile_platform-vb/goal-tracker/design/screenshots'),
].filter(Boolean);

const DEFAULT_OUT =
  process.env.GOAL_TRACKER_BOARD_DIR || path.join(os.homedir(), '.design-board', 'goal-tracker');

const GOAL_TRACKER_META = [
  // To Do
  {
    id: 'todo',
    group: 'todo',
    name: 'To Do · Today',
    theme: 'light',
    path: '/todo',
    sourceCode: 'lib/simple/todo_page.dart, widgets.dart, dock_bar.dart',
    howReached: 'Dock → To Do',
    captureKey: 'todo',
    sections: ['Top bar & Settings', 'List Tabs (Today / Work)', 'Today checklist', 'Coming up header', 'Bottom dock & FAB'],
  },
  {
    id: 'todo_dark',
    group: 'todo',
    name: 'To Do · Today (Dark)',
    theme: 'dark',
    path: '/todo (dark)',
    sourceCode: 'lib/simple/todo_page.dart, theme.dart, dock_bar.dart',
    howReached: 'Dock → To Do (Dark theme)',
    captureKey: 'todo',
    sections: ['Top bar & Settings', 'List Tabs (Today / Work)', 'Today checklist', 'Coming up header', 'Bottom dock & FAB'],
  },
  {
    id: 'todo_coming_up',
    group: 'todo',
    name: 'To Do · Coming Up',
    theme: 'light',
    path: '/todo#coming-up',
    sourceCode: 'lib/simple/todo_page.dart, planner.dart',
    howReached: 'To Do → Tap "Coming up"',
    captureKey: 'todo_coming_up',
    sections: ['Top bar', 'Today section', 'Coming up list', 'Bottom dock'],
  },
  {
    id: 'todo_coming_up_dark',
    group: 'todo',
    name: 'To Do · Coming Up (Dark)',
    theme: 'dark',
    path: '/todo#coming-up (dark)',
    sourceCode: 'lib/simple/todo_page.dart, theme.dart',
    howReached: 'To Do → Tap "Coming up" (Dark)',
    captureKey: 'todo_coming_up',
    sections: ['Top bar', 'Today section', 'Coming up list', 'Bottom dock'],
  },
  {
    id: 'todo_hold_menu',
    group: 'todo',
    name: 'To Do · Hold Menu',
    theme: 'light',
    path: '/todo#hold-menu',
    sourceCode: 'lib/simple/todo_page.dart (TodoCard._menu)',
    howReached: 'Long-press a To Do line',
    captureKey: 'todo_hold_menu',
    sections: ['Selected To Do card', 'Edit / Delete inline menu', 'Background list'],
  },
  {
    id: 'add_todo_sheet',
    group: 'todo',
    name: 'To Do · New Sheet',
    theme: 'light',
    path: '/todo#add',
    sourceCode: 'lib/simple/add_sheet.dart',
    howReached: '+ button on To Do',
    captureKey: 'add_todo_sheet',
    sections: ['Sheet header', 'Task title input', 'Date / Repeat options', 'Save action'],
  },

  // Goals
  {
    id: 'goals',
    group: 'goals',
    name: 'Goals · Outline',
    theme: 'light',
    path: '/goals',
    sourceCode: 'lib/simple/goals_page.dart, widgets.dart, goal_icons.dart',
    howReached: 'Dock → Goals',
    captureKey: 'goals',
    sections: ['Header', 'Goal cards & progress', 'Steps & habits preview', 'Bottom dock & FAB'],
  },
  {
    id: 'goals_dark',
    group: 'goals',
    name: 'Goals · Outline (Dark)',
    theme: 'dark',
    path: '/goals (dark)',
    sourceCode: 'lib/simple/goals_page.dart, theme.dart',
    howReached: 'Dock → Goals (Dark)',
    captureKey: 'goals',
    sections: ['Header', 'Goal cards & progress', 'Steps & habits preview', 'Bottom dock & FAB'],
  },
  {
    id: 'goal_map',
    group: 'goals',
    name: 'Goals · Goal Map',
    theme: 'light',
    path: '/goals/:id',
    sourceCode: 'lib/simple/goal_map_page.dart, notes/note_widgets.dart',
    howReached: 'Tap any goal card',
    captureKey: 'goal_map',
    sections: ['Goal header', 'Milestone tree / map', 'Habits & steps', 'Linked notes strip'],
  },
  {
    id: 'goal_map_dark',
    group: 'goals',
    name: 'Goals · Goal Map (Dark)',
    theme: 'dark',
    path: '/goals/:id (dark)',
    sourceCode: 'lib/simple/goal_map_page.dart, theme.dart',
    howReached: 'Tap any goal card (Dark)',
    captureKey: 'goal_map',
    sections: ['Goal header', 'Milestone tree / map', 'Habits & steps', 'Linked notes strip'],
  },
  {
    id: 'add_goal_sheet',
    group: 'goals',
    name: 'Goals · New Goal Sheet',
    theme: 'light',
    path: '/goals#add',
    sourceCode: 'lib/simple/add_sheet.dart',
    howReached: '+ button on Goals',
    captureKey: 'add_goal_sheet',
    sections: ['Sheet header', 'Title & icon picker', 'Start from template CTA', 'Save action'],
  },
  {
    id: 'done_goals',
    group: 'goals',
    name: 'Goals · Done Goals',
    theme: 'light',
    path: '/settings/done-goals',
    sourceCode: 'lib/simple/done_goals_page.dart',
    howReached: 'Settings → Done goals',
    captureKey: 'done_goals',
    sections: ['App bar', 'Completed goals list'],
  },

  // Notes
  {
    id: 'notes',
    group: 'notes',
    name: 'Notes · Feed',
    theme: 'light',
    path: '/notes',
    sourceCode: 'lib/simple/notes/notes_page.dart, note_widgets.dart, note_doc.dart',
    howReached: 'Dock → Notes',
    captureKey: 'notes',
    sections: ['Header', 'Date groupings', 'Note cards & colors', 'Bottom dock & FAB'],
  },
  {
    id: 'notes_dark',
    group: 'notes',
    name: 'Notes · Feed (Dark)',
    theme: 'dark',
    path: '/notes (dark)',
    sourceCode: 'lib/simple/notes/notes_page.dart, theme.dart',
    howReached: 'Dock → Notes (Dark)',
    captureKey: 'notes',
    sections: ['Header', 'Date groupings', 'Note cards & colors', 'Bottom dock & FAB'],
  },
  {
    id: 'note_editor',
    group: 'notes',
    name: 'Notes · Editor',
    theme: 'light',
    path: '/notes/:id',
    sourceCode: 'lib/simple/notes/note_editor_page.dart, note_doc.dart',
    howReached: 'Tap any note card',
    captureKey: 'note_editor',
    sections: ['Top bar & link action', 'Linked goal chip', 'Note title & body'],
  },
  {
    id: 'note_editor_dark',
    group: 'notes',
    name: 'Notes · Editor (Dark)',
    theme: 'dark',
    path: '/notes/:id (dark)',
    sourceCode: 'lib/simple/notes/note_editor_page.dart, theme.dart',
    howReached: 'Tap any note card (Dark)',
    captureKey: 'note_editor',
    sections: ['Top bar & link action', 'Linked goal chip', 'Note title & body'],
  },
  {
    id: 'note_toolbar',
    group: 'notes',
    name: 'Notes · Format Toolbar',
    theme: 'light',
    path: '/notes/:id#toolbar',
    sourceCode: 'lib/simple/notes/note_editor_page.dart (_formatBar)',
    howReached: 'Tap note text (keyboard open)',
    captureKey: 'note_toolbar',
    sections: ['Editor body', 'Formatting toolbar', 'Colour button'],
  },
  {
    id: 'note_colour_bar',
    group: 'notes',
    name: 'Notes · Colour Bar',
    theme: 'light',
    path: '/notes/:id#colours',
    sourceCode: 'lib/simple/notes/note_editor_page.dart (_colourDots), note_doc.dart',
    howReached: 'Toolbar → Colour button',
    captureKey: 'note_colour_bar',
    sections: ['Editor canvas', 'Colour swatch dots', 'Toolbar'],
  },
  {
    id: 'note_link_sheet',
    group: 'notes',
    name: 'Notes · Link Sheet',
    theme: 'light',
    path: '/notes/:id#link',
    sourceCode: 'lib/simple/notes/note_editor_page.dart (NoteLinkSheet)',
    howReached: 'Link icon in editor top bar',
    captureKey: 'note_link_sheet',
    sections: ['Sheet header', 'Goal / step link list'],
  },

  // Onboarding & Templates
  {
    id: 'welcome',
    group: 'onboarding',
    name: 'Onboarding · Welcome',
    theme: 'light',
    path: '/welcome',
    sourceCode: 'lib/simple/home_shell.dart',
    howReached: 'Fresh install',
    captureKey: 'welcome',
    sections: ['Hero illustration', 'Headline & copy', 'Primary CTA', 'See an example link'],
  },
  {
    id: 'welcome_example',
    group: 'onboarding',
    name: 'Onboarding · Example Goal',
    theme: 'light',
    path: '/welcome/example',
    sourceCode: 'lib/simple/templates_page.dart (TemplatePreviewPage)',
    howReached: 'Welcome → See an example',
    captureKey: 'welcome_example',
    sections: ['App bar', 'Goal tree preview', 'Use template CTA'],
  },
  {
    id: 'templates',
    group: 'onboarding',
    name: 'Templates · Catalog',
    theme: 'light',
    path: '/templates',
    sourceCode: 'lib/simple/templates_page.dart, domain/planner/goal_templates.dart',
    howReached: 'New goal sheet → Start from a template',
    captureKey: 'templates',
    sections: ['Header', 'Template categories', 'Template cards'],
  },
  {
    id: 'template_preview',
    group: 'onboarding',
    name: 'Templates · Tree Preview',
    theme: 'light',
    path: '/templates/:id',
    sourceCode: 'lib/simple/templates_page.dart (TemplatePreviewPage)',
    howReached: 'Templates → Tap a template',
    captureKey: 'template_preview',
    sections: ['Header', 'Steps & habits tree', 'Add goal button'],
  },

  // Settings
  {
    id: 'settings',
    group: 'settings',
    name: 'Settings · Main',
    theme: 'light',
    path: '/settings',
    sourceCode: 'lib/simple/settings_page.dart',
    howReached: 'Gear icon on any page',
    captureKey: 'settings',
    sections: ['App bar', 'Appearance & theme', 'Language & Done goals', 'Account / Backup'],
  },
  {
    id: 'settings_dark',
    group: 'settings',
    name: 'Settings · Main (Dark)',
    theme: 'dark',
    path: '/settings (dark)',
    sourceCode: 'lib/simple/settings_page.dart, theme.dart',
    howReached: 'Gear icon on any page (Dark)',
    captureKey: 'settings',
    sections: ['App bar', 'Appearance & theme', 'Language & Done goals', 'Account / Backup'],
  },
  {
    id: 'language',
    group: 'settings',
    name: 'Settings · Language',
    theme: 'light',
    path: '/settings/language',
    sourceCode: 'lib/simple/language_page.dart',
    howReached: 'Settings → Language',
    captureKey: 'language',
    sections: ['App bar', 'Language options list'],
  },
];

function parseArgs(argv) {
  const args = { screens: [] };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--src') { args.src = argv[++i]; }
    else if (argv[i] === '--out') { args.out = argv[++i]; }
    else if (argv[i] === '--section') { args.section = argv[++i]; }
    else if (argv[i] === '--section-title') { args.sectionTitle = argv[++i]; }
    else if (argv[i] === '--screens') {
      const val = argv[++i] || '';
      args.screens.push(...val.split(',').map((s) => s.trim()).filter(Boolean));
    }
  }
  return args;
}

function readPngDimensions(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(24);
    fs.readSync(fd, buf, 0, 24, 0);
    // PNG IHDR width/height live at bytes 16..23 big-endian
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
  } finally {
    fs.closeSync(fd);
  }
  return { width: 390, height: 844 };
}

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function formatLocal(date = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Tashkent',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date).replace('T', ' ');
}

function main() {
  const args = parseArgs(process.argv);
  const srcDir = args.src || DEFAULT_SRC_CANDIDATES.find((p) => fs.existsSync(p));
  if (!srcDir || !fs.existsSync(srcDir)) {
    console.error('Error: Goal Tracker screenshots directory not found.');
    process.exit(1);
  }

  const outDir = args.out || DEFAULT_OUT;
  const sectionId = args.section
    ? String(args.section).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
    : '';
  const targetRoot = sectionId ? path.join(outDir, 'sections', sectionId) : outDir;
  const currentDir = path.join(targetRoot, 'current');
  const previousDir = path.join(targetRoot, 'previous');
  const layersDir = path.join(targetRoot, 'layers');
  const srcLayersDir = path.join(srcDir, 'layers');
  fs.mkdirSync(currentDir, { recursive: true });
  fs.mkdirSync(previousDir, { recursive: true });
  fs.mkdirSync(layersDir, { recursive: true });

  const pngFiles = fs.readdirSync(srcDir).filter((f) => f.endsWith('.png')).sort();
  const metaById = new Map(GOAL_TRACKER_META.map((m) => [m.id, m]));
  let orderedIds = [
    ...GOAL_TRACKER_META.map((m) => m.id).filter((id) => pngFiles.includes(`${id}.png`)),
    ...pngFiles.map((f) => f.replace(/\.png$/, '')).filter((id) => !metaById.has(id)),
  ];
  if (args.screens.length > 0) {
    const wanted = new Set(args.screens);
    orderedIds = orderedIds.filter((id) => wanted.has(id));
  }

  const screens = [];
  let rotatedCount = 0;

  for (const id of orderedIds) {
    const filename = `${id}.png`;
    const srcPath = path.join(srcDir, filename);
    const curPath = path.join(currentDir, filename);
    const prevPath = path.join(previousDir, filename);

    const srcHash = sha256(srcPath);
    if (fs.existsSync(curPath)) {
      const curHash = sha256(curPath);
      if (curHash !== srcHash) {
        fs.copyFileSync(curPath, prevPath);
        fs.copyFileSync(srcPath, curPath);
        rotatedCount++;
      }
    } else {
      fs.copyFileSync(srcPath, curPath);
    }

    const stat = fs.statSync(srcPath);
    const dims = readPngDimensions(curPath);
    const meta = metaById.get(id) || {
      id,
      group: id.startsWith('note') ? 'notes' : id.startsWith('goal') ? 'goals' : id.startsWith('todo') ? 'todo' : 'settings',
      name: id.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      theme: id.endsWith('_dark') ? 'dark' : 'light',
      path: `/${id}`,
      sections: ['Header', 'Main content'],
    };

    const hasPrevious = fs.existsSync(prevPath);
    let hasLayers = false;
    let layerCount = 0;
    const srcLayerFile = path.join(srcLayersDir, `${id}.json`);
    const dstLayerFile = path.join(layersDir, `${id}.json`);
    if (fs.existsSync(srcLayerFile)) {
      fs.copyFileSync(srcLayerFile, dstLayerFile);
    }
    if (fs.existsSync(dstLayerFile)) {
      try {
        const ldoc = JSON.parse(fs.readFileSync(dstLayerFile, 'utf8'));
        hasLayers = Array.isArray(ldoc.nodes) && ldoc.nodes.length > 0;
        layerCount = ldoc.nodeCount || ldoc.nodes?.length || 0;
      } catch {}
    }

    screens.push({
      id,
      group: meta.group,
      app: meta.group,
      name: meta.name,
      path: meta.path,
      theme: meta.theme,
      sourceCode: meta.sourceCode,
      howReached: meta.howReached,
      captureKey: meta.captureKey || id.replace(/_dark$/, ''),
      sections: meta.sections,
      capturedAt: formatLocal(stat.mtime),
      capturedEpochMs: Math.floor(stat.mtimeMs),
      width: dims.width,
      height: dims.height,
      parts: [filename],
      hasPrevious,
      previousParts: hasPrevious ? [filename] : [],
      hasLayers,
      layerCount,
      ...(sectionId ? { featureSectionId: sectionId } : {}),
    });
  }

  const manifestPath = path.join(outDir, 'manifest.json');
  let oldManifest = null;
  if (fs.existsSync(manifestPath)) {
    try {
      oldManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch {}
  }

  const nowIso = new Date().toISOString();
  const nowLocal = formatLocal(new Date());
  let finalScreens = screens;
  let newFeatures = Array.isArray(oldManifest?.newFeatures) ? [...oldManifest.newFeatures] : [];

  if (sectionId) {
    finalScreens = oldManifest?.screens || [];
    const idx = newFeatures.findIndex((nf) => nf.id === sectionId);
    const existingSection = idx >= 0 ? newFeatures[idx] : null;
    const byId = new Map((existingSection?.screens || []).map((s) => [s.id, s]));
    for (const sc of screens) byId.set(sc.id, sc);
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
      screens: Array.from(byId.values()),
    };
    if (idx >= 0) newFeatures[idx] = updatedSection;
    else newFeatures.push(updatedSection);
  }

  const manifest = {
    version: 2,
    projectId: 'goal-tracker',
    projectName: 'Goal Tracker',
    updatedAt: nowIso,
    updatedAtLocal: nowLocal,
    outputDir: outDir,
    groups: [
      { id: 'todo', label: 'To Do', color: '#0d9488' },
      { id: 'goals', label: 'Goals', color: '#2563eb' },
      { id: 'notes', label: 'Notes', color: '#d97706' },
      { id: 'onboarding', label: 'Onboarding & Templates', color: '#8b5cf6' },
      { id: 'settings', label: 'Settings', color: '#64748b' },
    ],
    screens: finalScreens,
    newFeatures,
  };

  const tmpPath = `${manifestPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmpPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, manifestPath);

  console.log(
    `[sync-goal-tracker] Synced ${screens.length} screens${sectionId ? ` into section "${sectionId}"` : ''} (${rotatedCount} updated) from ${srcDir} -> ${targetRoot}`
  );
}

main();

export type ProjectStatus = 'active' | 'planned';

export interface ProjectGroupDef {
  id: string;
  label: string;
  color: string;
}

export interface ProjectFeatureDef {
  id: string;
  label: string;
  /** Optional parent app/group id (e.g. 'member' or 'admin') */
  group?: string;
  color: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  tagline: string;
  status: ProjectStatus;
  accentColor: string;
  platform: string;
  codeHint?: string;
  captureCommandTemplate?: string;
  groups: ProjectGroupDef[];
  features?: ProjectFeatureDef[];
  screenCount: number;
  updatedAtLocal?: string;
}

export interface LayerRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayerStyles {
  fontFamily?: string;
  fontSize?: string;
  fontWeight?: string;
  lineHeight?: string;
  color?: string;
  background?: string;
  borderRadius?: string;
  padding?: string;
  gap?: string;
  border?: string;
}

export interface LayerNode {
  id: string;
  name: string;
  component?: string;
  componentPath?: string[];
  sourceFile?: string;
  tag: string;
  kind: 'component' | 'section' | 'button' | 'text' | 'image' | 'input' | 'container';
  text?: string;
  classes?: string;
  rect: LayerRect;
  styles: LayerStyles;
  children?: LayerNode[];
}

export interface ScreenLayersDocument {
  version: number;
  screenId: string;
  width: number;
  height: number;
  capturedAt: string;
  nodeCount: number;
  nodes: LayerNode[];
}

export interface BoardScreen {
  id: string;
  group: string;
  /** Feature tab / row id inside the project (separates screens into feature rows on the canvas) */
  feature?: string;
  app?: string;
  name: string;
  path: string;
  theme?: 'light' | 'dark';
  sourceCode?: string;
  howReached?: string;
  captureKey?: string;
  sections: string[];
  detectedSections?: string[];
  capturedAt: string;
  capturedEpochMs?: number;
  width: number;
  height: number;
  parts: string[];
  hasPrevious: boolean;
  previousParts?: string[];
  hasLayers?: boolean;
  layerCount?: number;
  /** True when a real self-contained HTML/CSS/SVG DOM frame is available (rendered live via Shadow DOM, no PNG) */
  hasFrame?: boolean;
  hasPreviousFrame?: boolean;
  /** Set when this screen belongs to a subsection under "New Features" rather than "Current" */
  featureSectionId?: string;
}

export interface BoardFeatureSection {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  screens: BoardScreen[];
}

export interface BoardManifest {
  version: number;
  projectId?: string;
  projectName?: string;
  updatedAt: string;
  updatedAtLocal: string;
  outputDir?: string;
  groups?: ProjectGroupDef[];
  features?: ProjectFeatureDef[];
  screens: BoardScreen[];
  /** Proposed / in-progress subsections grouped under "New Features" */
  newFeatures?: BoardFeatureSection[];
}

export type CommentStatus = 'draft' | 'queued' | 'sent' | 'updated';

export interface PinPosition {
  xPct: number;
  yPct: number;
}

export interface TargetComponentInfo {
  layerId: string;
  name: string;
  component?: string;
  componentPath?: string[];
  sourceFile?: string;
  tag: string;
  text?: string;
  rect: LayerRect;
  styles: LayerStyles;
}

export interface CommentReply {
  id: string;
  author: string;
  text: string;
  createdAt: string;
}

export interface BoardCommentRecord {
  id: string;
  projectId: string;
  pinNumber: number;
  screenId: string;
  screenName: string;
  /** Optional New Features subsection id when pinned inside New Features (updates in place!) */
  featureSectionId?: string;
  featureSectionTitle?: string;
  section?: string;
  pin?: PinPosition;
  target?: TargetComponentInfo;
  comment: string;
  capturedAt: string;
  messageText: string;
  status: CommentStatus;
  resolved?: boolean;
  replies?: CommentReply[];
  createdAt: string;
  sentAt?: string;
  updatedAt?: string;
}

export interface MultiProjectCatalog {
  version: number;
  defaultProjectId: string;
  projects: ProjectSummary[];
}

function summarizeTarget(target?: TargetComponentInfo): string[] {
  if (!target) return [];
  const lines: string[] = [];
  const stack =
    target.componentPath && target.componentPath.length > 0
      ? ` (${target.componentPath.join(' > ')})`
      : '';
  const filePart = target.sourceFile ? ` · file: ${target.sourceFile}` : '';
  if (target.component) {
    lines.push(`Component: ${target.component}${stack}${filePart}`);
  } else if (target.sourceFile) {
    lines.push(`Component: ${target.name}${filePart}`);
  }

  const styleBits: string[] = [];
  styleBits.push(`<${target.tag}>`);
  if (target.text) {
    const clean = target.text.replace(/\s+/g, ' ').trim().slice(0, 60);
    styleBits.push(`"${clean}"`);
  }
  styleBits.push(`${Math.round(target.rect.w)}×${Math.round(target.rect.h)}px`);
  if (target.styles.fontSize) {
    styleBits.push(
      `font: ${target.styles.fontSize}${target.styles.fontWeight ? `/${target.styles.fontWeight}` : ''}${target.styles.color ? ` ${target.styles.color}` : ''}`
    );
  } else if (target.styles.color) {
    styleBits.push(`color: ${target.styles.color}`);
  }
  if (target.styles.background) styleBits.push(`bg: ${target.styles.background}`);
  if (target.styles.padding) styleBits.push(`pad: ${target.styles.padding}`);
  if (target.styles.borderRadius) styleBits.push(`radius: ${target.styles.borderRadius}`);

  lines.push(`Target: ${styleBits.join(' · ')}`);
  return lines;
}

export function slugifySectionTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || `feature-${Date.now().toString(36)}`;
}

/**
 * Formats the exact chat message shape for a Design Board comment,
 * enriched with exact component name, source file, and New Features subsection routing.
 */
export function formatBoardCommentMessage(params: {
  projectId: string;
  projectName: string;
  screenName: string;
  screenId: string;
  section?: string;
  pin?: PinPosition;
  target?: TargetComponentInfo;
  comment: string;
  capturedAt: string;
  sourceCode?: string;
  captureKey?: string;
  /** Target subsection under New Features (new or existing) */
  targetFeatureSection?: {
    id: string;
    title: string;
    isExisting: boolean;
  };
}): string {
  const sectionSuffix = params.section && params.section.trim()
    ? ` — section: ${params.section.trim()}`
    : '';
  const pinSuffix = params.pin
    ? ` (pin: x=${Math.round(params.pin.xPct)}%, y=${Math.round(params.pin.yPct)}%)`
    : '';
  const targetLines = summarizeTarget(params.target);
  const nf = params.targetFeatureSection;
  const nfFlag = nf
    ? ` --section ${nf.id} --section-title "${nf.title.replace(/"/g, '\\"')}"`
    : '';
  const nfNote = nf
    ? nf.isExisting
      ? `Target section: Update existing "New Features → ${nf.title}" subsection (${nf.id}) in place — do NOT create a new subsection.`
      : `Target section: Save into a new "New Features → ${nf.title}" subsection (${nf.id}), leaving Current untouched.`
    : null;

  if (params.projectId === 'kashfiyotchim') {
    return [
      `[Design board] ${params.screenName}${sectionSuffix}${pinSuffix}`,
      ...(nfNote ? [nfNote] : []),
      ...targetLines,
      `To Do: ${params.comment.trim()}`,
      `Screen id: ${params.screenId} · captured: ${params.capturedAt}`,
      `Fix it in the code (kashfiyotchim/user_front or admin_front), following that app's CLAUDE.md,`,
      `uncommitted on main, no deploy. Then run:`,
      `kashfiyotchim/scripts/design-board/capture.sh --screen ${params.screenId}${nfFlag}`,
      `and say in one line what changed.`,
    ].join('\n');
  }

  if (params.projectId === 'goal-tracker') {
    const codeLine = params.sourceCode ? ` · code: ${params.sourceCode}` : '';
    const onlyKey = params.captureKey || params.screenId.replace(/_dark$/, '');
    const syncNfFlag = nf
      ? ` --section ${nf.id} --section-title "${nf.title.replace(/"/g, '\\"')}" --screens ${params.screenId}`
      : '';
    return [
      `[Design board · Goal Tracker] ${params.screenName}${sectionSuffix}${pinSuffix}`,
      ...(nfNote ? [nfNote] : []),
      ...targetLines,
      `To Do: ${params.comment.trim()}`,
      `Screen id: ${params.screenId}${codeLine} · captured: ${params.capturedAt}`,
      `Fix it in goal-tracker (under lib/simple/), following CLAUDE.md,`,
      `uncommitted, no deploy. Then refresh the reference screenshot with:`,
      `ONLY=${onlyKey} sh dev_tools/screenshots.sh`,
      `and run node ui_ux/scripts/sync-goal-tracker.mjs${syncNfFlag}, then say in one line what changed.`,
    ].join('\n');
  }

  return [
    `[Design board · ${params.projectName}] ${params.screenName}${sectionSuffix}${pinSuffix}`,
    ...(nfNote ? [nfNote] : []),
    ...targetLines,
    `To Do: ${params.comment.trim()}`,
    `Screen id: ${params.screenId} · captured: ${params.capturedAt}`,
    `Fix it in the ${params.projectName} codebase following its CLAUDE.md and re-capture this screen.`,
  ].join('\n');
}

/**
 * Formats one or more saved To Do pins into a single consolidated chat prompt.
 * Routes changes from Current into a new subsection under "New Features", and routes
 * follow-up changes from an existing New Features subsection back into that SAME subsection.
 */
export function formatBatchBoardCommentsMessage(params: {
  projectId: string;
  projectName: string;
  targetFeatureSection?: {
    id: string;
    title: string;
    isExisting: boolean;
  };
  items: Array<{
    screenId: string;
    screenName: string;
    section?: string;
    pin?: PinPosition;
    target?: TargetComponentInfo;
    comment: string;
    capturedAt: string;
    sourceCode?: string;
    captureKey?: string;
    messageText?: string;
  }>;
}): string {
  const { projectId, projectName, items, targetFeatureSection: nf } = params;
  if (items.length === 0) return '';
  if (items.length === 1) {
    const it = items[0];
    return formatBoardCommentMessage({
      projectId,
      projectName,
      screenName: it.screenName,
      screenId: it.screenId,
      section: it.section,
      pin: it.pin,
      target: it.target,
      comment: it.comment,
      capturedAt: it.capturedAt,
      sourceCode: it.sourceCode,
      captureKey: it.captureKey,
      targetFeatureSection: nf,
    });
  }

  const uniqueScreens = Array.from(new Set(items.map((it) => it.screenId)));
  const headerTag =
    projectId === 'kashfiyotchim' ? '[Design board]' : `[Design board · ${projectName}]`;
  const nfFlag = nf
    ? ` --section ${nf.id} --section-title "${nf.title.replace(/"/g, '\\"')}"`
    : '';
  const nfLine = nf
    ? nf.isExisting
      ? `Target section: Update existing "New Features → ${nf.title}" subsection (${nf.id}) in place — do NOT create a new subsection.`
      : `Target section: Save into a new "New Features → ${nf.title}" subsection (${nf.id}), leaving Current untouched.`
    : null;

  const lines: string[] = [
    `${headerTag} Batch update — ${items.length} to-dos across ${uniqueScreens.length} ${
      uniqueScreens.length === 1 ? 'screen' : 'screens'
    }`,
    ...(nfLine ? [nfLine] : []),
    '',
  ];

  items.forEach((it, idx) => {
    const sectionSuffix = it.section && it.section.trim() ? ` — section: ${it.section.trim()}` : '';
    const pinSuffix = it.pin
      ? ` (pin: x=${Math.round(it.pin.xPct)}%, y=${Math.round(it.pin.yPct)}%)`
      : '';
    lines.push(`${idx + 1}. ${it.screenName}${sectionSuffix}${pinSuffix}`);
    for (const tl of summarizeTarget(it.target)) {
      lines.push(`   ${tl}`);
    }
    const codePart = it.sourceCode ? ` · code: ${it.sourceCode}` : '';
    lines.push(`   To Do: ${it.comment.trim()}`);
    lines.push(`   Screen id: ${it.screenId}${codePart} · captured: ${it.capturedAt}`);
    lines.push('');
  });

  if (projectId === 'kashfiyotchim') {
    lines.push(
      `Apply all ${items.length} fixes in the code (kashfiyotchim/user_front or admin_front), following each app's CLAUDE.md,`,
      `uncommitted on main, no deploy. Then re-capture the updated screens:`
    );
    for (const sid of uniqueScreens) {
      lines.push(`kashfiyotchim/scripts/design-board/capture.sh --screen ${sid}${nfFlag}`);
    }
    lines.push(`and summarize each change in one line.`);
  } else if (projectId === 'goal-tracker') {
    const keys = Array.from(
      new Set(items.map((it) => it.captureKey || it.screenId.replace(/_dark$/, '')))
    );
    const syncNfFlag = nf
      ? ` --section ${nf.id} --section-title "${nf.title.replace(/"/g, '\\"')}" --screens ${uniqueScreens.join(',')}`
      : '';
    lines.push(
      `Apply all ${items.length} fixes in goal-tracker (under lib/simple/), following CLAUDE.md,`,
      `uncommitted, no deploy. Then refresh the reference screenshots with:`,
      `ONLY=${keys.join(',')} sh dev_tools/screenshots.sh`,
      `and run node ui_ux/scripts/sync-goal-tracker.mjs${syncNfFlag}, then summarize each change in one line.`
    );
  } else {
    lines.push(
      `Apply all ${items.length} fixes in the ${projectName} codebase following its CLAUDE.md and re-capture the updated screens.`
    );
  }

  return lines.join('\n');
}

/**
 * Formats a chat command triggered when the user confirms "Implement" on a
 * New Features subsection (after promoting it into Current and removing the draft subsection).
 */
export function formatImplementFeatureSectionMessage(params: {
  projectId: string;
  projectName: string;
  section: BoardFeatureSection;
  relatedTodos?: BoardCommentRecord[];
  extraPrompt?: string;
}): string {
  const { projectId, projectName, section, relatedTodos = [], extraPrompt } = params;
  const headerTag =
    projectId === 'kashfiyotchim'
      ? '[Design board · Implement]'
      : `[Design board · ${projectName} · Implement]`;

  const screenList = section.screens || [];
  const lines: string[] = [
    `${headerTag} Implement "${section.title}" (${section.id})`,
    `The user confirmed implementing this New Features subsection (${screenList.length} ${
      screenList.length === 1 ? 'screen' : 'screens'
    }). Keep this subsection under New Features until the user removes it manually.`,
    '',
    'Screens in this feature:',
  ];

  screenList.forEach((s, i) => {
    const codeHint = s.sourceCode ? ` · code: ${s.sourceCode}` : '';
    lines.push(`${i + 1}. ${s.name} (id: ${s.id}, path: ${s.path}${codeHint})`);
  });

  if (relatedTodos.length > 0) {
    lines.push('', 'Requested changes / notes:');
    relatedTodos.forEach((t, i) => {
      const sec = t.section ? ` [${t.section}]` : '';
      lines.push(`${i + 1}. ${t.screenName}${sec}: ${t.comment.trim()}`);
    });
  }

  if (extraPrompt && extraPrompt.trim()) {
    lines.push('', 'Additional instructions:', extraPrompt.trim());
  }

  lines.push('');
  if (projectId === 'kashfiyotchim') {
    lines.push(
      `Implement and finalize these changes cleanly in the Kashfiyotchim codebase (user_front / admin_front / backend if needed), following each app's CLAUDE.md.`,
      `Run typechecks/tests to verify everything passes. Do NOT create a new subsection under New Features — if any screen changes further, refresh it directly in Current with:`,
      ...screenList.map((s) => `kashfiyotchim/scripts/design-board/capture.sh --screen ${s.id}`),
      `Leave uncommitted unless asked to commit/deploy, and summarize what was implemented.`
    );
  } else if (projectId === 'goal-tracker') {
    const keys = Array.from(
      new Set(screenList.map((s) => s.captureKey || s.id.replace(/_dark$/, '')))
    );
    lines.push(
      `Implement and finalize these changes cleanly in goal-tracker following CLAUDE.md, write and run all relevant tests, and if any screen changes further refresh Current with:`,
      `ONLY=${keys.join(',')} sh dev_tools/screenshots.sh`,
      `and node ui_ux/scripts/sync-goal-tracker.mjs (without --section). Summarize what was implemented.`
    );
  } else {
    lines.push(
      `Implement and finalize these changes cleanly in ${projectName} following its CLAUDE.md, run tests, and update Current on the Design Board.`
    );
  }

  return lines.join('\n');
}

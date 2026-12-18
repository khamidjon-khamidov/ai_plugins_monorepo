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

/**
 * Formats the exact chat message shape for a Design Board comment,
 * enriched with exact component name, source file, and styles when selected in Figma Dev Mode.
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
}): string {
  const sectionSuffix = params.section && params.section.trim()
    ? ` — section: ${params.section.trim()}`
    : '';
  const pinSuffix = params.pin
    ? ` (pin: x=${Math.round(params.pin.xPct)}%, y=${Math.round(params.pin.yPct)}%)`
    : '';
  const targetLines = summarizeTarget(params.target);

  if (params.projectId === 'kashfiyotchim') {
    return [
      `[Design board] ${params.screenName}${sectionSuffix}${pinSuffix}`,
      ...targetLines,
      `Comment: ${params.comment.trim()}`,
      `Screen id: ${params.screenId} · captured: ${params.capturedAt}`,
      `Fix it in the code (kashfiyotchim/user_front or admin_front), following that app's CLAUDE.md,`,
      `uncommitted on main, no deploy. Then run:`,
      `kashfiyotchim/scripts/design-board/capture.sh --screen ${params.screenId}`,
      `and say in one line what changed.`,
    ].join('\n');
  }

  if (params.projectId === 'goal-tracker') {
    const codeLine = params.sourceCode ? ` · code: ${params.sourceCode}` : '';
    const onlyKey = params.captureKey || params.screenId.replace(/_dark$/, '');
    return [
      `[Design board · Goal Tracker] ${params.screenName}${sectionSuffix}${pinSuffix}`,
      ...targetLines,
      `Comment: ${params.comment.trim()}`,
      `Screen id: ${params.screenId}${codeLine} · captured: ${params.capturedAt}`,
      `Fix it in goal-tracker (under lib/simple/), following CLAUDE.md,`,
      `uncommitted, no deploy. Then refresh the reference screenshot with:`,
      `ONLY=${onlyKey} sh dev_tools/screenshots.sh`,
      `and run ui_ux/scripts/sync-goal-tracker.mjs, then say in one line what changed.`,
    ].join('\n');
  }

  return [
    `[Design board · ${params.projectName}] ${params.screenName}${sectionSuffix}${pinSuffix}`,
    ...targetLines,
    `Comment: ${params.comment.trim()}`,
    `Screen id: ${params.screenId} · captured: ${params.capturedAt}`,
    `Fix it in the ${params.projectName} codebase following its CLAUDE.md and re-capture this screen.`,
  ].join('\n');
}

/**
 * Formats one or more saved To Do pins into a single consolidated chat prompt.
 * Single item uses the exact single-comment shape; multiple items are numbered cleanly
 * with deduplicated re-capture commands at the end.
 */
export function formatBatchBoardCommentsMessage(params: {
  projectId: string;
  projectName: string;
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
  const { projectId, projectName, items } = params;
  if (items.length === 0) return '';
  if (items.length === 1) {
    const it = items[0];
    return (
      it.messageText ||
      formatBoardCommentMessage({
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
      })
    );
  }

  const uniqueScreens = Array.from(new Set(items.map((it) => it.screenId)));
  const headerTag =
    projectId === 'kashfiyotchim' ? '[Design board]' : `[Design board · ${projectName}]`;

  const lines: string[] = [
    `${headerTag} Batch update — ${items.length} to-dos across ${uniqueScreens.length} ${
      uniqueScreens.length === 1 ? 'screen' : 'screens'
    }`,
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
      lines.push(`kashfiyotchim/scripts/design-board/capture.sh --screen ${sid}`);
    }
    lines.push(`and summarize each change in one line.`);
  } else if (projectId === 'goal-tracker') {
    const keys = Array.from(
      new Set(items.map((it) => it.captureKey || it.screenId.replace(/_dark$/, '')))
    );
    lines.push(
      `Apply all ${items.length} fixes in goal-tracker (under lib/simple/), following CLAUDE.md,`,
      `uncommitted, no deploy. Then refresh the reference screenshots with:`,
      `ONLY=${keys.join(',')} sh dev_tools/screenshots.sh`,
      `and run ui_ux/scripts/sync-goal-tracker.mjs, then summarize each change in one line.`
    );
  } else {
    lines.push(
      `Apply all ${items.length} fixes in the ${projectName} codebase following its CLAUDE.md and re-capture the updated screens.`
    );
  }

  return lines.join('\n');
}

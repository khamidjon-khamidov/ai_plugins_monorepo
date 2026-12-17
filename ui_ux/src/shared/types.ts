export type ProjectStatus = 'active' | 'planned';

export interface ProjectGroupDef {
  id: string;
  label: string;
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
  screenCount: number;
  updatedAtLocal?: string;
}

export interface BoardScreen {
  id: string;
  /** Group id (e.g. 'member' | 'admin' for Kashfiyotchim; 'todo' | 'goals' | 'notes' for Goal Tracker) */
  group: string;
  /** Legacy alias kept for backward compatibility with Kashfiyotchim manifest.json */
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
}

export interface BoardManifest {
  version: number;
  projectId?: string;
  projectName?: string;
  updatedAt: string;
  updatedAtLocal: string;
  outputDir?: string;
  groups?: ProjectGroupDef[];
  screens: BoardScreen[];
}

export type CommentStatus = 'queued' | 'sent' | 'updated';

export interface PinPosition {
  /** 0..100 percentage across screen width */
  xPct: number;
  /** 0..100 percentage down full screen height */
  yPct: number;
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

/**
 * Formats the exact chat message shape for a Design Board comment.
 * Keeps Kashfiyotchim's exact spec shape and adapts cleanly for Goal Tracker & future projects.
 */
export function formatBoardCommentMessage(params: {
  projectId: string;
  projectName: string;
  screenName: string;
  screenId: string;
  section?: string;
  pin?: PinPosition;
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

  if (params.projectId === 'kashfiyotchim') {
    return [
      `[Design board] ${params.screenName}${sectionSuffix}${pinSuffix}`,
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
    `Comment: ${params.comment.trim()}`,
    `Screen id: ${params.screenId} · captured: ${params.capturedAt}`,
    `Fix it in the ${params.projectName} codebase following its CLAUDE.md and re-capture this screen.`,
  ].join('\n');
}

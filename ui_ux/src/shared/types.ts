export type ScreenApp = 'member' | 'admin';

export interface BoardScreen {
  id: string;
  app: ScreenApp;
  name: string;
  path: string;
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
  updatedAt: string;
  updatedAtLocal: string;
  outputDir?: string;
  screens: BoardScreen[];
}

export type CommentStatus = 'queued' | 'sent' | 'updated';

export interface BoardCommentRecord {
  id: string;
  screenId: string;
  screenName: string;
  section?: string;
  comment: string;
  capturedAt: string;
  messageText: string;
  status: CommentStatus;
  createdAt: string;
  sentAt?: string;
  updatedAt?: string;
}

export interface BoardStateSnapshot {
  manifest: BoardManifest | null;
  manifestMtimeMs: number;
  comments: BoardCommentRecord[];
  updatedScreenIds: string[];
  boardDir: string;
  captureScriptPath: string;
}

/**
 * Formats the exact chat message shape specified by the Design Board contract.
 */
export function formatBoardCommentMessage(params: {
  screenName: string;
  screenId: string;
  section?: string;
  comment: string;
  capturedAt: string;
}): string {
  const sectionSuffix = params.section && params.section.trim()
    ? ` — section: ${params.section.trim()}`
    : '';
  return [
    `[Design board] ${params.screenName}${sectionSuffix}`,
    `Comment: ${params.comment.trim()}`,
    `Screen id: ${params.screenId} · captured: ${params.capturedAt}`,
    `Fix it in the code (kashfiyotchim/user_front or admin_front), following that app's CLAUDE.md,`,
    `uncommitted on main, no deploy. Then run:`,
    `kashfiyotchim/scripts/design-board/capture.sh --screen ${params.screenId}`,
    `and say in one line what changed.`,
  ].join('\n');
}

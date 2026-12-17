// State & API contract for the Kashfiyotchim Design Board Claude Desktop mod.

export type DesignBoardAppGroup = 'all' | 'member' | 'admin';
export type CompareVersion = 'current' | 'previous';
export type QueueItemStatus = 'queued' | 'sent' | 'updated';

export interface ManifestScreen {
  id: string;
  app: 'member' | 'admin';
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

export interface DesignBoardManifest {
  version: number;
  updatedAt: string;
  updatedAtLocal: string;
  outputDir?: string;
  screens: ManifestScreen[];
}

export interface QueuedComment {
  id: string;
  screenId: string;
  screenName: string;
  section?: string;
  comment: string;
  capturedAt: string;
  messageText: string;
  status: QueueItemStatus;
  createdAt: string;
  sentAt?: string;
}

export interface DesignBoardModState {
  filter: DesignBoardAppGroup;
  search: string;
  manifestMtimeMs: number;
  manifest: DesignBoardManifest | null;
  draftComments: Record<string, string>;
  draftSections: Record<string, string>;
  versionChoice: Record<string, CompareVersion>;
  screenVersions: Record<string, string>;
  updatedScreens: Record<string, boolean>;
  queue: QueuedComment[];
  isTurnBusy: boolean;
}

export interface ClaudeDesktopModContext {
  state: {
    get<K extends keyof DesignBoardModState>(key: K): DesignBoardModState[K] | undefined;
    set<K extends keyof DesignBoardModState>(key: K, value: DesignBoardModState[K]): void;
    update(patch: Partial<DesignBoardModState>): void;
  };
  fs: {
    read(filePath: string, opts: { as: 'bytes' }): Promise<Uint8Array>;
    read(filePath: string, opts?: { as?: 'utf8' }): Promise<string>;
    stat(filePath: string): Promise<{ mtimeMs: number; size: number } | null>;
  };
  clock: {
    every(intervalMs: number, handler: () => void | Promise<void>): () => void;
  };
  prompt: {
    submit(opts: { text: string }): Promise<{ queued?: boolean } | void>;
  };
  ui: {
    open(opts: { id: string; title: string }): void;
    invalidate(id?: string): void;
  };
  commands: {
    register(name: string, handler: (args: string) => void | Promise<void>): void;
  };
  hooks: {
    on(event: string, handler: (payload: any) => void | Promise<void>): void;
  };
}

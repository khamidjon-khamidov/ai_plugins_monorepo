export type StepStatus = 'todo' | 'in_progress' | 'done';

export interface PathStep {
  id: string;
  title: string;
  note?: string;
  category?: string;
  status: StepStatus;
  url?: string;
  file?: string;
}

export interface PathStage {
  id: string;
  badge: string;
  title: string;
  period: string;
  curriculum?: string;
  subsFrom: number;
  subsTo: number;
  lever: string;
  steps: PathStep[];
}

export interface GrowthPathData {
  version: number;
  projectId: string;
  title: string;
  channel: string;
  currentSubs: number;
  startSubs: number;
  targetSubs: number;
  updatedAt: string;
  stages: PathStage[];
}

export interface PostInventoryItem {
  relPath: string;
  status: 'posted' | 'tested' | 'draft';
  title: string;
  url?: string;
}

export interface PostInventorySummary {
  total: number;
  posted: number;
  tested: number;
  draft: number;
  recent: PostInventoryItem[];
}

export interface GrowthPathPayload {
  data: GrowthPathData;
  posts: PostInventorySummary;
  focusStageId: string | null;
  dataFilePath: string;
}

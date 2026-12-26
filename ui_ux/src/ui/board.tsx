import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import {
  formatBatchBoardCommentsMessage,
  formatBoardCommentMessage,
  formatImplementFeatureSectionMessage,
  slugifySectionTitle,
  type BoardCommentRecord,
  type BoardFeatureSection,
  type BoardManifest,
  type BoardScreen,
  type LayerNode,
  type MultiProjectCatalog,
  type PinPosition,
  type ProjectFeatureDef,
  type ProjectSummary,
  type ScreenLayersDocument,
  type TargetComponentInfo,
} from '../shared/types.js';
import {
  IconBrand,
  IconCheck,
  IconCheckSquare,
  IconChevronDown,
  IconChevronRight,
  IconCode,
  IconCopy,
  IconCursor,
  IconEdit,
  IconFit,
  IconFrame,
  IconHand,
  IconLayers,
  IconMinus,
  IconMoon,
  IconPanelRight,
  IconPinPlus,
  IconPlus,
  IconRefresh,
  IconRotateCcw,
  IconSearch,
  IconSend,
  IconSparkles,
  IconSun,
  IconTrash,
  IconX,
} from './icons.js';

declare global {
  interface Window {
    __DESIGN_BOARD_STATIC__?: boolean;
    __DESIGN_BOARD_DATA_BASE__?: string;
  }
}

type ToolMode = 'select' | 'hand' | 'comment';
type CommentFilter = 'open' | 'resolved' | 'all';
type ThemeFilter = 'all' | 'light' | 'dark';
type RightPanelTab = 'screens' | 'comments';

interface ScreenFrameDocument {
  version: number;
  screenId: string;
  capturedAt: string;
  width: number;
  height: number;
  globalCss?: string;
  shadowCss?: string;
  styleRef?: string;
  globalRef?: string;
  htmlClass?: string;
  htmlStyle?: string;
  bodyClass?: string;
  bodyStyle?: string;
  bodyHtml: string;
}

interface CanvasFrameLayout {
  screen: BoardScreen;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface CanvasRowLayout {
  feature: ProjectFeatureDef;
  /** Non-empty when this row represents a subsection inside "New Features" */
  featureSectionId?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  frames: CanvasFrameLayout[];
}

function screenKey(s: { id: string; featureSectionId?: string }): string {
  return s.featureSectionId ? `${s.featureSectionId}::${s.id}` : s.id;
}

function suggestNewFeatureTitle(items: BoardCommentRecord[]): string {
  const uniqueNames = Array.from(
    new Set(
      items.map((c) => {
        const parts = c.screenName.split('·').map((p) => p.trim());
        return parts[parts.length - 1] || c.screenName;
      })
    )
  );
  if (uniqueNames.length === 0) return 'UI Update';
  if (uniqueNames.length === 1) return `${uniqueNames[0]} Update`;
  if (uniqueNames.length === 2) return `${uniqueNames[0]} & ${uniqueNames[1]}`;
  return `${uniqueNames[0]} + ${uniqueNames.length - 1} Screens`;
}

interface DraftPin {
  screen: BoardScreen;
  pin: PinPosition;
  worldX: number;
  worldY: number;
  target?: TargetComponentInfo;
}

const ARTBOARD_DISPLAY_W = 390;
const ARTBOARD_GAP_X = 64;
const SECTION_PAD_X = 40;
const SECTION_PAD_TOP = 72;
const SECTION_PAD_BOTTOM = 40;
const SECTION_GAP_Y = 128;
const STATIC_COMMENTS_PREFIX = 'kk-figma-board-comments-v2:';

const DECORATIVE_COMPONENTS = new Set([
  'SpaceBackdrop',
  'Planet',
  'BlocksSceneBackdrop',
  'RenderErrorBoundary',
]);

const injectedGlobalCss = new Set<string>();
const sharedCssPromiseCache = new Map<string, Promise<string>>();

function ensureGlobalCss(css?: string): void {
  if (!css || !css.trim() || typeof document === 'undefined') return;
  const key = `${css.length}:${css.slice(0, 80)}`;
  if (injectedGlobalCss.has(key)) return;
  injectedGlobalCss.add(key);
  const style = document.createElement('style');
  style.setAttribute('data-db-global', 'true');
  style.textContent = css;
  document.head.appendChild(style);
}

function isStaticViewerMode(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.__DESIGN_BOARD_STATIC__) return true;
  return window.parent === window;
}

function getDataBase(): string {
  return (window.__DESIGN_BOARD_DATA_BASE__ || './board-data').replace(/\/$/, '');
}

function loadStaticComments(projectId: string): BoardCommentRecord[] {
  try {
    const raw = localStorage.getItem(`${STATIC_COMMENTS_PREFIX}${projectId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveStaticComments(projectId: string, list: BoardCommentRecord[]): void {
  try {
    localStorage.setItem(`${STATIC_COMMENTS_PREFIX}${projectId}`, JSON.stringify(list.slice(-300)));
  } catch {}
}

function isUnsentTodo(c: BoardCommentRecord): boolean {
  return !c.resolved && (c.status === 'draft' || c.status === 'queued');
}

function statusPill(rec: BoardCommentRecord): { text: string; cls: string } {
  if (rec.resolved) return { text: 'Done', cls: 'fg-pill fg-pill-green' };
  if (rec.status === 'draft' || rec.status === 'queued') {
    return { text: 'Unsent', cls: 'fg-pill fg-pill-blue' };
  }
  if (rec.status === 'updated') return { text: 'Updated', cls: 'fg-pill fg-pill-green' };
  return { text: 'Sent', cls: 'fg-pill fg-pill-indigo' };
}

function flattenLayers(nodes: LayerNode[], out: LayerNode[] = []): LayerNode[] {
  for (const n of nodes) {
    out.push(n);
    if (n.children?.length) flattenLayers(n.children, out);
  }
  return out;
}

function hitTestLayerForPin(
  doc: ScreenLayersDocument | null | undefined,
  nx: number,
  ny: number
): TargetComponentInfo | undefined {
  if (!doc?.nodes?.length) return undefined;
  const flat = flattenLayers(doc.nodes);
  const allHits = flat.filter((n) => {
    const r = n.rect;
    return nx >= r.x && nx <= r.x + r.w && ny >= r.y && ny <= r.y + r.h;
  });
  if (allHits.length === 0) return undefined;
  const nonDec = allHits.filter((n) => !DECORATIVE_COMPONENTS.has(n.component || ''));
  const hits = nonDec.length > 0 ? nonDec : allHits;
  hits.sort((a, b) => a.rect.w * a.rect.h - b.rect.w * b.rect.h);
  const hit = hits[0];
  return {
    layerId: hit.id,
    name: hit.name,
    component: hit.component,
    componentPath: hit.componentPath,
    sourceFile: hit.sourceFile,
    tag: hit.tag,
    text: hit.text,
    rect: hit.rect,
    styles: hit.styles,
  };
}

function computeFeatureRowsLayout(
  screens: BoardScreen[],
  features: ProjectFeatureDef[]
): { rows: CanvasRowLayout[]; bounds: { minX: number; minY: number; maxX: number; maxY: number } } {
  const ordered: ProjectFeatureDef[] = [];
  const seen = new Set<string>();
  for (const f of features) {
    if (!seen.has(f.id)) {
      ordered.push(f);
      seen.add(f.id);
    }
  }
  for (const s of screens) {
    const fid = s.feature || s.group || s.app || 'main';
    if (!seen.has(fid)) {
      ordered.push({ id: fid, label: fid, group: s.group || s.app, color: '#0d99ff' });
      seen.add(fid);
    }
  }

  const rows: CanvasRowLayout[] = [];
  let cursorY = 76;
  let maxX = 400;

  for (const feature of ordered) {
    const items = screens.filter((s) => (s.feature || s.group || s.app || 'main') === feature.id);
    if (items.length === 0) continue;

    let cursorX = SECTION_PAD_X;
    let maxFrameH = 0;
    const frames: CanvasFrameLayout[] = [];

    for (const s of items) {
      const natW = s.width || 390;
      const natH = s.height || 844;
      const dispW = ARTBOARD_DISPLAY_W;
      const dispH = Math.max(420, Math.round((natH / natW) * dispW));
      frames.push({
        screen: s,
        x: 60 + cursorX,
        y: cursorY + SECTION_PAD_TOP,
        w: dispW,
        h: dispH,
      });
      cursorX += dispW + ARTBOARD_GAP_X;
      if (dispH > maxFrameH) maxFrameH = dispH;
    }

    const rowW = cursorX - ARTBOARD_GAP_X + SECTION_PAD_X;
    const rowH = SECTION_PAD_TOP + maxFrameH + SECTION_PAD_BOTTOM;
    rows.push({
      feature,
      x: 60,
      y: cursorY,
      w: rowW,
      h: rowH,
      frames,
    });

    maxX = Math.max(maxX, 60 + rowW);
    cursorY += rowH + SECTION_GAP_Y;
  }

  return {
    rows,
    bounds: { minX: 40, minY: 20, maxX: maxX + 40, maxY: Math.max(cursorY, 500) },
  };
}

function computeNewFeaturesLayout(
  sections: BoardFeatureSection[]
): { rows: CanvasRowLayout[]; bounds: { minX: number; minY: number; maxX: number; maxY: number } } {
  const rows: CanvasRowLayout[] = [];
  let cursorY = 76;
  let maxX = 400;

  for (const sec of sections) {
    if (!sec.screens || sec.screens.length === 0) continue;
    let cursorX = SECTION_PAD_X;
    let maxFrameH = 0;
    const frames: CanvasFrameLayout[] = [];

    for (const s of sec.screens) {
      const natW = s.width || 390;
      const natH = s.height || 844;
      const dispW = ARTBOARD_DISPLAY_W;
      const dispH = Math.max(420, Math.round((natH / natW) * dispW));
      frames.push({
        screen: { ...s, featureSectionId: sec.id },
        x: 60 + cursorX,
        y: cursorY + SECTION_PAD_TOP,
        w: dispW,
        h: dispH,
      });
      cursorX += dispW + ARTBOARD_GAP_X;
      if (dispH > maxFrameH) maxFrameH = dispH;
    }

    const rowW = cursorX - ARTBOARD_GAP_X + SECTION_PAD_X;
    const rowH = SECTION_PAD_TOP + maxFrameH + SECTION_PAD_BOTTOM;
    rows.push({
      feature: { id: sec.id, label: sec.title, group: 'New Feature', color: '#8b5cf6' },
      featureSectionId: sec.id,
      x: 60,
      y: cursorY,
      w: rowW,
      h: rowH,
      frames,
    });
    maxX = Math.max(maxX, 60 + rowW);
    cursorY += rowH + SECTION_GAP_Y;
  }

  return {
    rows,
    bounds: { minX: 40, minY: 20, maxX: maxX + 40, maxY: Math.max(cursorY, 500) },
  };
}

interface ShadowDomFrameProps {
  projectId: string;
  screen: BoardScreen;
  version: 'current' | 'previous';
  staticMode: boolean;
  loadFrame: (
    projectId: string,
    screenId: string,
    version: 'current' | 'previous',
    cacheBust: string,
    sectionId?: string
  ) => Promise<ScreenFrameDocument | null>;
}

const FRAME_FETCH_CONCURRENCY = 4;
let activeFrameFetches = 0;
const pendingFrameQueue: Array<() => void> = [];

function runWithFrameConcurrency<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      activeFrameFetches++;
      task()
        .then(resolve, reject)
        .finally(() => {
          activeFrameFetches--;
          const next = pendingFrameQueue.shift();
          if (next) next();
        });
    };
    if (activeFrameFetches < FRAME_FETCH_CONCURRENCY) {
      start();
    } else {
      pendingFrameQueue.push(start);
    }
  });
}

function ShadowDomFrame({ projectId, screen, version, staticMode, loadFrame }: ShadowDomFrameProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [frameDoc, setFrameDoc] = useState<ScreenFrameDocument | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const cacheBust = screen.capturedAt || '1';

  useEffect(() => {
    let cancelled = false;
    setLoadFailed(false);
    (async () => {
      const doc = await loadFrame(projectId, screen.id, version, cacheBust, screen.featureSectionId);
      if (cancelled) return;
      if (doc) {
        setFrameDoc(doc);
      } else {
        setLoadFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, screen.id, screen.featureSectionId, version, cacheBust, staticMode, loadFrame, retryTick]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !frameDoc) return;
    ensureGlobalCss(frameDoc.globalCss);
    const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '';

    const style = document.createElement('style');
    style.textContent = `
      :host {
        all: initial;
        display: block;
        width: ${frameDoc.width}px;
        height: ${frameDoc.height}px;
        position: relative;
        overflow: hidden;
        contain: layout style;
      }
      .db-shadow-root {
        width: ${frameDoc.width}px;
        height: ${frameDoc.height}px;
        position: relative;
        overflow: hidden;
        transform: translateZ(0);
      }
      .db-shadow-body {
        width: ${frameDoc.width}px;
        min-height: ${frameDoc.height}px;
        position: relative;
        margin: 0;
        pointer-events: none;
      }
      *, *::before, *::after {
        animation: none !important;
        transition: none !important;
      }
      ${frameDoc.shadowCss || ''}
    `;
    shadow.appendChild(style);

    const rootDiv = document.createElement('div');
    rootDiv.className = `db-shadow-root ${frameDoc.htmlClass || ''}`.trim();
    if (frameDoc.htmlStyle) rootDiv.setAttribute('style', frameDoc.htmlStyle);

    const bodyDiv = document.createElement('div');
    bodyDiv.className = `db-shadow-body ${frameDoc.bodyClass || ''}`.trim();
    if (frameDoc.bodyStyle) bodyDiv.setAttribute('style', frameDoc.bodyStyle);
    bodyDiv.innerHTML = frameDoc.bodyHtml;

    rootDiv.appendChild(bodyDiv);
    shadow.appendChild(rootDiv);
  }, [frameDoc]);

  const h = frameDoc?.height || screen.height || 844;
  return (
    <div ref={hostRef} className="fg-shadow-host" style={{ width: ARTBOARD_DISPLAY_W, height: h }}>
      {!frameDoc && (
        <div className="fg-artboard-placeholder" style={{ height: h }}>
          {loadFailed ? (
            <button
              type="button"
              onClick={() => setRetryTick((n) => n + 1)}
              style={{
                padding: '6px 12px',
                borderRadius: 8,
                border: '1px solid currentColor',
                background: 'transparent',
                color: 'inherit',
                cursor: 'pointer',
                fontSize: 12,
              }}
            >
              Retry loading component
            </button>
          ) : (
            'Loading components…'
          )}
        </div>
      )}
    </div>
  );
}

interface ArtboardImagesProps {
  projectId: string;
  screen: BoardScreen;
  version: 'current' | 'previous';
  staticMode: boolean;
  loadImage: (
    projectId: string,
    version: 'current' | 'previous',
    part: string,
    cacheBust: string,
    sectionId?: string
  ) => Promise<string | null>;
}

function ArtboardImages({ projectId, screen, version, staticMode, loadImage }: ArtboardImagesProps) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const parts = version === 'previous' ? screen.previousParts || screen.parts : screen.parts;
  const cacheBust = screen.capturedAt || '1';
  const base = getDataBase();

  useEffect(() => {
    if (staticMode) return;
    let cancelled = false;
    (async () => {
      const next: Record<string, string> = {};
      for (const part of parts) {
        const u = await loadImage(projectId, version, part, cacheBust, screen.featureSectionId);
        if (cancelled) return;
        if (u) next[part] = u;
      }
      if (!cancelled) setUrls(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, staticMode, version, parts.join('|'), cacheBust, screen.featureSectionId, loadImage]);

  const staticRoot = screen.featureSectionId
    ? `${base}/${encodeURIComponent(projectId)}/sections/${encodeURIComponent(screen.featureSectionId)}`
    : `${base}/${encodeURIComponent(projectId)}`;

  return (
    <>
      {parts.map((part, idx) => {
        const src = staticMode
          ? `${staticRoot}/${version}/${encodeURIComponent(part)}?v=${encodeURIComponent(cacheBust)}`
          : urls[part];
        if (!src) {
          return (
            <div key={part} className="fg-artboard-placeholder">
              Loading…
            </div>
          );
        }
        return (
          <img
            key={`${part}-${cacheBust}`}
            src={src}
            alt={`${screen.name}${parts.length > 1 ? ` (${idx + 1})` : ''}`}
            loading="lazy"
            draggable={false}
            className="fg-artboard-img"
          />
        );
      })}
    </>
  );
}

function ArtboardContent(props: {
  projectId: string;
  screen: BoardScreen;
  version: 'current' | 'previous';
  staticMode: boolean;
  loadImage: ArtboardImagesProps['loadImage'];
  loadFrame: ShadowDomFrameProps['loadFrame'];
}) {
  const useDom =
    props.version === 'previous' ? Boolean(props.screen.hasPreviousFrame) : Boolean(props.screen.hasFrame);
  if (useDom) {
    return (
      <ShadowDomFrame
        projectId={props.projectId}
        screen={props.screen}
        version={props.version}
        staticMode={props.staticMode}
        loadFrame={props.loadFrame}
      />
    );
  }
  return (
    <ArtboardImages
      projectId={props.projectId}
      screen={props.screen}
      version={props.version}
      staticMode={props.staticMode}
      loadImage={props.loadImage}
    />
  );
}

export function DesignBoardApp() {
  const staticMode = useMemo(() => isStaticViewerMode(), []);
  const mcpAppRef = useRef<App | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const imageCacheRef = useRef<Map<string, string>>(new Map());
  const frameCacheRef = useRef<Map<string, ScreenFrameDocument>>(new Map());
  const layersCacheRef = useRef<Map<string, ScreenLayersDocument | null>>(new Map());
  const mtimeRef = useRef<number>(0);

  // Studio chrome state (unified Right Panel for Sections + To Do)
  const [canvasTheme, setCanvasTheme] = useState<'dark' | 'light'>('dark');
  const [rightOpen, setRightOpen] = useState(true);
  const [rightTab, setRightTab] = useState<RightPanelTab>('screens');
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);

  // Project & data state
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('kashfiyotchim');
  const [manifest, setManifest] = useState<BoardManifest | null>(null);
  const [comments, setComments] = useState<BoardCommentRecord[]>([]);
  const [updatedIds, setUpdatedIds] = useState<Set<string>>(new Set());
  const [canMessage, setCanMessage] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // Multi-feature / group / theme filters
  // activeTab can be 'all', 'group:<groupId>', or 'feature:<featureId>'
  const [activeTab, setActiveTab] = useState<string>('all');
  const [themeFilter, setThemeFilter] = useState<ThemeFilter>('all');
  const [search, setSearch] = useState('');
  const [commentFilter, setCommentFilter] = useState<CommentFilter>('open');
  // Collapsible tree state inside Sections:
  // Top-level roots ('current', 'new-features') start expanded; all subsections & screens start collapsed.
  const [collapsedNodes, setCollapsedNodes] = useState<Record<string, boolean>>({});
  const isNodeCollapsed = useCallback(
    (nodeKey: string, defaultCollapsed = false) => {
      if (search.trim()) return false;
      return nodeKey in collapsedNodes ? collapsedNodes[nodeKey] : defaultCollapsed;
    },
    [collapsedNodes, search]
  );
  const toggleCollapse = useCallback((nodeKey: string, defaultCollapsed = false) => {
    setCollapsedNodes((prev) => {
      const cur = nodeKey in prev ? prev[nodeKey] : defaultCollapsed;
      return { ...prev, [nodeKey]: !cur };
    });
  }, []);

  // Figma canvas camera & tools
  const [camera, setCamera] = useState({ x: 30, y: 24, zoom: 0.52 });
  const [tool, setTool] = useState<ToolMode>('select');
  const [spaceDown, setSpaceDown] = useState(false);
  const [panning, setPanning] = useState(false);
  const panOriginRef = useRef<{ x: number; y: number; camX: number; camY: number } | null>(null);
  const [selectedScreenId, setSelectedScreenId] = useState<string | null>(null);

  // Figma Pin Commenting state
  const [draftPin, setDraftPin] = useState<DraftPin | null>(null);
  const [draftCommentText, setDraftCommentText] = useState('');
  const [draftSection, setDraftSection] = useState('');
  const [activePinId, setActivePinId] = useState<string | null>(null);
  const [editingTodoId, setEditingTodoId] = useState<string | null>(null);
  const [editTodoText, setEditTodoText] = useState('');
  const [replyDraft, setReplyDraft] = useState('');
  const [newFeatureNameDraft, setNewFeatureNameDraft] = useState('');
  const [sendingBatch, setSendingBatch] = useState(false);
  const [implementTarget, setImplementTarget] = useState<BoardFeatureSection | null>(null);
  const [implementExtraPrompt, setImplementExtraPrompt] = useState('');
  const [implementing, setImplementing] = useState(false);
  const [showNfHighlights, setShowNfHighlights] = useState(false);
  const implementDialogRef = useRef<HTMLDialogElement | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || projects[0] || null,
    [projects, activeProjectId]
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2800);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = canvasTheme;
    document.documentElement.style.colorScheme = canvasTheme;
  }, [canvasTheme]);

  // Silent background layer loader so pin drops automatically attach exact React component + file path
  const fetchLayersSilent = useCallback(
    async (
      projectId: string,
      screenId: string,
      cacheBust?: string,
      sectionId?: string
    ): Promise<ScreenLayersDocument | null> => {
      const key = `${projectId}:${sectionId || 'current'}:${screenId}`;
      if (layersCacheRef.current.has(key)) return layersCacheRef.current.get(key) || null;
      try {
        if (staticMode) {
          const base = getDataBase();
          const rootUrl = sectionId
            ? `${base}/${encodeURIComponent(projectId)}/sections/${encodeURIComponent(sectionId)}`
            : `${base}/${encodeURIComponent(projectId)}`;
          const res = await fetch(
            `${rootUrl}/layers/${encodeURIComponent(screenId)}.json?v=${encodeURIComponent(cacheBust || '1')}`
          );
          const doc = res.ok ? ((await res.json()) as ScreenLayersDocument) : null;
          layersCacheRef.current.set(key, doc);
          return doc;
        }
        if (mcpAppRef.current) {
          const res = await mcpAppRef.current.callServerTool({
            name: 'app_get_screen_layers',
            arguments: { projectId, screenId, ...(sectionId ? { sectionId } : {}) },
          });
          const doc = ((res?.structuredContent as any)?.layers as ScreenLayersDocument | null) || null;
          layersCacheRef.current.set(key, doc);
          return doc;
        }
      } catch {}
      layersCacheRef.current.set(key, null);
      return null;
    },
    [staticMode]
  );

  const applyProjectPayload = useCallback((data: any, prevManifest: BoardManifest | null) => {
    if (!data) return;
    if (Array.isArray(data.projects)) setProjects(data.projects);
    if (typeof data.manifestMtimeMs === 'number') mtimeRef.current = data.manifestMtimeMs;
    if (data.manifest !== undefined) {
      const next = data.manifest as BoardManifest | null;
      if (prevManifest && next && prevManifest.projectId === next.projectId) {
        const oldById = new Map(prevManifest.screens.map((s) => [s.id, s.capturedAt]));
        for (const s of next.screens) {
          if (oldById.get(s.id) && oldById.get(s.id) !== s.capturedAt) {
            for (const key of [...imageCacheRef.current.keys()]) {
              if (key.includes(`:${s.id}.`) || key.includes(`:${s.id}:`)) imageCacheRef.current.delete(key);
            }
            for (const key of [...frameCacheRef.current.keys()]) {
              if (key.includes(`:${s.id}:`)) frameCacheRef.current.delete(key);
            }
            layersCacheRef.current.delete(`${next.projectId}:${s.id}`);
          }
        }
      }
      setManifest(next);
    }
    if (Array.isArray(data.comments)) setComments(data.comments);
    if (Array.isArray(data.updatedScreenIds)) setUpdatedIds(new Set(data.updatedScreenIds));
  }, []);

  const loadProject = useCallback(
    async (projectId: string, resetFilters = true) => {
      setActiveProjectId(projectId);
      setProjectMenuOpen(false);
      setDraftPin(null);
      setActivePinId(null);
      setSelectedScreenId(null);
      mtimeRef.current = 0;
      if (resetFilters) {
        setActiveTab('all');
        setThemeFilter('all');
        setSearch('');
      }

      if (staticMode) {
        const base = getDataBase();
        setComments(loadStaticComments(projectId));
        try {
          const res = await fetch(`${base}/${encodeURIComponent(projectId)}/manifest.json?v=${Date.now()}`);
          if (res.ok) setManifest((await res.json()) as BoardManifest);
          else setManifest(null);
        } catch {
          setManifest(null);
        }
        return;
      }

      const app = mcpAppRef.current;
      if (!app) return;
      try {
        const res = await app.callServerTool({
          name: 'app_get_board_state',
          arguments: { projectId, force: true },
        });
        const sc = res?.structuredContent as any;
        setManifest((prev) => {
          applyProjectPayload(sc, prev);
          return sc?.manifest ?? null;
        });
      } catch (err) {
        console.error('Failed to switch project', err);
      }
    },
    [staticMode, applyProjectPayload]
  );

  // Deduplicated shared stylesheet loader + real DOM frame loader
  const loadFrameCss = useCallback(
    async (projectId: string, file: string): Promise<string> => {
      const key = `${projectId}:${file}`;
      const existing = sharedCssPromiseCache.get(key);
      if (existing) return existing;
      const promise = (async () => {
        try {
          if (staticMode) {
            const base = getDataBase();
            const res = await fetch(`${base}/${encodeURIComponent(projectId)}/frames/${encodeURIComponent(file)}`);
            return res.ok ? await res.text() : '';
          }
          const app = mcpAppRef.current;
          if (!app) return '';
          const res = await app.callServerTool({
            name: 'app_get_frame_css',
            arguments: { projectId, file },
          });
          return String((res?.structuredContent as any)?.css || '');
        } catch {
          return '';
        }
      })();
      sharedCssPromiseCache.set(key, promise);
      return promise;
    },
    [staticMode]
  );

  const loadFrame = useCallback(
    async (
      projectId: string,
      screenId: string,
      version: 'current' | 'previous',
      cacheBust: string,
      sectionId?: string
    ): Promise<ScreenFrameDocument | null> => {
      const key = `${projectId}:${sectionId || 'current'}:${screenId}:${version}:${cacheBust}`;
      const hit = frameCacheRef.current.get(key);
      if (hit) return hit;

      try {
        let doc: ScreenFrameDocument | null = null;
        if (staticMode) {
          const base = getDataBase();
          const folder = version === 'previous' ? 'frames-previous' : 'frames';
          const rootUrl = sectionId
            ? `${base}/${encodeURIComponent(projectId)}/sections/${encodeURIComponent(sectionId)}`
            : `${base}/${encodeURIComponent(projectId)}`;
          const res = await fetch(
            `${rootUrl}/${folder}/${encodeURIComponent(screenId)}.json?v=${encodeURIComponent(cacheBust)}`
          );
          if (res.ok) doc = (await res.json()) as ScreenFrameDocument;
        } else {
          // Queue MCP frame fetches with bounded concurrency & retry so opening 40+ screens
          // never saturates the MCP bridge and leaves tail (iOS) screens stuck loading.
          for (let attempt = 0; attempt < 3 && !doc; attempt++) {
            const app = mcpAppRef.current;
            if (!app) {
              await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
              continue;
            }
            try {
              doc = await runWithFrameConcurrency(async () => {
                const res = await app.callServerTool({
                  name: 'app_get_screen_frame',
                  arguments: { projectId, screenId, version, ...(sectionId ? { sectionId } : {}) },
                });
                return ((res?.structuredContent as any)?.frame as ScreenFrameDocument | null) || null;
              });
            } catch {
              doc = null;
            }
            if (!doc && attempt < 2) {
              await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
            }
          }
        }
        if (!doc) return null;

        const [sCss, gCss] = await Promise.all([
          doc.shadowCss !== undefined
            ? Promise.resolve(doc.shadowCss)
            : doc.styleRef
              ? loadFrameCss(projectId, doc.styleRef)
              : Promise.resolve(''),
          doc.globalCss !== undefined
            ? Promise.resolve(doc.globalCss)
            : doc.globalRef
              ? loadFrameCss(projectId, doc.globalRef)
              : Promise.resolve(''),
        ]);
        const hydrated: ScreenFrameDocument = { ...doc, shadowCss: sCss, globalCss: gCss };
        frameCacheRef.current.set(key, hydrated);
        return hydrated;
      } catch {
        return null;
      }
    },
    [staticMode, loadFrameCss]
  );

  const loadImage = useCallback(
    async (
      projectId: string,
      version: 'current' | 'previous',
      part: string,
      cacheBust: string,
      sectionId?: string
    ): Promise<string | null> => {
      const key = `${projectId}:${sectionId || 'current'}:${version}:${part}:${cacheBust}`;
      const hit = imageCacheRef.current.get(key);
      if (hit) return hit;
      const app = mcpAppRef.current;
      if (!app) return null;
      try {
        const res = await app.callServerTool({
          name: 'app_get_screen_image',
          arguments: { projectId, version, part, ...(sectionId ? { sectionId } : {}) },
        });
        const sc = res?.structuredContent as { dataUrl?: string } | undefined;
        if (sc?.dataUrl) {
          imageCacheRef.current.set(key, sc.dataUrl);
          return sc.dataUrl;
        }
      } catch {}
      return null;
    },
    []
  );

  // Bootstrap Static OR MCP App
  useEffect(() => {
    if (staticMode) {
      const base = getDataBase();
      const urlProject = new URLSearchParams(window.location.search).get('project');
      fetch(`${base}/projects.json?v=${Date.now()}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((cat: MultiProjectCatalog | null) => {
          if (cat?.projects?.length) {
            setProjects(cat.projects);
            const initial =
              (urlProject && cat.projects.some((p) => p.id === urlProject) && urlProject) ||
              cat.defaultProjectId ||
              cat.projects[0].id;
            void loadProject(initial, true);
          }
        })
        .catch(() => {});
      return;
    }

    const app = new App({ name: 'Design Board', version: '3.0.0' }, {});
    mcpAppRef.current = app;

    app.ontoolresult = (result: any) => {
      const sc = result?.structuredContent;
      if (sc) {
        if (sc.activeProjectId) setActiveProjectId(sc.activeProjectId);
        setManifest((prev) => {
          applyProjectPayload(sc, prev);
          return sc.manifest ?? prev;
        });
      }
    };

    app.onhostcontextchanged = (ctx: any) => {
      if (ctx?.theme) {
        applyDocumentTheme(ctx.theme);
        setCanvasTheme(ctx.theme === 'light' ? 'light' : 'dark');
      }
      if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    };

    app
      .connect()
      .then(async () => {
        const ctx = app.getHostContext() as any;
        if (ctx?.theme) {
          applyDocumentTheme(ctx.theme);
          setCanvasTheme(ctx.theme === 'light' ? 'light' : 'dark');
        }
        if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
        const caps = app.getHostCapabilities() as any;
        setCanMessage(Boolean(caps?.message));
        await loadProject('kashfiyotchim', true);
      })
      .catch((err) => console.error('MCP App connect failed:', err));
  }, [staticMode, applyProjectPayload, loadProject]);

  // 3s mtime poll in live MCP mode
  useEffect(() => {
    if (staticMode) return;
    const timer = window.setInterval(async () => {
      const app = mcpAppRef.current;
      if (!app) return;
      try {
        const res = await app.callServerTool({
          name: 'app_get_board_state',
          arguments: { projectId: activeProjectId, knownMtimeMs: mtimeRef.current },
        });
        const sc = res?.structuredContent as any;
        if (sc && !sc.unchanged) {
          setManifest((prev) => {
            applyProjectPayload(sc, prev);
            return sc.manifest ?? prev;
          });
        }
      } catch {}
    }, 3000);
    return () => window.clearInterval(timer);
  }, [staticMode, activeProjectId, applyProjectPayload]);

  const allScreens = manifest?.screens || [];
  const currentScreenIdSet = useMemo(() => new Set(allScreens.map((s) => s.id)), [allScreens]);
  const newFeatures = manifest?.newFeatures || [];
  const totalNewFeatureScreens = useMemo(
    () => newFeatures.reduce((acc, nf) => acc + (nf.screens?.length || 0), 0),
    [newFeatures]
  );
  const groupsDef = useMemo(
    () => manifest?.groups || activeProject?.groups || [],
    [manifest, activeProject]
  );
  const featuresDef = useMemo<ProjectFeatureDef[]>(() => {
    const f = manifest?.features || activeProject?.features;
    if (f && f.length > 0) return f;
    return groupsDef.map((g) => ({ id: g.id, label: g.label, group: g.id, color: g.color }));
  }, [manifest, activeProject, groupsDef]);

  // Show distinct Group tabs only when features are finer-grained than groups (e.g. Kashfiyotchim has Member/Admin + 6 feature tabs!)
  const showSeparateGroupTabs = useMemo(() => {
    if (groupsDef.length <= 1) return false;
    const gIds = new Set(groupsDef.map((g) => g.id));
    return featuresDef.some((f) => !gIds.has(f.id));
  }, [groupsDef, featuresDef]);

  const hasThemeVariants = useMemo(
    () => allScreens.some((s) => s.theme === 'dark') && allScreens.some((s) => s.theme === 'light'),
    [allScreens]
  );

  const isViewingNewFeatures = activeTab === 'new-features' || activeTab.startsWith('nf:');

  const visibleNewFeatures = useMemo<BoardFeatureSection[]>(() => {
    const q = search.trim().toLowerCase();
    const matchScreen = (s: BoardScreen) => {
      if (themeFilter !== 'all' && s.theme && s.theme !== themeFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.path.toLowerCase().includes(q) ||
        (s.sourceCode || '').toLowerCase().includes(q) ||
        s.sections.some((sec) => sec.toLowerCase().includes(q))
      );
    };
    return newFeatures
      .filter((nf) => (activeTab.startsWith('nf:') ? nf.id === activeTab.slice(3) : true))
      .map((nf) => ({
        ...nf,
        screens: (nf.screens || []).filter(matchScreen),
      }))
      .filter((nf) => nf.screens.length > 0);
  }, [newFeatures, activeTab, themeFilter, search]);

  const visibleScreens = useMemo(() => {
    if (isViewingNewFeatures) {
      return visibleNewFeatures.flatMap((nf) => nf.screens);
    }
    const q = search.trim().toLowerCase();
    return allScreens.filter((s) => {
      const gid = s.group || s.app || 'main';
      const fid = s.feature || gid;
      if (activeTab.startsWith('group:') && gid !== activeTab.slice(6)) return false;
      if (activeTab.startsWith('feature:') && fid !== activeTab.slice(8)) return false;
      if (themeFilter !== 'all' && s.theme && s.theme !== themeFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.path.toLowerCase().includes(q) ||
        (s.sourceCode || '').toLowerCase().includes(q) ||
        s.sections.some((sec) => sec.toLowerCase().includes(q))
      );
    });
  }, [allScreens, isViewingNewFeatures, visibleNewFeatures, activeTab, themeFilter, search]);

  const layout = useMemo(
    () =>
      isViewingNewFeatures
        ? computeNewFeaturesLayout(visibleNewFeatures)
        : computeFeatureRowsLayout(visibleScreens, featuresDef),
    [isViewingNewFeatures, visibleNewFeatures, visibleScreens, featuresDef]
  );

  const frameMap = useMemo(() => {
    const m = new Map<string, CanvasFrameLayout>();
    for (const row of layout.rows) {
      for (const f of row.frames) m.set(screenKey(f.screen), f);
    }
    return m;
  }, [layout]);

  const fitAll = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || layout.rows.length === 0) return;
    const vw = vp.clientWidth;
    const vh = vp.clientHeight;
    const firstRow = layout.rows[0];
    const targetW = Math.max(firstRow.w + 80, 1200);
    const targetH = Math.min(firstRow.h + 140, 1450);
    const z = Math.max(0.28, Math.min(0.68, Math.min((vw - 64) / targetW, (vh - 96) / targetH)));
    setCamera({
      zoom: Number(z.toFixed(3)),
      x: Math.round(32 - layout.bounds.minX * z),
      y: Math.round(44 - layout.bounds.minY * z),
    });
  }, [layout]);

  const focusFrame = useCallback(
    (keyOrId: string, preferredZoom?: number) => {
      const vp = viewportRef.current;
      const frame = frameMap.get(keyOrId);
      if (!vp || !frame) return;
      const vw = vp.clientWidth;
      const vh = vp.clientHeight;
      const z =
        preferredZoom ??
        Math.max(0.45, Math.min(0.95, Math.min((vw - 120) / frame.w, (vh - 120) / Math.min(frame.h, 960))));
      const cx = frame.x + frame.w / 2;
      const cy = frame.y + Math.min(frame.h / 2, 420);
      setCamera({
        zoom: Number(z.toFixed(3)),
        x: Math.round(vw / 2 - cx * z),
        y: Math.round(vh / 2 - cy * z),
      });
      setSelectedScreenId(keyOrId);
    },
    [frameMap]
  );

  const focusPin = useCallback(
    (rec: BoardCommentRecord) => {
      const targetKey = rec.featureSectionId ? `${rec.featureSectionId}::${rec.screenId}` : rec.screenId;
      const applyFocus = (frame: CanvasFrameLayout) => {
        const vp = viewportRef.current;
        if (!vp) return;
        const vw = vp.clientWidth;
        const vh = vp.clientHeight;
        const z = Math.max(camera.zoom, 0.78);
        const px = frame.x + ((rec.pin?.xPct ?? 50) / 100) * frame.w;
        const py = frame.y + ((rec.pin?.yPct ?? 25) / 100) * frame.h;
        setCamera({
          zoom: Number(z.toFixed(3)),
          x: Math.round(vw / 2 - px * z - 90),
          y: Math.round(vh / 2 - py * z),
        });
        setSelectedScreenId(targetKey);
        setActivePinId(rec.id);
        setDraftPin(null);
      };
      const existing = frameMap.get(targetKey);
      if (existing) {
        applyFocus(existing);
      } else {
        // Switch canvas to the right section (Current vs New Features subsection)
        setActiveTab(rec.featureSectionId ? `nf:${rec.featureSectionId}` : 'all');
        setActivePinId(rec.id);
        setSelectedScreenId(targetKey);
        setDraftPin(null);
      }
    },
    [frameMap, camera.zoom]
  );

  const lastFittedKeyRef = useRef<string>('');
  useEffect(() => {
    const key = `${activeProjectId}:${activeTab}:${themeFilter}:${allScreens.length}`;
    if (layout.rows.length > 0 && lastFittedKeyRef.current !== key) {
      lastFittedKeyRef.current = key;
      fitAll();
    }
  }, [activeProjectId, activeTab, themeFilter, allScreens.length, layout.rows.length, fitAll]);

  // Figma keyboard shortcuts (V, H, C, Space pan, +/-, 0 fit, Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        if (e.key === 'Escape') {
          setDraftPin(null);
          setActivePinId(null);
        }
        return;
      }
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        setSpaceDown(true);
      } else if (e.key === 'v' || e.key === 'V') {
        setTool('select');
      } else if (e.key === 'h' || e.key === 'H') {
        setTool('hand');
      } else if (e.key === 'c' || e.key === 'C') {
        setTool('comment');
      } else if (e.key === 'Escape') {
        setDraftPin(null);
        setActivePinId(null);
        setProjectMenuOpen(false);
        if (tool === 'comment') setTool('select');
      } else if (e.key === '=' || e.key === '+') {
        setCamera((c) => ({ ...c, zoom: Math.min(2.5, Number((c.zoom * 1.2).toFixed(3))) }));
      } else if (e.key === '-') {
        setCamera((c) => ({ ...c, zoom: Math.max(0.15, Number((c.zoom / 1.2).toFixed(3))) }));
      } else if (e.key === '0' || (e.shiftKey && e.key === '!')) {
        fitAll();
      } else if (e.key === '1' && !e.shiftKey) {
        setCamera((c) => ({ ...c, zoom: 1 }));
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false);
    };
    const onBlur = () => setSpaceDown(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [fitAll, tool]);

  const handleWheel = useCallback((e: React.WheelEvent) => {
    const vp = viewportRef.current;
    if (!vp) return;
    e.preventDefault();
    const rect = vp.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    if (e.ctrlKey || e.metaKey) {
      const factor = Math.exp(-e.deltaY * 0.008);
      setCamera((c) => {
        const nextZoom = Math.max(0.15, Math.min(2.5, c.zoom * factor));
        const wx = (mx - c.x) / c.zoom;
        const wy = (my - c.y) / c.zoom;
        return {
          zoom: Number(nextZoom.toFixed(4)),
          x: mx - wx * nextZoom,
          y: my - wy * nextZoom,
        };
      });
    } else {
      setCamera((c) => ({
        ...c,
        x: c.x - e.deltaX,
        y: c.y - e.deltaY,
      }));
    }
  }, []);

  const handleViewportPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if ((e.target as HTMLElement).closest('.fg-popover, .fg-bottom-dock, .fg-artboard-toolbar, .fg-pin')) {
        return;
      }
      const isPanAction = tool === 'hand' || spaceDown || e.button === 1;
      if (isPanAction) {
        e.preventDefault();
        setPanning(true);
        panOriginRef.current = { x: e.clientX, y: e.clientY, camX: camera.x, camY: camera.y };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        return;
      }
      if (!(e.target as HTMLElement).closest('.fg-artboard-surface, .fg-artboard-label')) {
        setSelectedScreenId(null);
        setActivePinId(null);
        setDraftPin(null);
        setProjectMenuOpen(false);
      }
    },
    [tool, spaceDown, camera.x, camera.y]
  );

  const handleViewportPointerMove = useCallback((e: React.PointerEvent) => {
    if (!panOriginRef.current) return;
    const dx = e.clientX - panOriginRef.current.x;
    const dy = e.clientY - panOriginRef.current.y;
    setCamera((c) => ({
      ...c,
      x: panOriginRef.current!.camX + dx,
      y: panOriginRef.current!.camY + dy,
    }));
  }, []);

  const handleViewportPointerUp = useCallback(() => {
    setPanning(false);
    panOriginRef.current = null;
  }, []);

  const handleArtboardClick = useCallback(
    async (frame: CanvasFrameLayout, e: React.MouseEvent<HTMLDivElement>) => {
      if (spaceDown || tool === 'hand') return;
      if ((e.target as HTMLElement).closest('.fg-pin')) return;

      const s = frame.screen;
      setSelectedScreenId(screenKey(s));

      if (tool === 'comment') {
        const rect = e.currentTarget.getBoundingClientRect();
        const xPct = Math.max(2, Math.min(98, ((e.clientX - rect.left) / rect.width) * 100));
        const yPct = Math.max(1, Math.min(99, ((e.clientY - rect.top) / rect.height) * 100));

        // Silently resolve exact underlying React component + file path to make AI fixes 100% accurate
        let target: TargetComponentInfo | undefined;
        if (s.hasLayers) {
          const doc = await fetchLayersSilent(activeProjectId, s.id, s.capturedAt, s.featureSectionId);
          if (doc) {
            const nx = (xPct / 100) * (doc.width || s.width || 390);
            const ny = (yPct / 100) * (doc.height || s.height || 844);
            target = hitTestLayerForPin(doc, nx, ny);
          }
        }

        setActivePinId(null);
        setDraftCommentText('');
        setDraftSection('');
        setDraftPin({
          screen: s,
          pin: { xPct, yPct },
          worldX: frame.x + (xPct / 100) * frame.w,
          worldY: frame.y + (yPct / 100) * frame.h,
          target,
        });
      }
    },
    [spaceDown, tool, activeProjectId, fetchLayersSilent]
  );

  // Save a To Do pin locally + persist on server WITHOUT sending immediately.
  // Users can accumulate multiple to-dos across screens and click "Send all" once.
  const handleCreatePinComment = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!draftPin) return;
      const text = draftCommentText.trim();
      if (!text) return;

      const projectId = activeProjectId;
      const projectName = activeProject?.name || manifest?.projectName || projectId;
      const nextNum = comments.reduce((max, c) => Math.max(max, c.pinNumber || 0), 0) + 1;

      const nfId = draftPin.screen.featureSectionId;
      const nfTitle = nfId
        ? newFeatures.find((nf) => nf.id === nfId)?.title || nfId
        : undefined;

      const messageText = formatBoardCommentMessage({
        projectId,
        projectName,
        screenName: draftPin.screen.name,
        screenId: draftPin.screen.id,
        section: draftSection || undefined,
        pin: draftPin.pin,
        target: draftPin.target,
        comment: text,
        capturedAt: draftPin.screen.capturedAt,
        sourceCode: draftPin.target?.sourceFile || draftPin.screen.sourceCode,
        captureKey: draftPin.screen.captureKey,
        ...(nfId && nfTitle
          ? { targetFeatureSection: { id: nfId, title: nfTitle, isExisting: true } }
          : {}),
      });

      const record: BoardCommentRecord = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        projectId,
        pinNumber: nextNum,
        screenId: draftPin.screen.id,
        screenName: draftPin.screen.name,
        ...(nfId ? { featureSectionId: nfId, featureSectionTitle: nfTitle } : {}),
        section: draftSection || undefined,
        pin: draftPin.pin,
        target: draftPin.target,
        comment: text,
        capturedAt: draftPin.screen.capturedAt,
        messageText,
        status: 'draft',
        resolved: false,
        replies: [],
        createdAt: new Date().toISOString(),
      };

      const nextUnsentTotal = comments.filter(isUnsentTodo).length + 1;

      setComments((prev) => {
        const next = [...prev, record];
        if (staticMode) saveStaticComments(projectId, next);
        return next;
      });
      setDraftPin(null);
      setDraftCommentText('');
      setDraftSection('');
      setActivePinId(null);
      setRightOpen(true);
      setRightTab('comments');
      setCommentFilter('open');

      if (!staticMode && mcpAppRef.current) {
        try {
          await mcpAppRef.current.callServerTool({
            name: 'app_save_comment',
            arguments: { projectId, record },
          });
        } catch {}
      }

      showToast(
        `Saved #${nextNum} · ${nextUnsentTotal} ready to ${!staticMode && canMessage ? 'send' : 'copy'}`
      );
    },
    [
      draftPin,
      draftCommentText,
      draftSection,
      activeProjectId,
      activeProject,
      manifest,
      newFeatures,
      comments,
      staticMode,
      canMessage,
      showToast,
    ]
  );

  const handleSaveEdit = useCallback(
    async (rec: BoardCommentRecord, e?: React.FormEvent) => {
      if (e) e.preventDefault();
      const text = editTodoText.trim();
      if (!text) return;

      const projectName = activeProject?.name || manifest?.projectName || activeProjectId;
      const screen = manifest?.screens.find((s) => s.id === rec.screenId);
      const nextMessageText = formatBoardCommentMessage({
        projectId: rec.projectId,
        projectName,
        screenName: rec.screenName,
        screenId: rec.screenId,
        section: rec.section,
        pin: rec.pin,
        target: rec.target,
        comment: text,
        capturedAt: rec.capturedAt,
        sourceCode: rec.target?.sourceFile || screen?.sourceCode,
        captureKey: screen?.captureKey,
      });

      setComments((prev) => {
        const next = prev.map((c) =>
          c.id === rec.id ? { ...c, comment: text, messageText: nextMessageText } : c
        );
        if (staticMode) saveStaticComments(activeProjectId, next);
        return next;
      });
      setEditingTodoId(null);
      setEditTodoText('');

      if (!staticMode && mcpAppRef.current) {
        try {
          await mcpAppRef.current.callServerTool({
            name: 'app_update_comment',
            arguments: {
              projectId: activeProjectId,
              id: rec.id,
              comment: text,
              messageText: nextMessageText,
            },
          });
        } catch {}
      }
      showToast(`Updated to-do #${rec.pinNumber}`);
    },
    [editTodoText, activeProject, manifest, activeProjectId, staticMode, showToast]
  );

  const handleMarkUnsent = useCallback(
    async (rec: BoardCommentRecord) => {
      setComments((prev) => {
        const next = prev.map((c) =>
          c.id === rec.id ? { ...c, status: 'draft' as const, resolved: false } : c
        );
        if (staticMode) saveStaticComments(activeProjectId, next);
        return next;
      });
      if (!staticMode && mcpAppRef.current) {
        try {
          await mcpAppRef.current.callServerTool({
            name: 'app_update_comment',
            arguments: { projectId: activeProjectId, id: rec.id, status: 'draft', resolved: false },
          });
        } catch {}
      }
      showToast(`To-do #${rec.pinNumber} marked unsent · ready to send again`);
    },
    [staticMode, activeProjectId, showToast]
  );

  const handleMarkAllSentUnsent = useCallback(async () => {
    const sentOpen = comments.filter((c) => !c.resolved && !isUnsentTodo(c));
    if (sentOpen.length === 0) return;
    const ids = sentOpen.map((c) => c.id);
    const idSet = new Set(ids);
    setComments((prev) => {
      const next = prev.map((c) => (idSet.has(c.id) ? { ...c, status: 'draft' as const } : c));
      if (staticMode) saveStaticComments(activeProjectId, next);
      return next;
    });
    if (!staticMode && mcpAppRef.current) {
      try {
        await mcpAppRef.current.callServerTool({
          name: 'app_update_comment',
          arguments: { projectId: activeProjectId, ids, status: 'draft' },
        });
      } catch {}
    }
    showToast(`Marked ${sentOpen.length} ${sentOpen.length === 1 ? 'to-do' : 'to-dos'} unsent`);
  }, [comments, staticMode, activeProjectId, showToast]);

  const handleToggleResolve = useCallback(
    async (rec: BoardCommentRecord) => {
      const nextResolved = !rec.resolved;
      setComments((prev) => {
        const next = prev.map((c) => (c.id === rec.id ? { ...c, resolved: nextResolved } : c));
        if (staticMode) saveStaticComments(activeProjectId, next);
        return next;
      });
      if (nextResolved && activePinId === rec.id) {
        setActivePinId(null);
      }
      if (!staticMode && mcpAppRef.current) {
        try {
          await mcpAppRef.current.callServerTool({
            name: 'app_update_comment',
            arguments: { projectId: activeProjectId, id: rec.id, resolved: nextResolved },
          });
        } catch {}
      }
      showToast(nextResolved ? `To-do #${rec.pinNumber} marked done` : `To-do #${rec.pinNumber} reopened`);
    },
    [staticMode, activeProjectId, activePinId, showToast]
  );

  const handleDeleteComment = useCallback(
    async (rec: BoardCommentRecord) => {
      setComments((prev) => {
        const next = prev.filter((c) => c.id !== rec.id);
        if (staticMode) saveStaticComments(activeProjectId, next);
        return next;
      });
      if (activePinId === rec.id) setActivePinId(null);
      if (!staticMode && mcpAppRef.current) {
        try {
          await mcpAppRef.current.callServerTool({
            name: 'app_update_comment',
            arguments: { projectId: activeProjectId, id: rec.id, delete: true },
          });
        } catch {}
      }
      showToast(`To-do #${rec.pinNumber} deleted`);
    },
    [staticMode, activeProjectId, activePinId, showToast]
  );

  const handleAddReply = useCallback(
    async (rec: BoardCommentRecord, e: React.FormEvent) => {
      e.preventDefault();
      const text = replyDraft.trim();
      if (!text) return;
      const reply = { id: `${Date.now()}`, author: 'You', text, createdAt: new Date().toISOString() };
      setReplyDraft('');
      setComments((prev) => {
        const next = prev.map((c) =>
          c.id === rec.id ? { ...c, replies: [...(c.replies || []), reply] } : c
        );
        if (staticMode) saveStaticComments(activeProjectId, next);
        return next;
      });
      if (!staticMode && mcpAppRef.current) {
        try {
          await mcpAppRef.current.callServerTool({
            name: 'app_update_comment',
            arguments: { projectId: activeProjectId, id: rec.id, replyText: text },
          });
        } catch {}
      }
    },
    [replyDraft, staticMode, activeProjectId]
  );

  const handleSyncProject = useCallback(
    async (screenId?: string, sectionId?: string) => {
      if (staticMode || !mcpAppRef.current) return;
      setSyncing(true);
      try {
        const res = await mcpAppRef.current.callServerTool({
          name: 'capture_screens',
          arguments: {
            projectId: activeProjectId,
            ...(screenId ? { screenId } : { all: true }),
            ...(sectionId ? { sectionId } : {}),
          },
        });
        const sc = res?.structuredContent as any;
        if (sc?.ok) {
          setManifest((prev) => {
            applyProjectPayload(sc, prev);
            return sc.manifest ?? prev;
          });
          showToast(screenId ? `${screenId} refreshed` : `${activeProject?.name || activeProjectId} synced`);
        } else {
          showToast(sc?.error || 'Sync failed');
        }
      } catch (err: any) {
        showToast(err?.message || 'Sync failed');
      } finally {
        setSyncing(false);
      }
    },
    [staticMode, activeProjectId, activeProject, applyProjectPayload, showToast]
  );

  const handleManageFeatureSection = useCallback(
    async (sectionId: string, action: 'promote' | 'delete', title?: string) => {
      if (staticMode || !mcpAppRef.current) {
        if (action === 'delete') {
          setManifest((prev) =>
            prev
              ? { ...prev, newFeatures: (prev.newFeatures || []).filter((nf) => nf.id !== sectionId) }
              : prev
          );
          if (activeTab === `nf:${sectionId}`) setActiveTab('all');
          showToast(`Removed "${title || sectionId}"`);
        }
        return;
      }
      try {
        const res = await mcpAppRef.current.callServerTool({
          name: 'app_manage_feature_section',
          arguments: { projectId: activeProjectId, sectionId, action, ...(title ? { title } : {}) },
        });
        const sc = res?.structuredContent as any;
        if (sc?.ok) {
          setManifest((prev) => {
            applyProjectPayload(sc, prev);
            return sc.manifest ?? prev;
          });
          if (activeTab === `nf:${sectionId}`) setActiveTab('all');
          showToast(
            action === 'promote'
              ? `Promoted "${title || sectionId}" into Current`
              : `Removed "${title || sectionId}"`
          );
        }
      } catch {
        showToast(`Failed to ${action} section`);
      }
    },
    [staticMode, activeProjectId, activeTab, applyProjectPayload, showToast]
  );

  // Sync native <dialog> top-layer modal open/close + Safari closedby="any" light-dismiss fallback
  useEffect(() => {
    const dialog = implementDialogRef.current;
    if (!dialog) return;
    if (implementTarget) {
      if (!dialog.open) {
        try {
          dialog.showModal();
        } catch {}
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [implementTarget]);

  useEffect(() => {
    const dialog = implementDialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;
    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e) && dialog.open) dialog.close();
      pressedOutside = false;
    };
    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, []);

  const handleConfirmImplement = useCallback(async () => {
    if (!implementTarget || implementing) return;
    const section = implementTarget;
    const projectName = activeProject?.name || manifest?.projectName || activeProjectId;
    const secScreenIds = new Set((section.screens || []).map((s) => s.id));
    const relatedTodos = comments.filter(
      (c) => !c.resolved && (c.featureSectionId === section.id || secScreenIds.has(c.screenId))
    );

    const cmdText = formatImplementFeatureSectionMessage({
      projectId: activeProjectId,
      projectName,
      section,
      relatedTodos,
      extraPrompt: implementExtraPrompt,
    });

    setImplementing(true);
    try {
      if (!staticMode && canMessage && mcpAppRef.current) {
        await mcpAppRef.current.sendMessage({
          role: 'user',
          content: [{ type: 'text', text: cmdText }],
        });
        setImplementTarget(null);
        setImplementExtraPrompt('');
        showToast(`Sent implement command for "${section.title}" · remove manually after review`);
      } else {
        try {
          await navigator.clipboard.writeText(cmdText);
        } catch {}
        setImplementTarget(null);
        setImplementExtraPrompt('');
        showToast(`Implement command copied for "${section.title}"`);
      }
    } catch {
      showToast(`Failed to send implement command for "${section.title}"`);
    } finally {
      setImplementing(false);
    }
  }, [
    implementTarget,
    implementExtraPrompt,
    implementing,
    activeProject,
    manifest,
    activeProjectId,
    comments,
    staticMode,
    canMessage,
    showToast,
  ]);

  const openComments = useMemo(() => comments.filter((c) => !c.resolved), [comments]);
  const unsentComments = useMemo(() => comments.filter(isUnsentTodo), [comments]);
  const unsentScreenCount = useMemo(
    () => new Set(unsentComments.map((c) => c.screenId)).size,
    [unsentComments]
  );

  // Routing rule:
  // - If any unsent to-do belongs to an existing New Features subsection, update THAT subsection in place.
  // - Otherwise (all pinned on Current), create a new subsection under New Features.
  const targetFeatureSection = useMemo(() => {
    if (unsentComments.length === 0) return null;
    const existingPin = unsentComments.find((c) => Boolean(c.featureSectionId));
    if (existingPin?.featureSectionId) {
      const existingSection = newFeatures.find((nf) => nf.id === existingPin.featureSectionId);
      return {
        id: existingPin.featureSectionId,
        title: existingSection?.title || existingPin.featureSectionTitle || existingPin.featureSectionId,
        isExisting: true,
      };
    }
    const autoTitle = suggestNewFeatureTitle(unsentComments);
    const chosenTitle = newFeatureNameDraft.trim() || autoTitle;
    return {
      id: slugifySectionTitle(chosenTitle),
      title: chosenTitle,
      isExisting: false,
      suggestedTitle: autoTitle,
    };
  }, [unsentComments, newFeatures, newFeatureNameDraft]);

  const filteredComments = useMemo(() => {
    const base =
      commentFilter === 'open'
        ? comments.filter((c) => !c.resolved)
        : commentFilter === 'resolved'
          ? comments.filter((c) => c.resolved)
          : comments;
    const rank = (c: BoardCommentRecord) => (c.resolved ? 2 : isUnsentTodo(c) ? 0 : 1);
    return [...base].sort((a, b) => rank(a) - rank(b) || a.pinNumber - b.pinNumber);
  }, [comments, commentFilter]);

  const activePinRecord = useMemo(
    () => comments.find((c) => c.id === activePinId) || null,
    [comments, activePinId]
  );

  const popoverPosition = useMemo(() => {
    const vp = viewportRef.current;
    if (!vp) return null;
    let wx: number | null = null;
    let wy: number | null = null;
    if (draftPin) {
      wx = draftPin.worldX;
      wy = draftPin.worldY;
    } else if (activePinRecord) {
      const k = activePinRecord.featureSectionId
        ? `${activePinRecord.featureSectionId}::${activePinRecord.screenId}`
        : activePinRecord.screenId;
      const f = frameMap.get(k);
      if (f) {
        wx = f.x + ((activePinRecord.pin?.xPct ?? 50) / 100) * f.w;
        wy = f.y + ((activePinRecord.pin?.yPct ?? 20) / 100) * f.h;
      }
    }
    if (wx === null || wy === null) return null;

    const sx = wx * camera.zoom + camera.x;
    const sy = wy * camera.zoom + camera.y;
    const vw = vp.clientWidth;
    const vh = vp.clientHeight;
    const popW = 324;
    const popH = 290;

    let left = sx + 22;
    if (left + popW > vw - 14) left = Math.max(14, sx - popW - 22);
    let top = sy - 32;
    if (top + popH > vh - 76) top = Math.max(14, vh - popH - 78);
    if (top < 14) top = 14;

    return { left, top };
  }, [draftPin, activePinRecord, frameMap, camera]);

  const buildBatchPrompt = useCallback(
    (list: BoardCommentRecord[]) => {
      const projectName = activeProject?.name || manifest?.projectName || activeProjectId;
      const screenById = new Map((manifest?.screens || []).map((s) => [s.id, s]));
      const existingPin = list.find((c) => Boolean(c.featureSectionId));
      const routing = existingPin?.featureSectionId
        ? {
            id: existingPin.featureSectionId,
            title:
              newFeatures.find((nf) => nf.id === existingPin.featureSectionId)?.title ||
              existingPin.featureSectionTitle ||
              existingPin.featureSectionId,
            isExisting: true,
          }
        : (() => {
            const title = newFeatureNameDraft.trim() || suggestNewFeatureTitle(list);
            return { id: slugifySectionTitle(title), title, isExisting: false };
          })();

      return formatBatchBoardCommentsMessage({
        projectId: activeProjectId,
        projectName,
        targetFeatureSection: routing,
        items: list.map((c) => {
          const scr = screenById.get(c.screenId);
          return {
            screenId: c.screenId,
            screenName: c.screenName,
            section: c.section,
            pin: c.pin,
            target: c.target,
            comment: c.comment,
            capturedAt: c.capturedAt,
            sourceCode: c.target?.sourceFile || scr?.sourceCode,
            captureKey: scr?.captureKey,
            messageText: c.messageText,
          };
        }),
      });
    },
    [activeProject, manifest, activeProjectId, newFeatures, newFeatureNameDraft]
  );

  const handleSendAllTodos = useCallback(async () => {
    if (unsentComments.length === 0 || sendingBatch) return;
    const batchText = buildBatchPrompt(unsentComments);
    const ids = unsentComments.map((c) => c.id);
    const idSet = new Set(ids);
    const count = unsentComments.length;
    const noun = count === 1 ? 'to-do' : 'to-dos';

    if (!staticMode && canMessage && mcpAppRef.current) {
      setSendingBatch(true);
      try {
        await mcpAppRef.current.sendMessage({
          role: 'user',
          content: [{ type: 'text', text: batchText }],
        });
        const sentAt = new Date().toISOString();
        setComments((prev) =>
          prev.map((c) => (idSet.has(c.id) ? { ...c, status: 'sent', sentAt } : c))
        );
        try {
          await mcpAppRef.current.callServerTool({
            name: 'app_update_comment',
            arguments: { projectId: activeProjectId, ids, status: 'sent' },
          });
        } catch {}
        setNewFeatureNameDraft('');
        showToast(`Sent ${count} ${noun} to chat`);
      } catch {
        showToast('Failed to send batch to chat');
      } finally {
        setSendingBatch(false);
      }
      return;
    }

    try {
      await navigator.clipboard.writeText(batchText);
      const sentAt = new Date().toISOString();
      setComments((prev) => {
        const next = prev.map((c) => (idSet.has(c.id) ? { ...c, status: 'sent' as const, sentAt } : c));
        if (staticMode) saveStaticComments(activeProjectId, next);
        return next;
      });
      setNewFeatureNameDraft('');
      showToast(`Copied ${count} ${noun} to clipboard`);
    } catch {
      showToast('Failed to copy prompt');
    }
  }, [unsentComments, sendingBatch, buildBatchPrompt, staticMode, canMessage, activeProjectId, showToast]);

  const handleCopyAllOpen = useCallback(async () => {
    const list = unsentComments.length > 0 ? unsentComments : openComments;
    if (list.length === 0) return;
    const text = buildBatchPrompt(list);
    try {
      await navigator.clipboard.writeText(text);
      showToast(`Copied ${list.length} ${list.length === 1 ? 'to-do' : 'to-dos'} to clipboard`);
    } catch {
      showToast('Failed to copy');
    }
  }, [unsentComments, openComments, buildBatchPrompt, showToast]);

  // Cmd/Ctrl + Enter shortcut to send all saved to-dos at once
  useEffect(() => {
    const onShortcut = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'TEXTAREA' || tag === 'INPUT') return;
        if (unsentComments.length > 0) {
          e.preventDefault();
          void handleSendAllTodos();
        }
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, [unsentComments.length, handleSendAllTodos]);

  const invZoom = Number((1 / Math.max(camera.zoom, 0.25)).toFixed(3));
  const labelScale = Number(Math.min(2.6, Math.max(1, 0.78 / Math.max(camera.zoom, 0.22))).toFixed(3));
  const activeCursorClass =
    tool === 'hand' || spaceDown
      ? `tool-hand${panning ? ' panning' : ''}`
      : tool === 'comment'
        ? 'tool-comment'
        : '';

  const canSendToChat = !staticMode && canMessage;
  const sendVerb = canSendToChat ? 'Send all' : 'Copy all';

  return (
    <div className="fg-app">
      {/* Row 1: Top Chrome Bar */}
      <header className="fg-topbar">
        <div className="fg-topbar-left">
          <div className="fg-brand-mark" aria-hidden="true">
            <IconBrand size={15} />
          </div>

          <div className="fg-project-picker">
            <button
              type="button"
              className="fg-project-btn"
              aria-expanded={projectMenuOpen}
              onClick={() => setProjectMenuOpen((v) => !v)}
            >
              <span
                className="fg-project-dot"
                style={{ background: activeProject?.accentColor || '#3b82f6' }}
              />
              <span className="fg-project-btn-name">{activeProject?.name || 'Kashfiyotchim'}</span>
              <span className="fg-count-badge">{allScreens.length}</span>
              <IconChevronDown size={12} className={`fg-caret${projectMenuOpen ? ' open' : ''}`} />
            </button>

            {projectMenuOpen && (
              <div className="fg-project-menu" role="menu">
                <div className="fg-project-menu-label">Active Projects</div>
                {projects
                  .filter((p) => p.status === 'active')
                  .map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      role="menuitem"
                      className={`fg-project-opt${p.id === activeProjectId ? ' active' : ''}`}
                      onClick={() => void loadProject(p.id, true)}
                    >
                      <span className="fg-project-opt-main">
                        <span className="fg-project-dot" style={{ background: p.accentColor }} />
                        <span>
                          <span className="fg-project-opt-name">{p.name}</span>
                          <span className="fg-project-opt-sub">{p.platform}</span>
                        </span>
                      </span>
                      <span className="fg-pill fg-pill-blue">{p.screenCount}</span>
                    </button>
                  ))}

                <div className="fg-project-menu-label">Queued Projects</div>
                {projects
                  .filter((p) => p.status !== 'active')
                  .map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      role="menuitem"
                      className={`fg-project-opt${p.id === activeProjectId ? ' active' : ''}`}
                      onClick={() => void loadProject(p.id, true)}
                    >
                      <span className="fg-project-opt-main">
                        <span className="fg-project-dot" style={{ background: p.accentColor }} />
                        <span>
                          <span className="fg-project-opt-name">{p.name}</span>
                          <span className="fg-project-opt-sub">{p.tagline}</span>
                        </span>
                      </span>
                      <span className="fg-pill">Soon</span>
                    </button>
                  ))}
              </div>
            )}
          </div>

          <span className="fg-topbar-sep" aria-hidden="true" />

          <div className="fg-topbar-meta">
            <span>{activeProject?.platform || 'Design Board'}</span>
            <span className="fg-meta-dot" aria-hidden="true">·</span>
            <span className="fg-live-indicator">
              <span className="fg-live-dot" aria-hidden="true" />
              {allScreens.some((s) => s.hasFrame)
                ? 'Live DOM'
                : staticMode
                  ? 'Public View'
                  : 'Synced'}
            </span>
            {manifest?.updatedAtLocal && (
              <>
                <span className="fg-meta-dot" aria-hidden="true">·</span>
                <span className="fg-meta-time">{manifest.updatedAtLocal}</span>
              </>
            )}
          </div>
        </div>

        <div className="fg-topbar-right">
          <div className="fg-zoom-group" aria-label="Zoom controls">
            <button
              type="button"
              title="Zoom out (-)"
              aria-label="Zoom out"
              onClick={() => setCamera((c) => ({ ...c, zoom: Math.max(0.15, Number((c.zoom / 1.2).toFixed(3))) }))}
            >
              <IconMinus size={12} />
            </button>
            <button type="button" className="fg-zoom-pct" title="Fit canvas (0)" onClick={fitAll}>
              {Math.round(camera.zoom * 100)}%
            </button>
            <button
              type="button"
              title="Zoom in (+)"
              aria-label="Zoom in"
              onClick={() => setCamera((c) => ({ ...c, zoom: Math.min(2.5, Number((c.zoom * 1.2).toFixed(3))) }))}
            >
              <IconPlus size={12} />
            </button>
          </div>

          <button
            type="button"
            className="fg-btn fg-btn-icon"
            title={canvasTheme === 'dark' ? 'Switch to light canvas' : 'Switch to dark canvas'}
            aria-label={canvasTheme === 'dark' ? 'Switch to light canvas' : 'Switch to dark canvas'}
            onClick={() => setCanvasTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          >
            {canvasTheme === 'dark' ? <IconSun size={14} /> : <IconMoon size={14} />}
          </button>

          {!staticMode && activeProject?.status === 'active' && (
            <button
              type="button"
              className="fg-btn"
              disabled={syncing}
              title="Refresh all screens"
              onClick={() => void handleSyncProject()}
            >
              <IconRefresh size={12} className={syncing ? 'fg-spin' : undefined} />
              <span>{syncing ? 'Syncing' : 'Sync'}</span>
            </button>
          )}

          <button
            type="button"
            className={`fg-btn fg-btn-icon fg-panel-toggle${rightOpen ? ' active' : ''}`}
            title="Toggle Sections & To Do panel"
            aria-label="Toggle Sections & To Do panel"
            onClick={() => setRightOpen((v) => !v)}
          >
            <IconPanelRight size={14} />
            {!rightOpen && unsentComments.length > 0 && (
              <span className="fg-toggle-dot" aria-hidden="true" />
            )}
          </button>
        </div>
      </header>

      {/* Main 2-Pane Workspace: Full Infinite Figma Canvas + Unified Right Panel (Sections & To Do) */}
      <div className="fg-workspace">
        <main
          ref={viewportRef}
          className={`fg-canvas-viewport ${activeCursorClass}`}
          style={{
            backgroundSize: `${Math.max(12, 24 * camera.zoom)}px ${Math.max(12, 24 * camera.zoom)}px`,
            backgroundPosition: `${camera.x}px ${camera.y}px`,
          }}
          onWheel={handleWheel}
          onPointerDown={handleViewportPointerDown}
          onPointerMove={handleViewportPointerMove}
          onPointerUp={handleViewportPointerUp}
          onPointerCancel={handleViewportPointerUp}
        >
          {tool === 'comment' && (
            <div className="fg-canvas-hint">
              Click anywhere on a screen to add a to-do pin · Esc to cancel
            </div>
          )}

          {layout.rows.length === 0 ? (
            <div className="fg-planned-empty">
              {isViewingNewFeatures ? (
                <div className="fg-planned-card">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="fg-project-dot" style={{ background: '#8b5cf6', width: 9, height: 9 }} />
                    <strong style={{ fontSize: 14 }}>New Features</strong>
                    <span className="fg-pill">0 screens</span>
                  </div>
                  <p style={{ margin: 0, color: 'var(--fg-text-dim)' }}>
                    Changes suggested from <strong>Current</strong> will open here as a new subsection.
                    Follow-up edits inside any subsection update it in place.
                  </p>
                  <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                    <button
                      type="button"
                      className="fg-btn fg-btn-primary"
                      onClick={() => setActiveTab('all')}
                    >
                      Back to Current
                    </button>
                  </div>
                </div>
              ) : (
                <div className="fg-planned-card">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span
                      className="fg-project-dot"
                      style={{ background: activeProject?.accentColor || '#0d99ff', width: 10, height: 10 }}
                    />
                    <strong style={{ fontSize: 15 }}>{activeProject?.name || activeProjectId}</strong>
                    <span className="fg-pill">{activeProject?.status === 'planned' ? 'Planned' : 'Empty'}</span>
                  </div>
                  <p style={{ margin: 0, color: 'var(--fg-text-dim)' }}>
                    {activeProject?.tagline || 'No screens configured for this project yet.'}
                  </p>
                  <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                    <button
                      type="button"
                      className="fg-btn fg-btn-primary"
                      onClick={() => void loadProject('kashfiyotchim', true)}
                    >
                      Kashfiyotchim (19)
                    </button>
                    <button
                      type="button"
                      className="fg-btn"
                      onClick={() => void loadProject('goal-tracker', true)}
                    >
                      Goal Tracker (26)
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div
              className="fg-canvas-world"
              style={{
                transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`,
                ['--inv-zoom' as any]: invZoom,
                ['--label-scale' as any]: labelScale,
              }}
            >
              {/* Separate Horizontal Figma Section Row per Feature or New Features Subsection */}
              {layout.rows.map((row) => (
                <div
                  key={`${row.featureSectionId || 'cur'}:${row.feature.id}`}
                  className={`fg-section-box${row.featureSectionId ? ' fg-section-box-nf' : ''}`}
                  style={{ left: row.x, top: row.y, width: row.w, height: row.h }}
                >
                  <div className="fg-section-pill">
                    <span
                      className="fg-section-dot"
                      style={{ background: row.feature.color || '#3b82f6' }}
                    />
                    {row.feature.group && row.feature.group !== row.feature.id && (
                      <span className="fg-section-group">{row.feature.group}</span>
                    )}
                    <span className="fg-section-title">{row.feature.label}</span>
                    <span className="fg-section-count">{row.frames.length}</span>
                    {row.featureSectionId && (() => {
                      const sec = newFeatures.find((nf) => nf.id === row.featureSectionId);
                      if (!sec) return null;
                      return (
                        <span className="fg-section-nf-controls">
                          <button
                            type="button"
                            className={`fg-section-highlight-toggle${showNfHighlights ? ' active' : ''}`}
                            aria-pressed={showNfHighlights}
                            title={showNfHighlights ? 'Hide visual change highlights' : 'Show visual change highlights'}
                            onClick={() => setShowNfHighlights((v) => !v)}
                          >
                            <IconSparkles size={11} />
                            <span>Highlights</span>
                          </button>
                          <button
                            type="button"
                            className="fg-section-implement"
                            title={`Implement "${sec.title}" in chat`}
                            aria-label={`Implement ${sec.title}`}
                            onClick={() => setImplementTarget(sec)}
                          >
                            <IconCode size={13} />
                          </button>
                        </span>
                      );
                    })()}
                  </div>
                </div>
              ))}

              {layout.rows.flatMap((row) =>
                row.frames.map((frame) => {
                  const s = frame.screen;
                  const sKey = screenKey(s);
                  const isSel = selectedScreenId === sKey;
                  const isUpd = updatedIds.has(s.featureSectionId ? `${s.featureSectionId}:${s.id}` : s.id);

                  const framePins = comments.filter(
                    (c) =>
                      c.screenId === s.id &&
                      (c.featureSectionId || '') === (s.featureSectionId || '') &&
                      (commentFilter === 'all' ||
                        (commentFilter === 'open' ? !c.resolved : Boolean(c.resolved)))
                  );

                  // Purely visual board-only change highlights for New Features screens (never affects app code)
                  const isNfScreen = Boolean(s.featureSectionId);
                  const isBrandNewScreen = isNfScreen && !currentScreenIdSet.has(s.id);
                  const nfHighlights = (() => {
                    if (!isNfScreen || !showNfHighlights) return [] as BoardCommentRecord[];
                    const direct = comments.filter(
                      (c) => !c.resolved && c.screenId === s.id && c.featureSectionId === s.featureSectionId
                    );
                    if (direct.length > 0) return direct;
                    return comments.filter(
                      (c) => !c.resolved && !c.featureSectionId && c.screenId === s.id
                    );
                  })();

                  return (
                    <div
                      key={sKey}
                      className={`fg-artboard-wrap${isSel ? ' selected' : ''}${isUpd ? ' updated' : ''}${
                        isBrandNewScreen && showNfHighlights ? ' nf-brand-new' : ''
                      }`}
                      style={{ left: frame.x, top: frame.y, width: frame.w }}
                    >
                      <div className="fg-artboard-header">
                        <button
                          type="button"
                          className="fg-artboard-label"
                          onClick={() => setSelectedScreenId(sKey)}
                          onDoubleClick={() => focusFrame(sKey, 0.9)}
                        >
                          <span className="fg-artboard-name">{s.name}</span>
                          {isNfScreen && (
                            <span className={`fg-pill ${isBrandNewScreen ? 'fg-pill-violet' : 'fg-pill-amber'}`}>
                              {isBrandNewScreen ? 'New' : 'Modified'}
                            </span>
                          )}
                          <span className="fg-artboard-dims">
                            {s.width}×{s.height}
                          </span>
                          {isUpd && <span className="fg-pill fg-pill-green">Updated</span>}
                        </button>

                        <div className="fg-artboard-toolbar">
                          <button
                            type="button"
                            className="fg-artboard-action"
                            title="Add to-do pin on this screen"
                            onClick={() => {
                              setTool('comment');
                              focusFrame(sKey, Math.max(camera.zoom, 0.72));
                            }}
                          >
                            <IconPinPlus size={12} />
                            <span>To Do</span>
                          </button>
                          {!staticMode && (
                            <button
                              type="button"
                              className="fg-artboard-action fg-artboard-icon-only"
                              title="Re-capture this screen"
                              aria-label={`Re-capture ${s.name}`}
                              onClick={() => void handleSyncProject(s.id, s.featureSectionId)}
                            >
                              <IconRefresh size={12} />
                            </button>
                          )}
                        </div>
                      </div>

                      <div
                        className="fg-artboard-surface"
                        onClick={(e) => void handleArtboardClick(frame, e)}
                        onDoubleClick={() => tool === 'select' && focusFrame(sKey, 0.9)}
                      >
                        <ArtboardContent
                          projectId={activeProjectId}
                          screen={s}
                          version="current"
                          staticMode={staticMode}
                          loadImage={loadImage}
                          loadFrame={loadFrame}
                        />

                        {/* Purely Visual Board-Only Change Highlights for New Features */}
                        {nfHighlights.length > 0 && (
                          <div className="fg-nf-highlights-layer" aria-hidden="true">
                            {nfHighlights.map((rec) => {
                              const natW = s.width || 390;
                              const natH = s.height || 844;
                              const rect = rec.target?.rect;
                              const snippet =
                                rec.comment.length > 44
                                  ? `${rec.comment.slice(0, 43).trim()}…`
                                  : rec.comment;

                              if (rect && rect.w > 8 && rect.h > 8) {
                                const leftPct = Math.max(1, Math.min(94, (rect.x / natW) * 100));
                                const topPct = Math.max(0.5, Math.min(95, (rect.y / natH) * 100));
                                const widthPct = Math.max(8, Math.min(98 - leftPct, (rect.w / natW) * 100));
                                const heightPct = Math.max(3, Math.min(98 - topPct, (rect.h / natH) * 100));
                                return (
                                  <div
                                    key={`hl-${rec.id}`}
                                    className="fg-nf-hl-box"
                                    style={{
                                      left: `${leftPct}%`,
                                      top: `${topPct}%`,
                                      width: `${widthPct}%`,
                                      height: `${heightPct}%`,
                                    }}
                                  >
                                    <span className="fg-nf-hl-tag">
                                      <span className="fg-nf-hl-num">{rec.pinNumber}</span>
                                      <span>{snippet}</span>
                                    </span>
                                  </div>
                                );
                              }

                              const px = rec.pin?.xPct ?? 50;
                              const py = rec.pin?.yPct ?? 20;
                              return (
                                <div
                                  key={`hl-${rec.id}`}
                                  className="fg-nf-hl-spot"
                                  style={{ left: `${px}%`, top: `${py}%` }}
                                >
                                  <span className="fg-nf-hl-tag">
                                    <span className="fg-nf-hl-num">{rec.pinNumber}</span>
                                    <span>{snippet}</span>
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* Rendered Figma To Do Pins */}
                        {framePins.map((rec) => {
                          const px = rec.pin?.xPct ?? 88;
                          const py = rec.pin?.yPct ?? 6;
                          const isActive = activePinId === rec.id;
                          const pinClass = rec.resolved
                            ? 'resolved'
                            : isUnsentTodo(rec)
                              ? 'unsent'
                              : rec.status === 'updated'
                                ? 'updated'
                                : 'sent';
                          return (
                            <div
                              key={rec.id}
                              className="fg-pin-anchor"
                              style={{ left: `${px}%`, top: `${py}%` }}
                            >
                              <button
                                type="button"
                                className={`fg-pin ${pinClass}${isActive ? ' active' : ''}`}
                                aria-label={`To-do #${rec.pinNumber}: ${rec.comment}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDraftPin(null);
                                  setActivePinId(isActive ? null : rec.id);
                                }}
                              >
                                <span>{rec.resolved ? <IconCheck size={11} /> : rec.pinNumber}</span>
                              </button>
                            </div>
                          );
                        })}

                        {draftPin && screenKey(draftPin.screen) === sKey && (
                          <div
                            className="fg-pin-anchor"
                            style={{ left: `${draftPin.pin.xPct}%`, top: `${draftPin.pin.yPct}%` }}
                          >
                            <div className="fg-pin draft active">
                              <span><IconPlus size={12} /></span>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* Floating To Do Pin Composer Popover (saves to batch — does not send immediately) */}
          {draftPin && popoverPosition && (
            <form
              className="fg-popover"
              style={{ left: popoverPosition.left, top: popoverPosition.top }}
              onSubmit={(e) => void handleCreatePinComment(e)}
            >
              <div className="fg-popover-head">
                <div className="fg-popover-title">
                  <span className="fg-pin-dot-count">
                    {comments.reduce((max, c) => Math.max(max, c.pinNumber || 0), 0) + 1}
                  </span>
                  <span className="fg-popover-screen">{draftPin.screen.name}</span>
                  <span className="fg-popover-coords">
                    {Math.round(draftPin.pin.xPct)}%, {Math.round(draftPin.pin.yPct)}%
                  </span>
                </div>
                <button
                  type="button"
                  className="fg-icon-btn"
                  aria-label="Close composer"
                  onClick={() => setDraftPin(null)}
                >
                  <IconX size={13} />
                </button>
              </div>
              <div className="fg-popover-body">
                {draftPin.target?.component && (
                  <div className="fg-comp-pill">
                    <span className="fg-comp-dot" aria-hidden="true" />
                    <span>{draftPin.target.component}</span>
                  </div>
                )}

                <select
                  className="fg-select"
                  aria-label="Section (optional)"
                  value={draftSection}
                  onChange={(e) => setDraftSection(e.target.value)}
                >
                  <option value="">Section (optional)…</option>
                  {(draftPin.screen.sections.length > 0
                    ? draftPin.screen.sections
                    : draftPin.screen.detectedSections || []
                  ).map((sec) => (
                    <option key={sec} value={sec}>
                      {sec}
                    </option>
                  ))}
                </select>

                <textarea
                  autoFocus
                  className="fg-textarea"
                  placeholder="Describe what to change… (Enter to save)"
                  value={draftCommentText}
                  onChange={(e) => setDraftCommentText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleCreatePinComment(e);
                    }
                  }}
                />

                <div className="fg-popover-foot">
                  <span className="fg-popover-hint">Saves to To Do · send all when ready</span>
                  <button type="submit" className="fg-btn fg-btn-primary" disabled={!draftCommentText.trim()}>
                    <IconCheck size={12} />
                    <span>Save To Do</span>
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Floating To Do Pin Thread Popover */}
          {activePinRecord && popoverPosition && !draftPin && (
            <div className="fg-popover" style={{ left: popoverPosition.left, top: popoverPosition.top }}>
              <div className="fg-popover-head">
                <div className="fg-popover-title">
                  <span className={`fg-pin-dot-count${activePinRecord.resolved ? ' done' : ''}`}>
                    {activePinRecord.resolved ? <IconCheck size={10} /> : activePinRecord.pinNumber}
                  </span>
                  <span className="fg-popover-screen">{activePinRecord.screenName}</span>
                </div>
                <div className="fg-popover-actions">
                  <button
                    type="button"
                    className="fg-icon-btn"
                    title="Edit to-do"
                    aria-label="Edit to-do"
                    onClick={() => {
                      setEditingTodoId(activePinRecord.id);
                      setEditTodoText(activePinRecord.comment);
                    }}
                  >
                    <IconEdit size={13} />
                  </button>
                  <button
                    type="button"
                    className="fg-icon-btn"
                    title={activePinRecord.resolved ? 'Reopen' : 'Mark done'}
                    aria-label={activePinRecord.resolved ? 'Reopen' : 'Mark done'}
                    onClick={() => void handleToggleResolve(activePinRecord)}
                  >
                    {activePinRecord.resolved ? <IconRotateCcw size={13} /> : <IconCheck size={13} />}
                  </button>
                  <button
                    type="button"
                    className="fg-icon-btn"
                    title="Copy prompt"
                    aria-label="Copy prompt"
                    onClick={async () => {
                      await navigator.clipboard.writeText(activePinRecord.messageText);
                      showToast('Prompt copied');
                    }}
                  >
                    <IconCopy size={13} />
                  </button>
                  <button
                    type="button"
                    className="fg-icon-btn fg-icon-btn-danger"
                    title="Delete"
                    aria-label="Delete"
                    onClick={() => void handleDeleteComment(activePinRecord)}
                  >
                    <IconTrash size={13} />
                  </button>
                  <button
                    type="button"
                    className="fg-icon-btn"
                    aria-label="Close"
                    onClick={() => setActivePinId(null)}
                  >
                    <IconX size={13} />
                  </button>
                </div>
              </div>

              <div className="fg-popover-body">
                {activePinRecord.target?.component && (
                  <div className="fg-comp-pill">
                    <span className="fg-comp-dot" aria-hidden="true" />
                    <span>{activePinRecord.target.component}</span>
                  </div>
                )}
                <div className="fg-popover-meta-row">
                  <span className="fg-pill">
                    {activePinRecord.section || 'General'}
                    {activePinRecord.pin
                      ? ` · ${Math.round(activePinRecord.pin.xPct)}%, ${Math.round(activePinRecord.pin.yPct)}%`
                      : ''}
                  </span>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    {!isUnsentTodo(activePinRecord) && (
                      <button
                        type="button"
                        className="fg-resend-pill"
                        title="Mark as unsent to send again"
                        onClick={() => void handleMarkUnsent(activePinRecord)}
                      >
                        <IconRotateCcw size={10} />
                        <span>Mark unsent</span>
                      </button>
                    )}
                    <span className={statusPill(activePinRecord).cls}>
                      {statusPill(activePinRecord).text}
                    </span>
                  </div>
                </div>

                {editingTodoId === activePinRecord.id ? (
                  <form className="fg-edit-form" onSubmit={(e) => void handleSaveEdit(activePinRecord, e)}>
                    <textarea
                      autoFocus
                      className="fg-textarea"
                      value={editTodoText}
                      onChange={(e) => setEditTodoText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          void handleSaveEdit(activePinRecord);
                        } else if (e.key === 'Escape') {
                          setEditingTodoId(null);
                        }
                      }}
                    />
                    <div className="fg-edit-actions">
                      <button
                        type="button"
                        className="fg-btn fg-btn-sm"
                        onClick={() => setEditingTodoId(null)}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="fg-btn fg-btn-primary fg-btn-sm"
                        disabled={!editTodoText.trim()}
                      >
                        Save
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="fg-thread-msg">{activePinRecord.comment}</div>
                )}

                {activePinRecord.replies && activePinRecord.replies.length > 0 && (
                  <div className="fg-thread-replies">
                    {activePinRecord.replies.map((r) => (
                      <div key={r.id} className="fg-reply-item">
                        <strong>{r.author}:</strong> {r.text}
                      </div>
                    ))}
                  </div>
                )}

                <form className="fg-reply-row" onSubmit={(e) => void handleAddReply(activePinRecord, e)}>
                  <input
                    type="text"
                    className="fg-search"
                    placeholder="Add a note…"
                    value={replyDraft}
                    onChange={(e) => setReplyDraft(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="fg-btn fg-btn-primary fg-btn-sm"
                    disabled={!replyDraft.trim()}
                    aria-label="Add note"
                  >
                    <IconSend size={12} />
                  </button>
                </form>
              </div>
            </div>
          )}

          {/* Bottom Floating Frosted Glass Toolbar */}
          <div className="fg-bottom-dock" role="toolbar" aria-label="Canvas tools">
            <button
              type="button"
              className="fg-tool-btn"
              aria-pressed={tool === 'select' && !spaceDown}
              onClick={() => setTool('select')}
            >
              <IconCursor size={14} />
              <span>Select</span>
              <span className="fg-kbd">V</span>
            </button>
            <button
              type="button"
              className="fg-tool-btn"
              aria-pressed={tool === 'hand' || spaceDown}
              onClick={() => setTool('hand')}
            >
              <IconHand size={14} />
              <span>Hand</span>
              <span className="fg-kbd">H</span>
            </button>
            <button
              type="button"
              className="fg-tool-btn"
              aria-pressed={tool === 'comment'}
              onClick={() => setTool('comment')}
            >
              <IconPinPlus size={14} />
              <span>To Do</span>
              <span className="fg-kbd">C</span>
            </button>
            <span className="fg-dock-sep" />
            <button type="button" className="fg-tool-btn" onClick={fitAll}>
              <IconFit size={14} />
              <span>Fit</span>
              <span className="fg-kbd">0</span>
            </button>

            {unsentComments.length > 0 && (!rightOpen || rightTab !== 'comments') && (
              <>
                <span className="fg-dock-sep" />
                <button
                  type="button"
                  className="fg-tool-btn fg-tool-send"
                  disabled={sendingBatch}
                  onClick={() => void handleSendAllTodos()}
                >
                  {canSendToChat ? <IconSend size={13} /> : <IconCopy size={13} />}
                  <span>{sendingBatch ? 'Sending…' : `${sendVerb} (${unsentComments.length})`}</span>
                </button>
              </>
            )}
          </div>
        </main>

        {/* Unified Right Panel: Sections (expandable Current tree) & To Do (batch queue) */}
        {rightOpen && (
          <aside className="fg-comments-panel" aria-label="Sections and To Do">
            <div className="fg-right-tabs-wrap">
              <div className="fg-right-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  className="fg-right-tab"
                  aria-selected={rightTab === 'screens'}
                  onClick={() => setRightTab('screens')}
                >
                  <IconLayers size={13} />
                  <span>Sections</span>
                  <span className="fg-tab-count">{visibleScreens.length}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  className="fg-right-tab"
                  aria-selected={rightTab === 'comments'}
                  onClick={() => setRightTab('comments')}
                >
                  <IconCheckSquare size={13} />
                  <span>To Do</span>
                  <span className={`fg-tab-count${unsentComments.length > 0 ? ' accent' : ''}`}>
                    {unsentComments.length > 0 ? unsentComments.length : openComments.length}
                  </span>
                </button>
              </div>
            </div>

            {rightTab === 'screens' ? (
              <>
                <div className="fg-sidebar-head">
                  <div className="fg-search-wrap">
                    <IconSearch size={13} className="fg-search-icon" />
                    <input
                      type="text"
                      className="fg-search fg-search-padded"
                      placeholder="Filter screens…"
                      aria-label="Filter screens"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                    {search && (
                      <button
                        type="button"
                        className="fg-search-clear"
                        aria-label="Clear search"
                        onClick={() => setSearch('')}
                      >
                        <IconX size={12} />
                      </button>
                    )}
                  </div>

                  {hasThemeVariants && (
                    <div className="fg-segmented" role="group" aria-label="Theme filter">
                      {(['all', 'light', 'dark'] as ThemeFilter[]).map((tf) => (
                        <button
                          key={tf}
                          type="button"
                          className="fg-seg-btn"
                          aria-pressed={themeFilter === tf}
                          onClick={() => setThemeFilter(tf)}
                        >
                          {tf === 'all' ? (
                            'All'
                          ) : tf === 'light' ? (
                            <>
                              <IconSun size={11} /> Light
                            </>
                          ) : (
                            <>
                              <IconMoon size={11} /> Dark
                            </>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Fully Expandable / Collapsible Tree: Current + New Features */}
                <div className="fg-layer-tree">
                  {(() => {
                    const q = search.trim().toLowerCase();
                    const matchesSearch = (s: BoardScreen) => {
                      if (themeFilter !== 'all' && s.theme && s.theme !== themeFilter) return false;
                      if (!q) return true;
                      return (
                        s.name.toLowerCase().includes(q) ||
                        s.id.toLowerCase().includes(q) ||
                        s.path.toLowerCase().includes(q) ||
                        (s.sourceCode || '').toLowerCase().includes(q) ||
                        s.sections.some((sec) => sec.toLowerCase().includes(q))
                      );
                    };
                    const searchedScreens = allScreens.filter(matchesSearch);

                    const renderScreenLeaf = (s: BoardScreen, targetTabWhenMissing = 'all') => {
                      const sKey = screenKey(s);
                      const pinCount = openComments.filter(
                        (c) => c.screenId === s.id && (c.featureSectionId || '') === (s.featureSectionId || '')
                      ).length;
                      const unsentCount = unsentComments.filter(
                        (c) => c.screenId === s.id && (c.featureSectionId || '') === (s.featureSectionId || '')
                      ).length;
                      const isSel = selectedScreenId === sKey;
                      const isUpd = updatedIds.has(s.featureSectionId ? `${s.featureSectionId}:${s.id}` : s.id);
                      return (
                        <button
                          key={sKey}
                          type="button"
                          className={`fg-layer-item${isSel ? ' selected' : ''}`}
                          onClick={() => {
                            if (!frameMap.has(sKey)) setActiveTab(targetTabWhenMissing);
                            setTimeout(() => focusFrame(sKey), 0);
                          }}
                        >
                          <span className="fg-layer-name">
                            <IconFrame size={12} className="fg-frame-glyph" />
                            <span>{s.name}</span>
                          </span>
                          <span className="fg-layer-badges">
                            {isUpd && <span className="fg-updated-dot" title="Updated" />}
                            {pinCount > 0 && (
                              <span className={`fg-pin-dot-count${unsentCount > 0 ? '' : ' muted'}`}>
                                {pinCount}
                              </span>
                            )}
                          </span>
                        </button>
                      );
                    };

                    const renderFeatureBranch = (f: ProjectFeatureDef, screensInFeature: BoardScreen[]) => {
                      if (screensInFeature.length === 0) return null;
                      const fKey = `feature:${f.id}`;
                      const isCollapsed = isNodeCollapsed(fKey, true);
                      return (
                        <div key={fKey} className="fg-tree-branch">
                          <div className="fg-tree-row">
                            <button
                              type="button"
                              className="fg-tree-toggle"
                              aria-label={isCollapsed ? `Expand ${f.label}` : `Collapse ${f.label}`}
                              onClick={() => toggleCollapse(fKey, true)}
                            >
                              <IconChevronRight
                                size={12}
                                className={`fg-tree-chev${!isCollapsed ? ' expanded' : ''}`}
                              />
                            </button>
                            <button
                              type="button"
                              className={`fg-tree-node${activeTab === fKey ? ' active' : ''}`}
                              onClick={() => setActiveTab(activeTab === fKey ? 'all' : fKey)}
                            >
                              <span className="fg-tree-node-left">
                                <span className="fg-tree-label">{f.label}</span>
                              </span>
                              <span className="fg-tree-count">{screensInFeature.length}</span>
                            </button>
                          </div>
                          {!isCollapsed && (
                            <div className="fg-tree-children">
                              {screensInFeature.map((s) => renderScreenLeaf(s, 'all'))}
                            </div>
                          )}
                        </div>
                      );
                    };

                    return (
                      <>
                        {/* Section 1: Current (permanent section heading, subsections at top level) */}
                        <div className="fg-tree-section">
                          <button
                            type="button"
                            className={`fg-tree-section-title${activeTab === 'all' ? ' active' : ''}`}
                            onClick={() => setActiveTab('all')}
                          >
                            <span>Current</span>
                            <span className="fg-tree-count">{searchedScreens.length}</span>
                          </button>

                          <div className="fg-tree-section-items">
                            {showSeparateGroupTabs
                              ? groupsDef.map((g) => {
                                  const gScreens = searchedScreens.filter((s) => (s.group || s.app) === g.id);
                                  if (gScreens.length === 0) return null;
                                  const gKey = `group:${g.id}`;
                                  const gCollapsed = isNodeCollapsed(gKey, true);
                                  const gFeatures = featuresDef.filter((f) => f.group === g.id);

                                  return (
                                    <div key={gKey} className="fg-tree-branch">
                                      <div className="fg-tree-row">
                                        <button
                                          type="button"
                                          className="fg-tree-toggle"
                                          aria-label={gCollapsed ? `Expand ${g.label}` : `Collapse ${g.label}`}
                                          onClick={() => toggleCollapse(gKey, true)}
                                        >
                                          <IconChevronRight
                                            size={12}
                                            className={`fg-tree-chev${!gCollapsed ? ' expanded' : ''}`}
                                          />
                                        </button>
                                        <button
                                          type="button"
                                          className={`fg-tree-node fg-tree-group-node${activeTab === gKey ? ' active' : ''}`}
                                          onClick={() => setActiveTab(activeTab === gKey ? 'all' : gKey)}
                                        >
                                          <span className="fg-tree-node-left">
                                            <span className="fg-tree-label">{g.label}</span>
                                          </span>
                                          <span className="fg-tree-count">{gScreens.length}</span>
                                        </button>
                                      </div>

                                      {!gCollapsed && (
                                        <div className="fg-tree-children">
                                          {gFeatures.length > 0
                                            ? gFeatures.map((f) =>
                                                renderFeatureBranch(
                                                  f,
                                                  gScreens.filter((s) => (s.feature || s.group || s.app) === f.id)
                                                )
                                              )
                                            : gScreens.map((s) => renderScreenLeaf(s, 'all'))}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })
                              : featuresDef.map((f) =>
                                  renderFeatureBranch(
                                    f,
                                    searchedScreens.filter((s) => (s.feature || s.group || s.app) === f.id)
                                  )
                                )}
                          </div>
                        </div>

                        <div className="fg-tree-divider" role="separator" />

                        {/* Section 2: New Features (permanent section heading under divider, subsections at top level) */}
                        <div className="fg-tree-section">
                          <button
                            type="button"
                            className={`fg-tree-section-title${activeTab === 'new-features' ? ' active' : ''}`}
                            onClick={() => setActiveTab(activeTab === 'new-features' ? 'all' : 'new-features')}
                          >
                            <span>New Features</span>
                            <span className="fg-tree-count">{totalNewFeatureScreens}</span>
                          </button>

                          <div className="fg-tree-section-items">
                            {newFeatures.length === 0 ? (
                              <div className="fg-tree-empty-hint">
                                Changes sent from Current appear here
                              </div>
                            ) : (
                              newFeatures.map((nf) => {
                                const nfScreens = (nf.screens || []).filter(matchesSearch);
                                const nfKey = `nf:${nf.id}`;
                                const nfCollapsed = isNodeCollapsed(nfKey, true);
                                return (
                                  <div key={nfKey} className="fg-tree-branch">
                                    <div className="fg-tree-row fg-tree-nf-row">
                                      <button
                                        type="button"
                                        className="fg-tree-toggle"
                                        aria-label={nfCollapsed ? `Expand ${nf.title}` : `Collapse ${nf.title}`}
                                        onClick={() => toggleCollapse(nfKey, true)}
                                      >
                                        <IconChevronRight
                                          size={12}
                                          className={`fg-tree-chev${!nfCollapsed ? ' expanded' : ''}`}
                                        />
                                      </button>
                                      <button
                                        type="button"
                                        className={`fg-tree-node${activeTab === nfKey ? ' active' : ''}`}
                                        onClick={() => setActiveTab(activeTab === nfKey ? 'all' : nfKey)}
                                      >
                                        <span className="fg-tree-node-left">
                                          <span className="fg-tree-label">{nf.title}</span>
                                        </span>
                                        <span className="fg-tree-count">{nfScreens.length}</span>
                                      </button>
                                      <span className="fg-tree-nf-inline-actions">
                                        <button
                                          type="button"
                                          className="fg-tree-implement-btn"
                                          title={`Implement "${nf.title}" in chat`}
                                          aria-label={`Implement ${nf.title}`}
                                          onClick={() => setImplementTarget(nf)}
                                        >
                                          <IconCode size={12} />
                                        </button>
                                        <button
                                          type="button"
                                          className="fg-icon-btn fg-icon-btn-danger fg-tree-nf-del"
                                          title={`Remove "${nf.title}" manually`}
                                          aria-label={`Remove ${nf.title}`}
                                          onClick={() => void handleManageFeatureSection(nf.id, 'delete', nf.title)}
                                        >
                                          <IconTrash size={11} />
                                        </button>
                                      </span>
                                    </div>

                                    {!nfCollapsed && (
                                      <div className="fg-tree-children">
                                        {nfScreens.map((s) =>
                                          renderScreenLeaf({ ...s, featureSectionId: nf.id }, nfKey)
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              })
                            )}
                          </div>
                        </div>
                      </>
                    );
                  })()}
                </div>
              </>
            ) : (
              <>
                <div className="fg-comments-head">
                  <div className="fg-comments-title-row">
                    <div className="fg-segmented" role="group" aria-label="To Do filter" style={{ flex: 1 }}>
                      <button
                        type="button"
                        className="fg-seg-btn"
                        aria-pressed={commentFilter === 'open'}
                        onClick={() => setCommentFilter('open')}
                      >
                        Open ({openComments.length})
                      </button>
                      <button
                        type="button"
                        className="fg-seg-btn"
                        aria-pressed={commentFilter === 'resolved'}
                        onClick={() => setCommentFilter('resolved')}
                      >
                        Done ({comments.length - openComments.length})
                      </button>
                      <button
                        type="button"
                        className="fg-seg-btn"
                        aria-pressed={commentFilter === 'all'}
                        onClick={() => setCommentFilter('all')}
                      >
                        All
                      </button>
                    </div>
                    <button
                      type="button"
                      className="fg-btn fg-btn-sm"
                      title="Drop a new to-do pin (C)"
                      onClick={() => setTool('comment')}
                    >
                      <IconPinPlus size={12} />
                      <span>Pin</span>
                    </button>
                  </div>
                </div>

                <div className="fg-comments-list">
                  {filteredComments.length === 0 ? (
                    <div className="fg-empty-todo">
                      <div className="fg-empty-icon">
                        <IconPinPlus size={18} />
                      </div>
                      <p className="fg-empty-title">No to-dos yet</p>
                      <p className="fg-empty-sub">
                        Press <kbd className="fg-kbd">C</kbd> and click any screen to save a to-do. Stack as
                        many as you want, then send them all at once.
                      </p>
                      <button
                        type="button"
                        className="fg-btn fg-btn-primary"
                        onClick={() => setTool('comment')}
                      >
                        <IconPinPlus size={13} />
                        <span>Add To Do Pin</span>
                      </button>
                    </div>
                  ) : (
                    filteredComments.map((rec) => {
                      const st = statusPill(rec);
                      const isEditing = editingTodoId === rec.id;
                      const isUnsent = isUnsentTodo(rec);
                      return (
                        <div
                          key={rec.id}
                          role="button"
                          tabIndex={0}
                          className={`fg-comment-card${activePinId === rec.id ? ' active' : ''}${
                            isUnsent ? ' unsent' : ''
                          }${rec.resolved ? ' resolved' : ''}`}
                          onClick={() => {
                            if (!isEditing) focusPin(rec);
                          }}
                          onKeyDown={(e) => {
                            if ((e.key === 'Enter' || e.key === ' ') && !isEditing) {
                              e.preventDefault();
                              focusPin(rec);
                            }
                          }}
                        >
                          <div className="fg-comment-card-head">
                            <span className="fg-comment-card-screen">
                              <span
                                className={`fg-pin-dot-count${
                                  rec.resolved ? ' done' : isUnsent ? '' : ' sent'
                                }`}
                              >
                                {rec.resolved ? <IconCheck size={10} /> : rec.pinNumber}
                              </span>
                              <span className="fg-comment-screen-label">{rec.screenName}</span>
                            </span>
                            <span
                              className="fg-card-status-group"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {!isUnsent && (
                                <button
                                  type="button"
                                  className="fg-resend-pill"
                                  title="Mark as unsent to send again"
                                  onClick={() => void handleMarkUnsent(rec)}
                                >
                                  <IconRotateCcw size={10} />
                                  <span>Unsent</span>
                                </button>
                              )}
                              <span className={st.cls}>{st.text}</span>
                            </span>
                          </div>

                          {isEditing ? (
                            <form
                              className="fg-edit-form"
                              onClick={(e) => e.stopPropagation()}
                              onSubmit={(e) => void handleSaveEdit(rec, e)}
                            >
                              <textarea
                                autoFocus
                                className="fg-textarea"
                                value={editTodoText}
                                onChange={(e) => setEditTodoText(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && !e.shiftKey) {
                                    e.preventDefault();
                                    void handleSaveEdit(rec);
                                  } else if (e.key === 'Escape') {
                                    setEditingTodoId(null);
                                  }
                                }}
                              />
                              <div className="fg-edit-actions">
                                <button
                                  type="button"
                                  className="fg-btn fg-btn-sm"
                                  onClick={() => setEditingTodoId(null)}
                                >
                                  Cancel
                                </button>
                                <button
                                  type="submit"
                                  className="fg-btn fg-btn-primary fg-btn-sm"
                                  disabled={!editTodoText.trim()}
                                >
                                  Save
                                </button>
                              </div>
                            </form>
                          ) : (
                            <div className="fg-comment-card-body">{rec.comment}</div>
                          )}

                          <div className="fg-comment-card-foot">
                            <span className="fg-comment-card-meta">
                              {rec.featureSectionTitle && (
                                <span className="fg-nf-tag">{rec.featureSectionTitle} · </span>
                              )}
                              {rec.section || 'General'}
                              {rec.target?.component ? ` · ${rec.target.component}` : ''}
                            </span>
                            <span
                              className="fg-card-actions"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                className="fg-icon-btn"
                                title="Edit"
                                aria-label="Edit to-do"
                                onClick={() => {
                                  setEditingTodoId(rec.id);
                                  setEditTodoText(rec.comment);
                                }}
                              >
                                <IconEdit size={12} />
                              </button>
                              <button
                                type="button"
                                className="fg-icon-btn"
                                title={rec.resolved ? 'Reopen' : 'Mark done'}
                                aria-label={rec.resolved ? 'Reopen to-do' : 'Mark to-do done'}
                                onClick={() => void handleToggleResolve(rec)}
                              >
                                {rec.resolved ? <IconRotateCcw size={12} /> : <IconCheck size={12} />}
                              </button>
                              <button
                                type="button"
                                className="fg-icon-btn fg-icon-btn-danger"
                                title="Delete"
                                aria-label="Delete to-do"
                                onClick={() => void handleDeleteComment(rec)}
                              >
                                <IconTrash size={12} />
                              </button>
                            </span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Sticky Batch Send Footer with New Features Routing */}
                {(unsentComments.length > 0 || openComments.length > 0) && (
                  <div className="fg-comments-footer">
                    {unsentComments.length > 0 ? (
                      <>
                        {targetFeatureSection && (
                          <div className="fg-footer-routing">
                            {targetFeatureSection.isExisting ? (
                              <div className="fg-route-badge existing">
                                <span className="fg-ftab-dot" style={{ background: '#8b5cf6' }} />
                                <span className="fg-route-text">
                                  Updates <strong>{targetFeatureSection.title}</strong> in place
                                </span>
                              </div>
                            ) : (
                              <label className="fg-route-input-wrap">
                                <span className="fg-route-prefix">
                                  <span className="fg-ftab-dot" style={{ background: '#8b5cf6' }} />
                                  New Features →
                                </span>
                                <input
                                  type="text"
                                  className="fg-route-input"
                                  placeholder={targetFeatureSection.title}
                                  value={newFeatureNameDraft}
                                  onChange={(e) => setNewFeatureNameDraft(e.target.value)}
                                  aria-label="New Features subsection name"
                                />
                              </label>
                            )}
                          </div>
                        )}
                        <div className="fg-footer-summary">
                          <span>
                            <strong>{unsentComments.length}</strong> unsent{' '}
                            {unsentComments.length === 1 ? 'to-do' : 'to-dos'} across{' '}
                            <strong>{unsentScreenCount}</strong>{' '}
                            {unsentScreenCount === 1 ? 'screen' : 'screens'}
                          </span>
                          <span className="fg-kbd">⌘↵</span>
                        </div>
                        <div className="fg-footer-btn-row">
                          <button
                            type="button"
                            className="fg-btn fg-btn-primary fg-send-all-btn"
                            disabled={sendingBatch}
                            onClick={() => void handleSendAllTodos()}
                          >
                            {canSendToChat ? <IconSend size={13} /> : <IconCopy size={13} />}
                            <span>
                              {sendingBatch
                                ? 'Sending…'
                                : `${sendVerb} (${unsentComments.length})`}
                            </span>
                          </button>
                          {canSendToChat && (
                            <button
                              type="button"
                              className="fg-btn fg-btn-icon"
                              title="Copy batch prompt"
                              aria-label="Copy batch prompt"
                              onClick={() => void handleCopyAllOpen()}
                            >
                              <IconCopy size={13} />
                            </button>
                          )}
                        </div>
                      </>
                    ) : (
                      <div className="fg-footer-sent-row">
                        <span className="fg-footer-sent-label">
                          <IconCheck size={12} /> All open sent
                        </span>
                        <div style={{ display: 'inline-flex', gap: 5 }}>
                          <button
                            type="button"
                            className="fg-btn fg-btn-sm"
                            title="Mark all sent to-dos as unsent so you can send them again"
                            onClick={() => void handleMarkAllSentUnsent()}
                          >
                            <IconRotateCcw size={11} />
                            <span>Mark unsent</span>
                          </button>
                          <button
                            type="button"
                            className="fg-btn fg-btn-sm fg-btn-icon"
                            title="Copy batch prompt"
                            aria-label="Copy batch prompt"
                            onClick={() => void handleCopyAllOpen()}
                          >
                            <IconCopy size={12} />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </aside>
        )}
      </div>

      {/* Native Modal Confirmation Dialog for Implementing a New Features Subsection */}
      <dialog
        ref={implementDialogRef}
        className="fg-modal"
        aria-labelledby="fg-implement-title"
        {...({ closedby: 'any' } as any)}
        onClose={() => {
          if (implementDialogRef.current) implementDialogRef.current.returnValue = '';
          setImplementTarget(null);
          setImplementExtraPrompt('');
        }}
      >
        {implementTarget && (
          <div className="fg-modal-card">
            <div className="fg-modal-head">
              <div className="fg-modal-title-wrap">
                <span className="fg-modal-badge">
                  <IconCode size={13} />
                </span>
                <h1 id="fg-implement-title" className="fg-modal-title">
                  Implement “{implementTarget.title}”?
                </h1>
              </div>
              <button
                type="button"
                className="fg-icon-btn"
                aria-label="Close confirmation dialog"
                onClick={() => setImplementTarget(null)}
              >
                <IconX size={14} />
              </button>
            </div>

            <div className="fg-modal-body">
              <p className="fg-modal-desc">
                This will {canSendToChat ? 'send the implement command to the current chat' : 'copy the implement command'} for{' '}
                <strong>
                  {implementTarget.screens.length}{' '}
                  {implementTarget.screens.length === 1 ? 'screen' : 'screens'}
                </strong>
                . This subsection stays under <strong>New Features</strong> so you can review the result and remove it manually when ready.
              </p>

              <ul className="fg-modal-screen-list">
                {implementTarget.screens.map((sc) => (
                  <li key={sc.id} className="fg-modal-screen-item">
                    <IconFrame size={12} className="fg-frame-glyph" />
                    <span className="fg-modal-screen-name">{sc.name}</span>
                    <span className="fg-modal-screen-path">{sc.path}</span>
                  </li>
                ))}
              </ul>

              <label className="fg-modal-field">
                <span className="fg-modal-label">
                  Additional instructions <span className="fg-modal-optional">(optional)</span>
                </span>
                <textarea
                  className="fg-textarea fg-modal-textarea"
                  placeholder="Add extra commands, edge cases, tests, or follow-up notes… (⌘↵ to confirm)"
                  value={implementExtraPrompt}
                  onChange={(e) => setImplementExtraPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void handleConfirmImplement();
                    }
                  }}
                />
              </label>
            </div>

            <div className="fg-modal-foot">
              <button
                type="button"
                className="fg-btn"
                autoFocus
                disabled={implementing}
                onClick={() => setImplementTarget(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="fg-btn fg-btn-primary"
                disabled={implementing}
                onClick={() => void handleConfirmImplement()}
              >
                {canSendToChat ? <IconSend size={12} /> : <IconCopy size={12} />}
                <span>
                  {implementing
                    ? 'Implementing…'
                    : canSendToChat
                      ? 'Confirm & Implement'
                      : 'Confirm & Copy Command'}
                </span>
              </button>
            </div>
          </div>
        )}
      </dialog>

      {toast && (
        <div role="status" aria-live="polite" className="fg-toast">
          {toast}
        </div>
      )}
    </div>
  );
}

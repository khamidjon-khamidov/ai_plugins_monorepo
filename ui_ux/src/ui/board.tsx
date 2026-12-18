import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import {
  formatBoardCommentMessage,
  type BoardCommentRecord,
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

declare global {
  interface Window {
    __DESIGN_BOARD_STATIC__?: boolean;
    __DESIGN_BOARD_DATA_BASE__?: string;
  }
}

type ToolMode = 'select' | 'hand' | 'comment';
type CompareMode = 'current' | 'previous' | 'wipe';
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
  x: number;
  y: number;
  w: number;
  h: number;
  frames: CanvasFrameLayout[];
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

function statusPill(status: BoardCommentRecord['status']): { text: string; cls: string } {
  if (status === 'queued') return { text: 'Queued', cls: 'fg-pill fg-pill-amber' };
  if (status === 'updated') return { text: 'Updated', cls: 'fg-pill fg-pill-green' };
  return { text: 'Sent', cls: 'fg-pill fg-pill-blue' };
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

interface ShadowDomFrameProps {
  projectId: string;
  screen: BoardScreen;
  version: 'current' | 'previous';
  staticMode: boolean;
  loadFrame: (
    projectId: string,
    screenId: string,
    version: 'current' | 'previous',
    cacheBust: string
  ) => Promise<ScreenFrameDocument | null>;
}

function ShadowDomFrame({ projectId, screen, version, staticMode, loadFrame }: ShadowDomFrameProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [frameDoc, setFrameDoc] = useState<ScreenFrameDocument | null>(null);
  const cacheBust = screen.capturedAt || '1';

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const doc = await loadFrame(projectId, screen.id, version, cacheBust);
      if (!cancelled) setFrameDoc(doc);
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, screen.id, version, cacheBust, staticMode, loadFrame]);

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
          Loading components…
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
    cacheBust: string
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
        const u = await loadImage(projectId, version, part, cacheBust);
        if (cancelled) return;
        if (u) next[part] = u;
      }
      if (!cancelled) setUrls(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, staticMode, version, parts.join('|'), cacheBust, loadImage]);

  return (
    <>
      {parts.map((part, idx) => {
        const src = staticMode
          ? `${base}/${encodeURIComponent(projectId)}/${version}/${encodeURIComponent(part)}?v=${encodeURIComponent(cacheBust)}`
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
  const sendingRef = useRef(false);
  const queueRef = useRef<BoardCommentRecord[]>([]);
  const mtimeRef = useRef<number>(0);

  // Studio chrome state (NO left sidebar, NO Inspect — unified Right Panel for Ekranlar + Izohlar!)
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
  // Collapsible tree state inside Sections (keyed by 'current', 'group:<id>', 'feature:<id>')
  const [collapsedNodes, setCollapsedNodes] = useState<Record<string, boolean>>({});
  const toggleCollapse = useCallback((nodeKey: string) => {
    setCollapsedNodes((prev) => ({ ...prev, [nodeKey]: !prev[nodeKey] }));
  }, []);

  // Figma canvas camera & tools
  const [camera, setCamera] = useState({ x: 30, y: 24, zoom: 0.52 });
  const [tool, setTool] = useState<ToolMode>('select');
  const [spaceDown, setSpaceDown] = useState(false);
  const [panning, setPanning] = useState(false);
  const panOriginRef = useRef<{ x: number; y: number; camX: number; camY: number } | null>(null);
  const [selectedScreenId, setSelectedScreenId] = useState<string | null>(null);

  // Before/After compare & wipe slider per screen
  const [compareMode, setCompareMode] = useState<Record<string, CompareMode>>({});
  const [wipePct, setWipePct] = useState<Record<string, number>>({});
  const draggingWipeRef = useRef<{ screenId: string; rectLeft: number; rectW: number } | null>(null);

  // Figma Pin Commenting state
  const [draftPin, setDraftPin] = useState<DraftPin | null>(null);
  const [draftCommentText, setDraftCommentText] = useState('');
  const [draftSection, setDraftSection] = useState('');
  const [activePinId, setActivePinId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [toast, setToast] = useState<string | null>(null);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || projects[0] || null,
    [projects, activeProjectId]
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2500);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = canvasTheme;
  }, [canvasTheme]);

  // Silent background layer loader so pin drops automatically attach exact React component + file path
  const fetchLayersSilent = useCallback(
    async (projectId: string, screenId: string, cacheBust?: string): Promise<ScreenLayersDocument | null> => {
      const key = `${projectId}:${screenId}`;
      if (layersCacheRef.current.has(key)) return layersCacheRef.current.get(key) || null;
      try {
        if (staticMode) {
          const base = getDataBase();
          const res = await fetch(
            `${base}/${encodeURIComponent(projectId)}/layers/${encodeURIComponent(screenId)}.json?v=${encodeURIComponent(cacheBust || '1')}`
          );
          const doc = res.ok ? ((await res.json()) as ScreenLayersDocument) : null;
          layersCacheRef.current.set(key, doc);
          return doc;
        }
        if (mcpAppRef.current) {
          const res = await mcpAppRef.current.callServerTool({
            name: 'app_get_screen_layers',
            arguments: { projectId, screenId },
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
      cacheBust: string
    ): Promise<ScreenFrameDocument | null> => {
      const key = `${projectId}:${screenId}:${version}:${cacheBust}`;
      const hit = frameCacheRef.current.get(key);
      if (hit) return hit;

      try {
        let doc: ScreenFrameDocument | null = null;
        if (staticMode) {
          const base = getDataBase();
          const folder = version === 'previous' ? 'frames-previous' : 'frames';
          const res = await fetch(
            `${base}/${encodeURIComponent(projectId)}/${folder}/${encodeURIComponent(screenId)}.json?v=${encodeURIComponent(cacheBust)}`
          );
          if (res.ok) doc = (await res.json()) as ScreenFrameDocument;
        } else if (mcpAppRef.current) {
          const res = await mcpAppRef.current.callServerTool({
            name: 'app_get_screen_frame',
            arguments: { projectId, screenId, version },
          });
          doc = ((res?.structuredContent as any)?.frame as ScreenFrameDocument | null) || null;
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
      cacheBust: string
    ): Promise<string | null> => {
      const key = `${projectId}:${version}:${part}:${cacheBust}`;
      const hit = imageCacheRef.current.get(key);
      if (hit) return hit;
      const app = mcpAppRef.current;
      if (!app) return null;
      try {
        const res = await app.callServerTool({
          name: 'app_get_screen_image',
          arguments: { projectId, version, part },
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

  const visibleScreens = useMemo(() => {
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
  }, [allScreens, activeTab, themeFilter, search]);

  const layout = useMemo(
    () => computeFeatureRowsLayout(visibleScreens, featuresDef),
    [visibleScreens, featuresDef]
  );

  const frameMap = useMemo(() => {
    const m = new Map<string, CanvasFrameLayout>();
    for (const row of layout.rows) {
      for (const f of row.frames) m.set(f.screen.id, f);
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
    (screenId: string, preferredZoom?: number) => {
      const vp = viewportRef.current;
      const frame = frameMap.get(screenId);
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
      setSelectedScreenId(screenId);
    },
    [frameMap]
  );

  const focusPin = useCallback(
    (rec: BoardCommentRecord) => {
      const vp = viewportRef.current;
      const frame = frameMap.get(rec.screenId);
      if (!vp || !frame) return;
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
      setSelectedScreenId(rec.screenId);
      setActivePinId(rec.id);
      setDraftPin(null);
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
    if (draggingWipeRef.current) {
      const { screenId, rectLeft, rectW } = draggingWipeRef.current;
      const pct = Math.max(2, Math.min(98, ((e.clientX - rectLeft) / rectW) * 100));
      setWipePct((prev) => ({ ...prev, [screenId]: pct }));
      return;
    }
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
    draggingWipeRef.current = null;
  }, []);

  const handleArtboardClick = useCallback(
    async (frame: CanvasFrameLayout, e: React.MouseEvent<HTMLDivElement>) => {
      if (spaceDown || tool === 'hand') return;
      if ((e.target as HTMLElement).closest('.fg-pin, .fg-wipe-handle')) return;

      const s = frame.screen;
      setSelectedScreenId(s.id);

      if (tool === 'comment') {
        const rect = e.currentTarget.getBoundingClientRect();
        const xPct = Math.max(2, Math.min(98, ((e.clientX - rect.left) / rect.width) * 100));
        const yPct = Math.max(1, Math.min(99, ((e.clientY - rect.top) / rect.height) * 100));

        // Silently resolve exact underlying React component + file path to make AI fixes 100% accurate
        let target: TargetComponentInfo | undefined;
        if (s.hasLayers) {
          const doc = await fetchLayersSilent(activeProjectId, s.id, s.capturedAt);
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

  const drainQueue = useCallback(async () => {
    if (sendingRef.current) return;
    const app = mcpAppRef.current;
    if (!app || !canMessage) return;
    sendingRef.current = true;
    try {
      while (queueRef.current.length > 0) {
        const next = queueRef.current.shift()!;
        try {
          await app.sendMessage({
            role: 'user',
            content: [{ type: 'text', text: next.messageText }],
          });
          const sentAt = new Date().toISOString();
          setComments((prev) =>
            prev.map((c) => (c.id === next.id ? { ...c, status: 'sent', sentAt } : c))
          );
          await app.callServerTool({
            name: 'app_update_comment',
            arguments: { projectId: next.projectId, id: next.id, status: 'sent' },
          });
        } catch {
          queueRef.current.unshift(next);
          break;
        }
      }
    } finally {
      sendingRef.current = false;
    }
  }, [canMessage]);

  const handleCreatePinComment = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!draftPin) return;
      const text = draftCommentText.trim();
      if (!text) return;

      const projectId = activeProjectId;
      const projectName = activeProject?.name || manifest?.projectName || projectId;
      const nextNum = comments.reduce((max, c) => Math.max(max, c.pinNumber || 0), 0) + 1;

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
      });

      const record: BoardCommentRecord = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        projectId,
        pinNumber: nextNum,
        screenId: draftPin.screen.id,
        screenName: draftPin.screen.name,
        section: draftSection || undefined,
        pin: draftPin.pin,
        target: draftPin.target,
        comment: text,
        capturedAt: draftPin.screen.capturedAt,
        messageText,
        status: 'queued',
        resolved: false,
        replies: [],
        createdAt: new Date().toISOString(),
      };

      setComments((prev) => {
        const next = [...prev, record];
        if (staticMode) saveStaticComments(projectId, next);
        return next;
      });
      setDraftPin(null);
      setDraftCommentText('');
      setActivePinId(record.id);
      setRightOpen(true);
      setRightTab('comments');
      setTool('select');

      if (staticMode || !canMessage) {
        try {
          await navigator.clipboard.writeText(messageText);
          showToast(`To-do #${nextNum} added & prompt copied`);
        } catch {
          showToast(`To-do #${nextNum} added`);
        }
        return;
      }

      const app = mcpAppRef.current;
      if (app) {
        try {
          await app.callServerTool({
            name: 'app_save_comment',
            arguments: { projectId, record },
          });
        } catch {}
      }
      queueRef.current.push(record);
      showToast(`Sending to-do #${nextNum} to chat…`);
      void drainQueue();
    },
    [
      draftPin,
      draftCommentText,
      draftSection,
      activeProjectId,
      activeProject,
      manifest,
      comments,
      staticMode,
      canMessage,
      drainQueue,
      showToast,
    ]
  );

  const handleToggleResolve = useCallback(
    async (rec: BoardCommentRecord) => {
      const nextResolved = !rec.resolved;
      setComments((prev) => {
        const next = prev.map((c) => (c.id === rec.id ? { ...c, resolved: nextResolved } : c));
        if (staticMode) saveStaticComments(activeProjectId, next);
        return next;
      });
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
    [staticMode, activeProjectId, showToast]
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
    async (screenId?: string) => {
      if (staticMode || !mcpAppRef.current) return;
      setSyncing(true);
      try {
        const res = await mcpAppRef.current.callServerTool({
          name: 'capture_screens',
          arguments: { projectId: activeProjectId, ...(screenId ? { screenId } : { all: true }) },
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

  const openComments = useMemo(() => comments.filter((c) => !c.resolved), [comments]);
  const filteredComments = useMemo(() => {
    if (commentFilter === 'open') return comments.filter((c) => !c.resolved);
    if (commentFilter === 'resolved') return comments.filter((c) => c.resolved);
    return comments;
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
      const f = frameMap.get(activePinRecord.screenId);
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
    const popW = 310;
    const popH = 270;

    let left = sx + 22;
    if (left + popW > vw - 12) left = Math.max(12, sx - popW - 22);
    let top = sy - 32;
    if (top + popH > vh - 70) top = Math.max(12, vh - popH - 72);
    if (top < 12) top = 12;

    return { left, top };
  }, [draftPin, activePinRecord, frameMap, camera]);

  const handleCopyAllOpen = useCallback(async () => {
    if (openComments.length === 0) return;
    const text = openComments.map((c) => c.messageText).join('\n\n---\n\n');
    try {
      await navigator.clipboard.writeText(text);
      showToast(`Copied ${openComments.length} open to-do${openComments.length === 1 ? '' : 's'}`);
    } catch {
      showToast('Failed to copy');
    }
  }, [openComments, showToast]);

  const invZoom = Number((1 / Math.max(camera.zoom, 0.25)).toFixed(3));
  const labelScale = Number(Math.min(2.6, Math.max(1, 0.78 / Math.max(camera.zoom, 0.22))).toFixed(3));
  const activeCursorClass =
    tool === 'hand' || spaceDown
      ? `tool-hand${panning ? ' panning' : ''}`
      : tool === 'comment'
        ? 'tool-comment'
        : '';

  return (
    <div className="fg-app">
      {/* Row 1: Top Figma Chrome Bar */}
      <header className="fg-topbar">
        <div className="fg-topbar-left">
          <div className="fg-brand-mark" aria-hidden="true">F</div>

          <div className="fg-project-picker">
            <button
              type="button"
              className="fg-project-btn"
              aria-expanded={projectMenuOpen}
              onClick={() => setProjectMenuOpen((v) => !v)}
            >
              <span
                className="fg-project-dot"
                style={{ background: activeProject?.accentColor || '#0d99ff' }}
              />
              <span>{activeProject?.name || 'Kashfiyotchim'}</span>
              <span className="fg-pill">{allScreens.length}</span>
              <span aria-hidden="true">▾</span>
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
        </div>

        <div className="fg-topbar-center">
          <span className="fg-pill">{activeProject?.platform || 'Design Board'}</span>
          <span className="fg-pill fg-pill-blue">
            {allScreens.some((s) => s.hasFrame)
              ? '❖ Live DOM · Vector'
              : staticMode
                ? 'Public view (no login)'
                : 'Live · 3s'}
          </span>
          {manifest?.updatedAtLocal && <span className="fg-pill">{manifest.updatedAtLocal}</span>}
        </div>

        <div className="fg-topbar-right">
          <div className="fg-zoom-group" aria-label="Zoom controls">
            <button
              type="button"
              title="Zoom out (-)"
              onClick={() => setCamera((c) => ({ ...c, zoom: Math.max(0.15, Number((c.zoom / 1.2).toFixed(3))) }))}
            >
              −
            </button>
            <button type="button" className="fg-zoom-pct" title="Fit canvas (0)" onClick={fitAll}>
              {Math.round(camera.zoom * 100)}%
            </button>
            <button
              type="button"
              title="Zoom in (+)"
              onClick={() => setCamera((c) => ({ ...c, zoom: Math.min(2.5, Number((c.zoom * 1.2).toFixed(3))) }))}
            >
              +
            </button>
          </div>

          <button
            type="button"
            className="fg-btn fg-btn-icon"
            title="Toggle dark/light canvas"
            onClick={() => setCanvasTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          >
            {canvasTheme === 'dark' ? '☀' : '☾'}
          </button>

          {!staticMode && activeProject?.status === 'active' && (
            <button type="button" className="fg-btn" disabled={syncing} onClick={() => void handleSyncProject()}>
              {syncing ? '…' : '↻ Sync'}
            </button>
          )}

          <button
            type="button"
            className={`fg-btn${rightOpen ? ' active' : ''}`}
            title="Toggle Sections & To Do panel"
            onClick={() => setRightOpen((v) => !v)}
          >
            ☰ Sections · ☑ {openComments.length}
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
              {/* Separate Horizontal Figma Section Row per Feature! */}
              {layout.rows.map((row) => (
                <div
                  key={row.feature.id}
                  className="fg-section-box"
                  style={{ left: row.x, top: row.y, width: row.w, height: row.h }}
                >
                  <div className="fg-section-pill" style={{ background: row.feature.color || '#0d99ff' }}>
                    <span>
                      {row.feature.group && row.feature.group !== row.feature.id
                        ? `${row.feature.group.toUpperCase()} · ${row.feature.label}`
                        : row.feature.label}
                    </span>
                    <span style={{ opacity: 0.85, fontWeight: 500 }}>· {row.frames.length}</span>
                  </div>
                </div>
              ))}

              {layout.rows.flatMap((row) =>
                row.frames.map((frame) => {
                  const s = frame.screen;
                  const isSel = selectedScreenId === s.id;
                  const isUpd = updatedIds.has(s.id);
                  const mode: CompareMode = compareMode[s.id] || 'current';
                  const split = wipePct[s.id] ?? 50;
                  const hasPrev = Boolean(s.hasPrevious || s.hasPreviousFrame);

                  const framePins = comments.filter(
                    (c) =>
                      c.screenId === s.id &&
                      (commentFilter === 'all' ||
                        (commentFilter === 'open' ? !c.resolved : Boolean(c.resolved)))
                  );

                  return (
                    <div
                      key={s.id}
                      className={`fg-artboard-wrap${isSel ? ' selected' : ''}${isUpd ? ' updated' : ''}`}
                      style={{ left: frame.x, top: frame.y, width: frame.w }}
                    >
                      <div className="fg-artboard-header">
                        <button
                          type="button"
                          className="fg-artboard-label"
                          onClick={() => setSelectedScreenId(s.id)}
                          onDoubleClick={() => focusFrame(s.id, 0.9)}
                        >
                          <span>{s.name}</span>
                          <span className="fg-artboard-dims">
                            {s.width}×{s.height}
                          </span>
                          {isUpd && <span className="fg-pill fg-pill-green">Updated</span>}
                        </button>

                        <div className="fg-artboard-toolbar">
                          {hasPrev && (
                            <>
                              <button
                                type="button"
                                aria-pressed={mode === 'current'}
                                onClick={() => setCompareMode((p) => ({ ...p, [s.id]: 'current' }))}
                              >
                                After
                              </button>
                              <button
                                type="button"
                                aria-pressed={mode === 'previous'}
                                onClick={() => setCompareMode((p) => ({ ...p, [s.id]: 'previous' }))}
                              >
                                Before
                              </button>
                              <button
                                type="button"
                                aria-pressed={mode === 'wipe'}
                                onClick={() => setCompareMode((p) => ({ ...p, [s.id]: 'wipe' }))}
                              >
                                Wipe
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            title="Add to-do pin on this screen"
                            onClick={() => {
                              setTool('comment');
                              focusFrame(s.id, Math.max(camera.zoom, 0.72));
                            }}
                          >
                            + To Do
                          </button>
                          {!staticMode && (
                            <button
                              type="button"
                              title="Re-capture this screen"
                              onClick={() => void handleSyncProject(s.id)}
                            >
                              ↻
                            </button>
                          )}
                        </div>
                      </div>

                      <div
                        className="fg-artboard-surface"
                        onClick={(e) => void handleArtboardClick(frame, e)}
                        onDoubleClick={() => tool === 'select' && focusFrame(s.id, 0.9)}
                      >
                        {mode === 'wipe' && hasPrev ? (
                          <>
                            <ArtboardContent
                              projectId={activeProjectId}
                              screen={s}
                              version="current"
                              staticMode={staticMode}
                              loadImage={loadImage}
                              loadFrame={loadFrame}
                            />
                            <div
                              className="fg-wipe-overlay"
                              style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
                            >
                              <ArtboardContent
                                projectId={activeProjectId}
                                screen={s}
                                version="previous"
                                staticMode={staticMode}
                                loadImage={loadImage}
                                loadFrame={loadFrame}
                              />
                            </div>
                            <span className="fg-wipe-tag" style={{ left: 10 }}>Before</span>
                            <span className="fg-wipe-tag" style={{ right: 10 }}>After</span>
                            <div
                              className="fg-wipe-handle"
                              style={{ left: `${split}%` }}
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                const rect = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
                                draggingWipeRef.current = {
                                  screenId: s.id,
                                  rectLeft: rect.left,
                                  rectW: rect.width,
                                };
                              }}
                            >
                              <div className="fg-wipe-knob">↔</div>
                            </div>
                          </>
                        ) : (
                          <ArtboardContent
                            projectId={activeProjectId}
                            screen={s}
                            version={mode === 'previous' && hasPrev ? 'previous' : 'current'}
                            staticMode={staticMode}
                            loadImage={loadImage}
                            loadFrame={loadFrame}
                          />
                        )}

                        {/* Rendered Figma Comment Pins */}
                        {framePins.map((rec) => {
                          const px = rec.pin?.xPct ?? 88;
                          const py = rec.pin?.yPct ?? 6;
                          const isActive = activePinId === rec.id;
                          const pinClass = rec.resolved
                            ? 'resolved'
                            : rec.status === 'updated'
                              ? 'updated'
                              : rec.status === 'queued'
                                ? 'queued'
                                : '';
                          return (
                            <div
                              key={rec.id}
                              className="fg-pin-anchor"
                              style={{ left: `${px}%`, top: `${py}%` }}
                            >
                              <button
                                type="button"
                                className={`fg-pin ${pinClass}${isActive ? ' active' : ''}`}
                                aria-label={`Pin #${rec.pinNumber}: ${rec.comment}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDraftPin(null);
                                  setActivePinId(isActive ? null : rec.id);
                                }}
                              >
                                <span>{rec.resolved ? '✓' : rec.pinNumber}</span>
                              </button>
                            </div>
                          );
                        })}

                        {draftPin && draftPin.screen.id === s.id && (
                          <div
                            className="fg-pin-anchor"
                            style={{ left: `${draftPin.pin.xPct}%`, top: `${draftPin.pin.yPct}%` }}
                          >
                            <div className="fg-pin draft active">
                              <span>+</span>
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

          {/* Floating Figma Comment Composer Popover */}
          {draftPin && popoverPosition && (
            <form
              className="fg-popover"
              style={{ left: popoverPosition.left, top: popoverPosition.top }}
              onSubmit={(e) => void handleCreatePinComment(e)}
            >
              <div className="fg-popover-head">
                <div className="fg-popover-title">
                  <span>{draftPin.screen.name}</span>
                  <span className="fg-popover-coords">
                    ({Math.round(draftPin.pin.xPct)}%, {Math.round(draftPin.pin.yPct)}%)
                  </span>
                </div>
                <button type="button" className="fg-btn fg-btn-sm" onClick={() => setDraftPin(null)}>
                  ✕
                </button>
              </div>
              <div className="fg-popover-body">
                {draftPin.target?.component && (
                  <span className="fg-comp-pill">❖ {draftPin.target.component}</span>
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
                  placeholder="Write a command… (Enter to send)"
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
                  <span className="fg-popover-coords">
                    {staticMode ? 'Copies to clipboard' : 'Sends to chat'}
                  </span>
                  <button type="submit" className="fg-btn fg-btn-primary" disabled={!draftCommentText.trim()}>
                    ↑ Send
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Floating Figma Comment Thread Popover */}
          {activePinRecord && popoverPosition && !draftPin && (
            <div className="fg-popover" style={{ left: popoverPosition.left, top: popoverPosition.top }}>
              <div className="fg-popover-head">
                <div className="fg-popover-title">
                  <span className="fg-pin-dot-count">{activePinRecord.pinNumber}</span>
                  <span>{activePinRecord.screenName}</span>
                </div>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    type="button"
                    className="fg-btn fg-btn-sm"
                    title={activePinRecord.resolved ? 'Reopen' : 'Resolve'}
                    onClick={() => void handleToggleResolve(activePinRecord)}
                  >
                    {activePinRecord.resolved ? '↺' : '✓'}
                  </button>
                  <button
                    type="button"
                    className="fg-btn fg-btn-sm"
                    title="Copy prompt"
                    onClick={async () => {
                      await navigator.clipboard.writeText(activePinRecord.messageText);
                      showToast('Prompt copied');
                    }}
                  >
                    ⧉
                  </button>
                  <button
                    type="button"
                    className="fg-btn fg-btn-sm"
                    title="Delete"
                    onClick={() => void handleDeleteComment(activePinRecord)}
                  >
                    🗑
                  </button>
                  <button type="button" className="fg-btn fg-btn-sm" onClick={() => setActivePinId(null)}>
                    ✕
                  </button>
                </div>
              </div>

              <div className="fg-popover-body">
                {activePinRecord.target?.component && (
                  <span className="fg-comp-pill">❖ {activePinRecord.target.component}</span>
                )}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span className="fg-pill">
                    {activePinRecord.section || 'General'}
                    {activePinRecord.pin
                      ? ` · ${Math.round(activePinRecord.pin.xPct)}%, ${Math.round(activePinRecord.pin.yPct)}%`
                      : ''}
                  </span>
                  <span className={statusPill(activePinRecord.status).cls}>
                    {statusPill(activePinRecord.status).text}
                  </span>
                </div>

                <div className="fg-thread-msg">{activePinRecord.comment}</div>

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
                    placeholder="Write a reply…"
                    value={replyDraft}
                    onChange={(e) => setReplyDraft(e.target.value)}
                  />
                  <button type="submit" className="fg-btn fg-btn-primary fg-btn-sm" disabled={!replyDraft.trim()}>
                    ↑
                  </button>
                </form>
              </div>
            </div>
          )}

          {/* Bottom Floating Figma Toolbar */}
          <div className="fg-bottom-dock" role="toolbar" aria-label="Canvas tools">
            <button
              type="button"
              className="fg-tool-btn"
              aria-pressed={tool === 'select' && !spaceDown}
              onClick={() => setTool('select')}
            >
              ↖ Select <span className="fg-kbd">V</span>
            </button>
            <button
              type="button"
              className="fg-tool-btn"
              aria-pressed={tool === 'hand' || spaceDown}
              onClick={() => setTool('hand')}
            >
              ✋ Hand <span className="fg-kbd">H</span>
            </button>
            <button
              type="button"
              className="fg-tool-btn"
              aria-pressed={tool === 'comment'}
              onClick={() => setTool('comment')}
            >
              ☑ To Do <span className="fg-kbd">C</span>
            </button>
            <span className="fg-dock-sep" />
            <button type="button" className="fg-tool-btn" onClick={fitAll}>
              ⊞ Fit <span className="fg-kbd">0</span>
            </button>
          </div>
        </main>

        {/* Single Unified Right Panel: Sections (expandable tree starting with Current) & To Do */}
        {rightOpen && (
          <aside className="fg-comments-panel" aria-label="Sections and To Do">
            <div className="fg-right-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                className="fg-right-tab"
                aria-selected={rightTab === 'screens'}
                onClick={() => setRightTab('screens')}
              >
                # Sections ({visibleScreens.length})
              </button>
              <button
                type="button"
                role="tab"
                className="fg-right-tab"
                aria-selected={rightTab === 'comments'}
                onClick={() => setRightTab('comments')}
              >
                ☑ To Do ({openComments.length})
              </button>
            </div>

            {rightTab === 'screens' ? (
              <>
                <div className="fg-sidebar-head">
                  <input
                    type="search"
                    className="fg-search"
                    placeholder="Search screens…"
                    aria-label="Search screens"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />

                  {hasThemeVariants && (
                    <div className="fg-chip-row" role="group" aria-label="Theme filter">
                      {(['all', 'light', 'dark'] as ThemeFilter[]).map((tf) => (
                        <button
                          key={tf}
                          type="button"
                          className="fg-chip"
                          aria-pressed={themeFilter === tf}
                          onClick={() => setThemeFilter(tf)}
                        >
                          {tf === 'all' ? 'Light + Dark' : tf === 'light' ? '☀ Light' : '☾ Dark'}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Fully Expandable / Collapsible Tree: Current -> Member/Admin -> Features -> Screens */}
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
                    const currentCollapsed = Boolean(collapsedNodes['current']);

                    const renderScreenLeaf = (s: BoardScreen) => {
                      const pinCount = openComments.filter((c) => c.screenId === s.id).length;
                      const isSel = selectedScreenId === s.id;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          className={`fg-layer-item${isSel ? ' selected' : ''}`}
                          onClick={() => {
                            if (!frameMap.has(s.id)) setActiveTab('all');
                            setTimeout(() => focusFrame(s.id), 0);
                          }}
                        >
                          <span className="fg-layer-name">
                            <span className="fg-frame-glyph">#</span>
                            <span>{s.name}</span>
                          </span>
                          <span className="fg-layer-badges">
                            {updatedIds.has(s.id) && <span className="fg-pill fg-pill-green">●</span>}
                            {pinCount > 0 && <span className="fg-pin-dot-count">{pinCount}</span>}
                          </span>
                        </button>
                      );
                    };

                    const renderFeatureBranch = (f: ProjectFeatureDef, screensInFeature: BoardScreen[]) => {
                      if (screensInFeature.length === 0) return null;
                      const fKey = `feature:${f.id}`;
                      const isCollapsed = Boolean(collapsedNodes[fKey]);
                      return (
                        <div key={fKey} className="fg-tree-branch">
                          <div className="fg-tree-row">
                            <button
                              type="button"
                              className="fg-tree-toggle"
                              aria-label={isCollapsed ? `Expand ${f.label}` : `Collapse ${f.label}`}
                              onClick={() => toggleCollapse(fKey)}
                            >
                              {isCollapsed ? '▸' : '▾'}
                            </button>
                            <button
                              type="button"
                              className={`fg-tree-node${activeTab === fKey ? ' active' : ''}`}
                              onClick={() => setActiveTab(activeTab === fKey ? 'all' : fKey)}
                            >
                              <span className="fg-tree-node-left">
                                <span className="fg-ftab-dot" style={{ background: f.color }} />
                                <span>{f.label}</span>
                              </span>
                              <span className="fg-tree-count">{screensInFeature.length}</span>
                            </button>
                          </div>
                          {!isCollapsed && (
                            <div className="fg-tree-children">
                              {screensInFeature.map(renderScreenLeaf)}
                            </div>
                          )}
                        </div>
                      );
                    };

                    return (
                      <div className="fg-tree-branch">
                        <div className="fg-tree-row">
                          <button
                            type="button"
                            className="fg-tree-toggle"
                            aria-label={currentCollapsed ? 'Expand Current' : 'Collapse Current'}
                            onClick={() => toggleCollapse('current')}
                          >
                            {currentCollapsed ? '▸' : '▾'}
                          </button>
                          <button
                            type="button"
                            className={`fg-tree-node${activeTab === 'all' ? ' active' : ''}`}
                            onClick={() => setActiveTab('all')}
                          >
                            <span className="fg-tree-node-left">
                              <span>Current</span>
                            </span>
                            <span className="fg-tree-count">{searchedScreens.length}</span>
                          </button>
                        </div>

                        {!currentCollapsed && (
                          <div className="fg-tree-children">
                            {showSeparateGroupTabs
                              ? groupsDef.map((g) => {
                                  const gScreens = searchedScreens.filter((s) => (s.group || s.app) === g.id);
                                  if (gScreens.length === 0) return null;
                                  const gKey = `group:${g.id}`;
                                  const gCollapsed = Boolean(collapsedNodes[gKey]);
                                  const gFeatures = featuresDef.filter((f) => f.group === g.id);

                                  return (
                                    <div key={gKey} className="fg-tree-branch">
                                      <div className="fg-tree-row">
                                        <button
                                          type="button"
                                          className="fg-tree-toggle"
                                          aria-label={gCollapsed ? `Expand ${g.label}` : `Collapse ${g.label}`}
                                          onClick={() => toggleCollapse(gKey)}
                                        >
                                          {gCollapsed ? '▸' : '▾'}
                                        </button>
                                        <button
                                          type="button"
                                          className={`fg-tree-node${activeTab === gKey ? ' active' : ''}`}
                                          onClick={() => setActiveTab(activeTab === gKey ? 'all' : gKey)}
                                        >
                                          <span className="fg-tree-node-left">
                                            <span className="fg-ftab-dot" style={{ background: g.color }} />
                                            <span>{g.label}</span>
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
                                            : gScreens.map(renderScreenLeaf)}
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
                        )}
                      </div>
                    );
                  })()}
                </div>
              </>
            ) : (
              <>
                <div className="fg-comments-head">
                  <div className="fg-comments-title-row">
                    <strong>To Do ({comments.length})</strong>
                    <button
                      type="button"
                      className="fg-btn fg-btn-primary fg-btn-sm"
                      onClick={() => setTool('comment')}
                    >
                      + Pin (C)
                    </button>
                  </div>
                  <div className="fg-chip-row" role="group" aria-label="To Do filter">
                    <button
                      type="button"
                      className="fg-chip"
                      aria-pressed={commentFilter === 'open'}
                      onClick={() => setCommentFilter('open')}
                    >
                      Open ({openComments.length})
                    </button>
                    <button
                      type="button"
                      className="fg-chip"
                      aria-pressed={commentFilter === 'resolved'}
                      onClick={() => setCommentFilter('resolved')}
                    >
                      Done ({comments.length - openComments.length})
                    </button>
                    <button
                      type="button"
                      className="fg-chip"
                      aria-pressed={commentFilter === 'all'}
                      onClick={() => setCommentFilter('all')}
                    >
                      All
                    </button>
                  </div>
                </div>

                <div className="fg-comments-list">
                  {filteredComments.length === 0 ? (
                    <div style={{ padding: 18, textAlign: 'center', color: 'var(--fg-text-muted)' }}>
                      <p style={{ margin: '0 0 6px' }}>No to-dos yet.</p>
                      <p style={{ margin: 0, fontSize: 11 }}>
                        Press <strong>C</strong> and click any spot on a screen to add a to-do pin.
                      </p>
                    </div>
                  ) : (
                    filteredComments.map((rec) => {
                      const st = statusPill(rec.status);
                      return (
                        <button
                          key={rec.id}
                          type="button"
                          className={`fg-comment-card${activePinId === rec.id ? ' active' : ''}`}
                          onClick={() => focusPin(rec)}
                        >
                          <div className="fg-comment-card-head">
                            <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
                              <span className="fg-pin-dot-count">
                                {rec.resolved ? '✓' : rec.pinNumber}
                              </span>
                              <span>{rec.screenName}</span>
                            </span>
                            <span className={st.cls}>{st.text}</span>
                          </div>
                          {rec.target?.component && (
                            <span className="fg-comp-pill">❖ {rec.target.component}</span>
                          )}
                          <div style={{ fontSize: 12, lineHeight: 1.4 }}>{rec.comment}</div>
                          <div className="fg-comment-card-foot">
                            <span>{rec.section || 'General'}</span>
                            <span>
                              {rec.pin
                                ? `${Math.round(rec.pin.xPct)}%, ${Math.round(rec.pin.yPct)}%`
                                : rec.capturedAt}
                            </span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>

                {openComments.length > 0 && (
                  <div className="fg-comments-footer">
                    <button
                      type="button"
                      className="fg-btn fg-btn-primary"
                      style={{ width: '100%' }}
                      onClick={() => void handleCopyAllOpen()}
                    >
                      Copy open to-dos ({openComments.length})
                    </button>
                  </div>
                )}
              </>
            )}
          </aside>
        )}
      </div>

      {toast && (
        <div role="status" aria-live="polite" className="fg-toast">
          {toast}
        </div>
      )}
    </div>
  );
}

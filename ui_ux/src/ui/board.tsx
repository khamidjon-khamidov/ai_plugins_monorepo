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
  type MultiProjectCatalog,
  type PinPosition,
  type ProjectGroupDef,
  type ProjectSummary,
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

interface CanvasFrameLayout {
  screen: BoardScreen;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface CanvasSectionLayout {
  group: ProjectGroupDef;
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
}

const ARTBOARD_DISPLAY_W = 390;
const ARTBOARD_GAP_X = 64;
const SECTION_PAD_X = 40;
const SECTION_PAD_TOP = 72;
const SECTION_PAD_BOTTOM = 40;
const SECTION_GAP_Y = 128;
const STATIC_COMMENTS_PREFIX = 'kk-figma-board-comments-v2:';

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
  if (status === 'queued') return { text: 'Navbatda', cls: 'fg-pill fg-pill-amber' };
  if (status === 'updated') return { text: 'Yangilandi', cls: 'fg-pill fg-pill-green' };
  return { text: 'Yuborildi', cls: 'fg-pill fg-pill-blue' };
}

function computeCanvasLayout(
  screens: BoardScreen[],
  groups: ProjectGroupDef[]
): { sections: CanvasSectionLayout[]; bounds: { minX: number; minY: number; maxX: number; maxY: number } } {
  const groupOrder: ProjectGroupDef[] = [];
  const knownIds = new Set<string>();
  for (const g of groups) {
    if (!knownIds.has(g.id)) {
      groupOrder.push(g);
      knownIds.add(g.id);
    }
  }
  for (const s of screens) {
    const gid = s.group || s.app || 'main';
    if (!knownIds.has(gid)) {
      groupOrder.push({ id: gid, label: gid, color: '#0d99ff' });
      knownIds.add(gid);
    }
  }

  const sections: CanvasSectionLayout[] = [];
  let cursorY = 64;
  let maxX = 400;

  for (const group of groupOrder) {
    const items = screens.filter((s) => (s.group || s.app || 'main') === group.id);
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

    const secW = cursorX - ARTBOARD_GAP_X + SECTION_PAD_X;
    const secH = SECTION_PAD_TOP + maxFrameH + SECTION_PAD_BOTTOM;
    sections.push({
      group,
      x: 60,
      y: cursorY,
      w: secW,
      h: secH,
      frames,
    });

    maxX = Math.max(maxX, 60 + secW);
    cursorY += secH + SECTION_GAP_Y;
  }

  return {
    sections,
    bounds: { minX: 40, minY: 20, maxX: maxX + 40, maxY: Math.max(cursorY, 500) },
  };
}

interface ArtboardImagesProps {
  projectId: string;
  screen: BoardScreen;
  version: 'current' | 'previous';
  staticMode: boolean;
  loadImage: (projectId: string, version: 'current' | 'previous', part: string, cacheBust: string) => Promise<string | null>;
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
              Yuklanmoqda…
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

export function DesignBoardApp() {
  const staticMode = useMemo(() => isStaticViewerMode(), []);
  const mcpAppRef = useRef<App | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const imageCacheRef = useRef<Map<string, string>>(new Map());
  const sendingRef = useRef(false);
  const queueRef = useRef<BoardCommentRecord[]>([]);
  const mtimeRef = useRef<number>(0);

  // Studio chrome state
  const [canvasTheme, setCanvasTheme] = useState<'dark' | 'light'>('dark');
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);

  // Project & data state
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('kashfiyotchim');
  const [manifest, setManifest] = useState<BoardManifest | null>(null);
  const [comments, setComments] = useState<BoardCommentRecord[]>([]);
  const [updatedIds, setUpdatedIds] = useState<Set<string>>(new Set());
  const [canMessage, setCanMessage] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState<string>('all');
  const [themeFilter, setThemeFilter] = useState<ThemeFilter>('all');
  const [commentFilter, setCommentFilter] = useState<CommentFilter>('open');

  // Figma canvas camera & interaction state
  const [camera, setCamera] = useState({ x: 30, y: 24, zoom: 0.56 });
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

  // Apply project state payload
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
              if (key.includes(`:${s.id}.`) || key.includes(`:${s.id}:`)) {
                imageCacheRef.current.delete(key);
              }
            }
          }
        }
      }
      setManifest(next);
    }
    if (Array.isArray(data.comments)) setComments(data.comments);
    if (Array.isArray(data.updatedScreenIds)) setUpdatedIds(new Set(data.updatedScreenIds));
  }, []);

  // Load a specific project (both static GitHub Pages & MCP App mode)
  const loadProject = useCallback(
    async (projectId: string, resetFilters = true) => {
      setActiveProjectId(projectId);
      setProjectMenuOpen(false);
      setDraftPin(null);
      setActivePinId(null);
      setSelectedScreenId(null);
      mtimeRef.current = 0;
      if (resetFilters) {
        setGroupFilter('all');
        setThemeFilter('all');
        setSearch('');
      }

      if (staticMode) {
        const base = getDataBase();
        setComments(loadStaticComments(projectId));
        try {
          const res = await fetch(`${base}/${encodeURIComponent(projectId)}/manifest.json?v=${Date.now()}`);
          if (res.ok) {
            const m = (await res.json()) as BoardManifest;
            setManifest(m);
          } else {
            setManifest(null);
          }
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

  // Lazy image loader for MCP App mode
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

  // Initial bootstrap (Static GitHub Pages OR MCP App)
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
          } else {
            // Legacy single-manifest fallback
            fetch(`${base}/manifest.json?v=${Date.now()}`)
              .then((r) => (r.ok ? r.json() : null))
              .then((m) => m && setManifest(m))
              .catch(() => {});
          }
        })
        .catch(() => {});
      return;
    }

    const app = new App({ name: 'Design Board', version: '2.0.0' }, {});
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

  // 3s mtime poll in live MCP mode for activeProjectId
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

  // Filtered screens & computed 2D Figma layout
  const allScreens = manifest?.screens || [];
  const hasThemeVariants = useMemo(
    () => allScreens.some((s) => s.theme === 'dark') && allScreens.some((s) => s.theme === 'light'),
    [allScreens]
  );

  const visibleScreens = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allScreens.filter((s) => {
      const gid = s.group || s.app || 'main';
      if (groupFilter !== 'all' && gid !== groupFilter) return false;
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
  }, [allScreens, groupFilter, themeFilter, search]);

  const groupsDef = useMemo(
    () => manifest?.groups || activeProject?.groups || [],
    [manifest, activeProject]
  );

  const layout = useMemo(
    () => computeCanvasLayout(visibleScreens, groupsDef),
    [visibleScreens, groupsDef]
  );

  const frameMap = useMemo(() => {
    const m = new Map<string, CanvasFrameLayout>();
    for (const sec of layout.sections) {
      for (const f of sec.frames) m.set(f.screen.id, f);
    }
    return m;
  }, [layout]);

  // Camera helpers: Zoom to Fit & Focus Frame / Pin
  const fitAll = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || layout.sections.length === 0) return;
    const vw = vp.clientWidth;
    const vh = vp.clientHeight;
    // Fit the first row nicely at a readable zoom (at least 0.35, up to 0.72)
    const firstSec = layout.sections[0];
    const targetW = Math.min(layout.bounds.maxX - layout.bounds.minX, Math.max(firstSec.w + 80, 1400));
    const targetH = Math.min(layout.bounds.maxY - layout.bounds.minY, Math.max(firstSec.h + 140, 1100));
    const z = Math.max(0.24, Math.min(0.68, Math.min((vw - 64) / targetW, (vh - 90) / targetH)));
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
        Math.max(0.45, Math.min(0.95, Math.min((vw - 140) / frame.w, (vh - 140) / Math.min(frame.h, 960))));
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

  // Auto-fit when switching project or first loading screens
  const lastFittedKeyRef = useRef<string>('');
  useEffect(() => {
    const key = `${activeProjectId}:${groupFilter}:${themeFilter}:${allScreens.length}`;
    if (layout.sections.length > 0 && lastFittedKeyRef.current !== key) {
      lastFittedKeyRef.current = key;
      fitAll();
    }
  }, [activeProjectId, groupFilter, themeFilter, allScreens.length, layout.sections.length, fitAll]);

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
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [fitAll, tool]);

  // Wheel pan + Cmd/Ctrl/pinch zoom centered at cursor (exact Figma feel!)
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

  // Pointer pan + wipe drag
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
      // Clicking bare canvas background deselects & closes popovers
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

  // Click on an artboard surface: either select OR drop a Figma comment pin at exact (x%, y%)!
  const handleArtboardClick = useCallback(
    (frame: CanvasFrameLayout, e: React.MouseEvent<HTMLDivElement>) => {
      if (spaceDown || tool === 'hand') return;
      if ((e.target as HTMLElement).closest('.fg-pin, .fg-wipe-handle')) return;

      setSelectedScreenId(frame.screen.id);
      if (tool === 'comment') {
        const rect = e.currentTarget.getBoundingClientRect();
        const xPct = Math.max(2, Math.min(98, ((e.clientX - rect.left) / rect.width) * 100));
        const yPct = Math.max(1, Math.min(99, ((e.clientY - rect.top) / rect.height) * 100));
        setActivePinId(null);
        setDraftCommentText('');
        setDraftSection('');
        setDraftPin({
          screen: frame.screen,
          pin: { xPct, yPct },
          worldX: frame.x + (xPct / 100) * frame.w,
          worldY: frame.y + (yPct / 100) * frame.h,
        });
      }
    },
    [spaceDown, tool]
  );

  // Sequential FIFO queue sender for live MCP App mode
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

  // Submit a dropped Figma pin comment
  const handleCreatePinComment = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!draftPin) return;
      const text = draftCommentText.trim();
      if (!text) return;

      const projectId = activeProjectId;
      const projectName = activeProject?.name || manifest?.projectName || projectId;
      const nextNum =
        comments.reduce((max, c) => Math.max(max, c.pinNumber || 0), 0) + 1;

      const messageText = formatBoardCommentMessage({
        projectId,
        projectName,
        screenName: draftPin.screen.name,
        screenId: draftPin.screen.id,
        section: draftSection || undefined,
        pin: draftPin.pin,
        comment: text,
        capturedAt: draftPin.screen.capturedAt,
        sourceCode: draftPin.screen.sourceCode,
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
      setTool('select');

      if (staticMode || !canMessage) {
        try {
          await navigator.clipboard.writeText(messageText);
          showToast(`Pin #${nextNum} qo‘yildi va prompt buferga nusxalandi`);
        } catch {
          showToast(`Pin #${nextNum} qo‘yildi`);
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
      showToast(`Pin #${nextNum} chatga yuborilmoqda…`);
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

  // Thread actions: resolve, delete, reply, copy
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
      showToast(nextResolved ? `Pin #${rec.pinNumber} hal qilindi` : `Pin #${rec.pinNumber} qayta ochildi`);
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
      showToast(`Pin #${rec.pinNumber} o‘chirildi`);
    },
    [staticMode, activeProjectId, activePinId, showToast]
  );

  const handleAddReply = useCallback(
    async (rec: BoardCommentRecord, e: React.FormEvent) => {
      e.preventDefault();
      const text = replyDraft.trim();
      if (!text) return;
      const reply = {
        id: `${Date.now()}`,
        author: 'You',
        text,
        createdAt: new Date().toISOString(),
      };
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
          arguments: {
            projectId: activeProjectId,
            ...(screenId ? { screenId } : { all: true }),
          },
        });
        const sc = res?.structuredContent as any;
        if (sc?.ok) {
          setManifest((prev) => {
            applyProjectPayload(sc, prev);
            return sc.manifest ?? prev;
          });
          showToast(screenId ? `${screenId} yangilandi` : `${activeProject?.name || activeProjectId} yangilandi`);
        } else {
          showToast(sc?.error || 'Yangilashda xatolik');
        }
      } catch (err: any) {
        showToast(err?.message || 'Yangilashda xatolik');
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

  // Convert a world point (wx, wy) into clamped viewport popover coordinates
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
    const popH = 260;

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
      showToast(`${openComments.length} ta ochiq izoh nusxalandi`);
    } catch {
      showToast('Nusxalab bo‘lmadi');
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
      {/* Top Figma Chrome Bar */}
      <header className="fg-topbar">
        <div className="fg-topbar-left">
          <button
            type="button"
            className={`fg-btn fg-btn-icon${leftOpen ? ' active' : ''}`}
            aria-label="Layers panel"
            title="Layers & Projects"
            onClick={() => setLeftOpen((v) => !v)}
          >
            ☰
          </button>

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
          {staticMode ? (
            <span className="fg-pill fg-pill-blue">Ochiq ko‘rish (kirishsiz)</span>
          ) : (
            <span className="fg-pill fg-pill-green">Jonli · 3s</span>
          )}
          {manifest?.updatedAtLocal && (
            <span className="fg-pill">{manifest.updatedAtLocal}</span>
          )}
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
            <button
              type="button"
              className="fg-zoom-pct"
              title="Fit canvas (0)"
              onClick={fitAll}
            >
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
            <button
              type="button"
              className="fg-btn"
              disabled={syncing}
              onClick={() => void handleSyncProject()}
            >
              {syncing ? '…' : '↻ Sync'}
            </button>
          )}

          <button
            type="button"
            className={`fg-btn${rightOpen ? ' active' : ''}`}
            onClick={() => setRightOpen((v) => !v)}
          >
            💬 {openComments.length}
          </button>
        </div>
      </header>

      {/* Main 3-Pane Workspace */}
      <div className="fg-workspace">
        {/* Left Figma Layers Sidebar */}
        {leftOpen && (
          <aside className="fg-sidebar" aria-label="Frames and layers">
            <div className="fg-sidebar-head">
              <input
                type="search"
                className="fg-search"
                placeholder="Frame qidirish…"
                aria-label="Frame qidirish"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />

              {groupsDef.length > 0 && (
                <div className="fg-chip-row" role="group" aria-label="Section filter">
                  <button
                    type="button"
                    className="fg-chip"
                    aria-pressed={groupFilter === 'all'}
                    onClick={() => setGroupFilter('all')}
                  >
                    Barchasi ({allScreens.length})
                  </button>
                  {groupsDef.map((g) => {
                    const cnt = allScreens.filter((s) => (s.group || s.app) === g.id).length;
                    if (cnt === 0) return null;
                    return (
                      <button
                        key={g.id}
                        type="button"
                        className="fg-chip"
                        aria-pressed={groupFilter === g.id}
                        onClick={() => setGroupFilter(g.id)}
                      >
                        {g.label} ({cnt})
                      </button>
                    );
                  })}
                </div>
              )}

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

            <div className="fg-layer-tree">
              {layout.sections.map((sec) => (
                <div key={sec.group.id}>
                  <div className="fg-layer-section-head">
                    <span>{sec.group.label}</span>
                    <span>{sec.frames.length}</span>
                  </div>
                  {sec.frames.map((frame) => {
                    const pinCount = openComments.filter((c) => c.screenId === frame.screen.id).length;
                    const isSel = selectedScreenId === frame.screen.id;
                    return (
                      <button
                        key={frame.screen.id}
                        type="button"
                        className={`fg-layer-item${isSel ? ' selected' : ''}`}
                        onClick={() => focusFrame(frame.screen.id)}
                      >
                        <span className="fg-layer-name">
                          <span className="fg-frame-glyph">#</span>
                          <span>{frame.screen.name}</span>
                        </span>
                        <span className="fg-layer-badges">
                          {updatedIds.has(frame.screen.id) && (
                            <span className="fg-pill fg-pill-green">●</span>
                          )}
                          {pinCount > 0 && <span className="fg-pin-dot-count">{pinCount}</span>}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </aside>
        )}

        {/* Center Infinite Figma Canvas */}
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
              Pin qo‘yish uchun istalgan ekranning kerakli nuqtasiga bosing · Esc = bekor qilish
            </div>
          )}

          {layout.sections.length === 0 ? (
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
                  {activeProject?.tagline || 'Bu loyiha uchun hali ekranlar qo‘shilmagan.'}
                </p>
                <p style={{ margin: 0, fontSize: 11.5, color: 'var(--fg-text-muted)' }}>
                  Loyihani ulash uchun <code>ui_ux/scripts/projects.json</code> ga capture/sync skriptini ulang va <code>ui_ux/scripts/publish-pages.sh</code> ni ishga tushiring.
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
              {layout.sections.map((sec) => (
                <div
                  key={sec.group.id}
                  className="fg-section-box"
                  style={{ left: sec.x, top: sec.y, width: sec.w, height: sec.h }}
                >
                  <div
                    className="fg-section-pill"
                    style={{ background: sec.group.color || '#0d99ff' }}
                  >
                    <span>{sec.group.label}</span>
                    <span style={{ opacity: 0.8, fontWeight: 500 }}>· {sec.frames.length}</span>
                  </div>
                </div>
              ))}

              {layout.sections.flatMap((sec) =>
                sec.frames.map((frame) => {
                  const s = frame.screen;
                  const isSel = selectedScreenId === s.id;
                  const isUpd = updatedIds.has(s.id);
                  const mode: CompareMode = compareMode[s.id] || 'current';
                  const split = wipePct[s.id] ?? 50;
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
                          {isUpd && <span className="fg-pill fg-pill-green">Yangilandi</span>}
                        </button>

                        <div className="fg-artboard-toolbar">
                          {s.hasPrevious && (
                            <>
                              <button
                                type="button"
                                aria-pressed={mode === 'current'}
                                onClick={() => setCompareMode((p) => ({ ...p, [s.id]: 'current' }))}
                              >
                                Keyin
                              </button>
                              <button
                                type="button"
                                aria-pressed={mode === 'previous'}
                                onClick={() => setCompareMode((p) => ({ ...p, [s.id]: 'previous' }))}
                              >
                                Oldin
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
                            title="Pin comment on this frame"
                            onClick={() => {
                              setTool('comment');
                              focusFrame(s.id, Math.max(camera.zoom, 0.72));
                            }}
                          >
                            + Izoh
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
                        onClick={(e) => handleArtboardClick(frame, e)}
                        onDoubleClick={() => tool === 'select' && focusFrame(s.id, 0.9)}
                      >
                        {mode === 'wipe' && s.hasPrevious ? (
                          <>
                            <ArtboardImages
                              projectId={activeProjectId}
                              screen={s}
                              version="current"
                              staticMode={staticMode}
                              loadImage={loadImage}
                            />
                            <div
                              className="fg-wipe-overlay"
                              style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
                            >
                              <ArtboardImages
                                projectId={activeProjectId}
                                screen={s}
                                version="previous"
                                staticMode={staticMode}
                                loadImage={loadImage}
                              />
                            </div>
                            <span className="fg-wipe-tag" style={{ left: 10 }}>Oldin</span>
                            <span className="fg-wipe-tag" style={{ right: 10 }}>Keyin</span>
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
                          <ArtboardImages
                            projectId={activeProjectId}
                            screen={s}
                            version={mode === 'previous' && s.hasPrevious ? 'previous' : 'current'}
                            staticMode={staticMode}
                            loadImage={loadImage}
                          />
                        )}

                        {/* Rendered Figma Comment Pins on this Artboard */}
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

                        {/* Draft Pin currently being composed */}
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
                <button
                  type="button"
                  className="fg-btn fg-btn-sm"
                  onClick={() => setDraftPin(null)}
                >
                  ✕
                </button>
              </div>
              <div className="fg-popover-body">
                <select
                  className="fg-select"
                  aria-label="Bo‘lim (Qayer)"
                  value={draftSection}
                  onChange={(e) => setDraftSection(e.target.value)}
                >
                  <option value="">Qayer (bo‘lim, ixtiyoriy)…</option>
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
                  placeholder="Izoh yozing… (Enter = Yuborish)"
                  value={draftCommentText}
                  onChange={(e) => setDraftCommentText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleCreatePinComment(e);
                    }
                  }}
                />

                {draftPin.screen.sourceCode && (
                  <div style={{ fontSize: 10.5, color: 'var(--fg-text-muted)', fontFamily: 'var(--fg-mono)' }}>
                    {draftPin.screen.sourceCode}
                  </div>
                )}

                <div className="fg-popover-foot">
                  <span className="fg-popover-coords">
                    {staticMode ? 'Buferga nusxalanadi' : 'Chatga yuboriladi'}
                  </span>
                  <button
                    type="submit"
                    className="fg-btn fg-btn-primary"
                    disabled={!draftCommentText.trim()}
                  >
                    ↑ Yuborish
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Floating Figma Comment Thread Popover */}
          {activePinRecord && popoverPosition && !draftPin && (
            <div
              className="fg-popover"
              style={{ left: popoverPosition.left, top: popoverPosition.top }}
            >
              <div className="fg-popover-head">
                <div className="fg-popover-title">
                  <span className="fg-pin-dot-count">{activePinRecord.pinNumber}</span>
                  <span>{activePinRecord.screenName}</span>
                </div>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    type="button"
                    className="fg-btn fg-btn-sm"
                    title={activePinRecord.resolved ? 'Qayta ochish' : 'Hal qilindi'}
                    onClick={() => void handleToggleResolve(activePinRecord)}
                  >
                    {activePinRecord.resolved ? '↺' : '✓'}
                  </button>
                  <button
                    type="button"
                    className="fg-btn fg-btn-sm"
                    title="Promptni nusxalash"
                    onClick={async () => {
                      await navigator.clipboard.writeText(activePinRecord.messageText);
                      showToast('Prompt nusxalandi');
                    }}
                  >
                    ⧉
                  </button>
                  <button
                    type="button"
                    className="fg-btn fg-btn-sm"
                    title="O‘chirish"
                    onClick={() => void handleDeleteComment(activePinRecord)}
                  >
                    🗑
                  </button>
                  <button
                    type="button"
                    className="fg-btn fg-btn-sm"
                    onClick={() => setActivePinId(null)}
                  >
                    ✕
                  </button>
                </div>
              </div>

              <div className="fg-popover-body">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span className="fg-pill">
                    {activePinRecord.section || 'Umumiy'}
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

                <form
                  className="fg-reply-row"
                  onSubmit={(e) => void handleAddReply(activePinRecord, e)}
                >
                  <input
                    type="text"
                    className="fg-search"
                    placeholder="Javob yozish…"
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
              💬 Comment <span className="fg-kbd">C</span>
            </button>
            <span className="fg-dock-sep" />
            <button type="button" className="fg-tool-btn" onClick={fitAll}>
              ⊞ Fit <span className="fg-kbd">0</span>
            </button>
          </div>
        </main>

        {/* Right Figma Comments Panel */}
        {rightOpen && (
          <aside className="fg-comments-panel" aria-label="Comments">
            <div className="fg-comments-head">
              <div className="fg-comments-title-row">
                <strong>Izohlar ({comments.length})</strong>
                <button
                  type="button"
                  className="fg-btn fg-btn-primary fg-btn-sm"
                  onClick={() => setTool('comment')}
                >
                  + Pin (C)
                </button>
              </div>
              <div className="fg-chip-row" role="group" aria-label="Comment filter">
                <button
                  type="button"
                  className="fg-chip"
                  aria-pressed={commentFilter === 'open'}
                  onClick={() => setCommentFilter('open')}
                >
                  Ochiq ({openComments.length})
                </button>
                <button
                  type="button"
                  className="fg-chip"
                  aria-pressed={commentFilter === 'resolved'}
                  onClick={() => setCommentFilter('resolved')}
                >
                  Hal ({comments.length - openComments.length})
                </button>
                <button
                  type="button"
                  className="fg-chip"
                  aria-pressed={commentFilter === 'all'}
                  onClick={() => setCommentFilter('all')}
                >
                  Barchasi
                </button>
              </div>
            </div>

            <div className="fg-comments-list">
              {filteredComments.length === 0 ? (
                <div style={{ padding: 18, textAlign: 'center', color: 'var(--fg-text-muted)' }}>
                  <p style={{ margin: '0 0 6px' }}>Izohlar hali yo‘q.</p>
                  <p style={{ margin: 0, fontSize: 11 }}>
                    <strong>C</strong> tugmasini bosing va istalgan ekran ustida pin qo‘ying.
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
                      <div style={{ fontSize: 12, lineHeight: 1.4 }}>{rec.comment}</div>
                      <div className="fg-comment-card-foot">
                        <span>{rec.section || 'Umumiy'}</span>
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
                  Ochiq izohlarni nusxalash ({openComments.length})
                </button>
              </div>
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

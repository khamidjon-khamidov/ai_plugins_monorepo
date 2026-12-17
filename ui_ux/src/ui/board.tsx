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
} from '../shared/types.js';

declare global {
  interface Window {
    __DESIGN_BOARD_STATIC__?: boolean;
    __DESIGN_BOARD_DATA_BASE__?: string;
  }
}

type AppFilter = 'all' | 'member' | 'admin';
type CompareMode = 'current' | 'previous' | 'split';

const STATIC_COMMENTS_STORAGE_KEY = 'kk-design-board-static-comments-v1';

function isStaticViewerMode(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.__DESIGN_BOARD_STATIC__) return true;
  // Running top-level in a browser (e.g. GitHub Pages or local HTML open) instead of inside an MCP host iframe
  return window.parent === window;
}

function getDataBase(): string {
  return (window.__DESIGN_BOARD_DATA_BASE__ || './board-data').replace(/\/$/, '');
}

function loadLocalComments(): BoardCommentRecord[] {
  try {
    const raw = localStorage.getItem(STATIC_COMMENTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalComments(items: BoardCommentRecord[]): void {
  try {
    localStorage.setItem(STATIC_COMMENTS_STORAGE_KEY, JSON.stringify(items.slice(-200)));
  } catch {}
}

function statusLabel(status: BoardCommentRecord['status']): { text: string; cls: string } {
  if (status === 'queued') return { text: 'Navbatda', cls: 'db-badge db-badge-warn' };
  if (status === 'updated') return { text: 'Yangilandi', cls: 'db-badge db-badge-success' };
  return { text: 'Yuborildi', cls: 'db-badge db-badge-accent' };
}

interface ScreenPartsViewProps {
  screen: BoardScreen;
  version: 'current' | 'previous';
  staticMode: boolean;
  loadImage: (version: 'current' | 'previous', part: string, cacheBust: string) => Promise<string | null>;
  cacheBust: string;
}

function ScreenPartsView({
  screen,
  version,
  staticMode,
  loadImage,
  cacheBust,
}: ScreenPartsViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);

  const parts = version === 'previous' ? (screen.previousParts || screen.parts) : screen.parts;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { rootMargin: '320px 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || staticMode) return;
    let cancelled = false;
    setLoading(true);

    (async () => {
      const next: Record<string, string> = {};
      for (const part of parts) {
        const dataUrl = await loadImage(version, part, cacheBust);
        if (cancelled) return;
        if (dataUrl) next[part] = dataUrl;
      }
      if (!cancelled) {
        setUrls(next);
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [visible, staticMode, version, parts.join('|'), cacheBust, loadImage]);

  const base = getDataBase();

  return (
    <div ref={containerRef}>
      {parts.map((part, idx) => {
        const src = staticMode
          ? `${base}/${version}/${encodeURIComponent(part)}?v=${encodeURIComponent(cacheBust)}`
          : urls[part];
        if (!src) {
          return (
            <div key={part} className="db-img-placeholder">
              {loading || !visible ? 'Rasm yuklanmoqda…' : `Rasm topilmadi (${part})`}
            </div>
          );
        }
        return (
          <img
            key={`${part}-${cacheBust}`}
            src={src}
            alt={`${screen.name} (${version === 'previous' ? 'Oldin' : 'Keyin'}${parts.length > 1 ? `, ${idx + 1}-qism` : ''})`}
            width={screen.width || 390}
            height={Math.min(screen.height || 844, 4096)}
            loading="lazy"
            className="db-screen-img"
          />
        );
      })}
    </div>
  );
}

export function DesignBoardApp() {
  const staticMode = useMemo(() => isStaticViewerMode(), []);
  const mcpAppRef = useRef<App | null>(null);
  const imageCacheRef = useRef<Map<string, string>>(new Map());
  const sendingRef = useRef(false);
  const queueRef = useRef<BoardCommentRecord[]>([]);
  const mtimeRef = useRef<number>(0);

  const [connected, setConnected] = useState(staticMode);
  const [canMessage, setCanMessage] = useState(false);
  const [manifest, setManifest] = useState<BoardManifest | null>(null);
  const [comments, setComments] = useState<BoardCommentRecord[]>(() =>
    staticMode ? loadLocalComments() : []
  );
  const [updatedIds, setUpdatedIds] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<AppFilter>('all');
  const [search, setSearch] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [selectedSection, setSelectedSection] = useState<Record<string, string>>({});
  const [compareMode, setCompareMode] = useState<Record<string, CompareMode>>({});
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});
  const [capturingIds, setCapturingIds] = useState<Set<string>>(new Set());
  const [capturingAll, setCapturingAll] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ screen: BoardScreen; version: 'current' | 'previous' } | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2600);
  }, []);

  // Apply theme from system or host
  const applyStatePayload = useCallback((data: any, prevManifest: BoardManifest | null) => {
    if (!data) return;
    if (typeof data.manifestMtimeMs === 'number') {
      mtimeRef.current = data.manifestMtimeMs;
    }
    if (data.manifest) {
      const nextManifest = data.manifest as BoardManifest;
      // Clear cached PNGs ONLY for screens whose capturedAt actually changed
      if (prevManifest) {
        const oldById = new Map(prevManifest.screens.map((s) => [s.id, s.capturedAt]));
        for (const s of nextManifest.screens) {
          if (oldById.get(s.id) && oldById.get(s.id) !== s.capturedAt) {
            for (const key of [...imageCacheRef.current.keys()]) {
              if (key.includes(`:${s.id}.`) || key.includes(`:${s.id}:`)) {
                imageCacheRef.current.delete(key);
              }
            }
          }
        }
      }
      setManifest(nextManifest);
    }
    if (Array.isArray(data.comments)) {
      setComments(data.comments);
    }
    if (Array.isArray(data.updatedScreenIds)) {
      setUpdatedIds(new Set(data.updatedScreenIds));
    }
    if (data.initialFilter && ['all', 'member', 'admin'].includes(data.initialFilter)) {
      setFilter(data.initialFilter);
    }
  }, []);

  // Lazy image loader for MCP App mode
  const loadImage = useCallback(
    async (version: 'current' | 'previous', part: string, cacheBust: string): Promise<string | null> => {
      const cacheKey = `${version}:${part}:${cacheBust}`;
      const hit = imageCacheRef.current.get(cacheKey);
      if (hit) return hit;
      const app = mcpAppRef.current;
      if (!app) return null;
      try {
        const res = await app.callServerTool({
          name: 'app_get_screen_image',
          arguments: { version, part },
        });
        const sc = res?.structuredContent as { dataUrl?: string } | undefined;
        if (sc?.dataUrl) {
          imageCacheRef.current.set(cacheKey, sc.dataUrl);
          return sc.dataUrl;
        }
      } catch (err) {
        console.error('Failed to load screen image', part, err);
      }
      return null;
    },
    []
  );

  // Initialize Static (GitHub Pages) OR MCP App runtime
  useEffect(() => {
    if (staticMode) {
      const base = getDataBase();
      fetch(`${base}/manifest.json?v=${Date.now()}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((m) => {
          if (m) setManifest(m);
        })
        .catch(() => {});
      return;
    }

    const app = new App({ name: 'Design Board', version: '1.0.0' }, {});
    mcpAppRef.current = app;

    app.ontoolresult = (result: any) => {
      const sc = result?.structuredContent;
      if (sc) {
        setManifest((prev) => {
          applyStatePayload(sc, prev);
          return sc.manifest ?? prev;
        });
      }
    };

    app.onhostcontextchanged = (ctx: any) => {
      if (ctx?.theme) {
        applyDocumentTheme(ctx.theme);
        document.documentElement.dataset.theme = ctx.theme;
      }
      if (ctx?.styles?.variables) {
        applyHostStyleVariables(ctx.styles.variables);
      }
    };

    let pollTimer: number | null = null;

    app
      .connect()
      .then(async () => {
        setConnected(true);
        const ctx = app.getHostContext() as any;
        if (ctx?.theme) {
          applyDocumentTheme(ctx.theme);
          document.documentElement.dataset.theme = ctx.theme;
        }
        if (ctx?.styles?.variables) {
          applyHostStyleVariables(ctx.styles.variables);
        }
        const caps = app.getHostCapabilities() as any;
        setCanMessage(Boolean(caps?.message));

        // Initial load
        try {
          const initial = await app.callServerTool({
            name: 'app_get_board_state',
            arguments: { force: true },
          });
          setManifest((prev) => {
            applyStatePayload(initial?.structuredContent, prev);
            return (initial?.structuredContent as any)?.manifest ?? prev;
          });
        } catch {}

        // Poll manifest.json mtime every 3 seconds (spec requirement)
        pollTimer = window.setInterval(async () => {
          try {
            const res = await app.callServerTool({
              name: 'app_get_board_state',
              arguments: { knownMtimeMs: mtimeRef.current },
            });
            const sc = res?.structuredContent as any;
            if (sc && !sc.unchanged) {
              setManifest((prev) => {
                applyStatePayload(sc, prev);
                return sc.manifest ?? prev;
              });
            }
          } catch {}
        }, 3000);
      })
      .catch((err) => {
        console.error('MCP App connect failed:', err);
      });

    return () => {
      if (pollTimer !== null) window.clearInterval(pollTimer);
    };
  }, [staticMode, applyStatePayload]);

  // Open / close native <dialog> lightbox
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (lightbox && !dialog.open) {
      dialog.showModal();
    } else if (!lightbox && dialog.open) {
      dialog.close();
    }
  }, [lightbox]);

  // Sequential FIFO queue drainer for chat messages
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
            name: 'app_update_comment_status',
            arguments: { id: next.id, status: 'sent' },
          });
        } catch (err) {
          console.error('sendMessage failed, keeping comment queued:', err);
          // Re-queue at front and retry on next trigger
          queueRef.current.unshift(next);
          break;
        }
      }
    } finally {
      sendingRef.current = false;
    }
  }, [canMessage]);

  const handleSubmitComment = useCallback(
    async (screen: BoardScreen, e: React.FormEvent) => {
      e.preventDefault();
      const text = (drafts[screen.id] || '').trim();
      if (!text) return;

      const section = selectedSection[screen.id] || '';
      const messageText = formatBoardCommentMessage({
        screenName: screen.name,
        screenId: screen.id,
        section: section || undefined,
        comment: text,
        capturedAt: screen.capturedAt,
      });

      const record: BoardCommentRecord = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        screenId: screen.id,
        screenName: screen.name,
        section: section || undefined,
        comment: text,
        capturedAt: screen.capturedAt,
        messageText,
        status: staticMode || !canMessage ? 'queued' : 'queued',
        createdAt: new Date().toISOString(),
      };

      setDrafts((prev) => ({ ...prev, [screen.id]: '' }));
      setComments((prev) => {
        const next = [...prev, record];
        if (staticMode) saveLocalComments(next);
        return next;
      });

      if (staticMode || !canMessage) {
        try {
          await navigator.clipboard.writeText(messageText);
          showToast('Izoh navbatga qo‘shildi va buferga nusxalandi');
        } catch {
          showToast('Izoh navbatga qo‘shildi');
        }
        return;
      }

      const app = mcpAppRef.current;
      if (app) {
        try {
          await app.callServerTool({
            name: 'app_save_comment',
            arguments: { record },
          });
        } catch {}
      }
      queueRef.current.push(record);
      showToast('Chatga yuborilmoqda…');
      void drainQueue();
    },
    [drafts, selectedSection, staticMode, canMessage, drainQueue, showToast]
  );

  const handleRecapture = useCallback(
    async (screenId?: string) => {
      if (staticMode) return;
      const app = mcpAppRef.current;
      if (!app) return;

      if (screenId) {
        setCapturingIds((prev) => new Set(prev).add(screenId));
      } else {
        setCapturingAll(true);
      }
      try {
        const res = await app.callServerTool({
          name: 'capture_screens',
          arguments: screenId ? { screenId } : { all: true },
        });
        const sc = res?.structuredContent as any;
        if (sc?.ok && sc.manifest) {
          setManifest((prev) => {
            applyStatePayload(sc, prev);
            return sc.manifest;
          });
          showToast(screenId ? `${screenId} yangilandi` : 'Barcha ekranlar yangilandi');
        } else {
          showToast(sc?.error || 'Suratga olishda xatolik');
        }
      } catch (err: any) {
        showToast(err?.message || 'Suratga olishda xatolik');
      } finally {
        if (screenId) {
          setCapturingIds((prev) => {
            const next = new Set(prev);
            next.delete(screenId);
            return next;
          });
        } else {
          setCapturingAll(false);
        }
      }
    },
    [staticMode, applyStatePayload, showToast]
  );

  const handleCopyAllPrompts = useCallback(async () => {
    if (comments.length === 0) return;
    const bundle = comments.map((c) => c.messageText).join('\n\n---\n\n');
    try {
      await navigator.clipboard.writeText(bundle);
      showToast(`${comments.length} ta izoh buferga nusxalandi`);
    } catch {
      showToast('Buferga nusxalab bo‘lmadi');
    }
  }, [comments, showToast]);

  const handleClearStaticComments = useCallback(() => {
    setComments([]);
    if (staticMode) saveLocalComments([]);
    showToast('Izohlar tozalandi');
  }, [staticMode, showToast]);

  const screens = manifest?.screens || [];
  const memberScreens = useMemo(() => screens.filter((s) => s.app === 'member'), [screens]);
  const adminScreens = useMemo(() => screens.filter((s) => s.app === 'admin'), [screens]);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matches = (s: BoardScreen) =>
      !q ||
      s.name.toLowerCase().includes(q) ||
      s.id.toLowerCase().includes(q) ||
      s.path.toLowerCase().includes(q) ||
      s.sections.some((sec) => sec.toLowerCase().includes(q));

    const groups: Array<{ key: 'member' | 'admin'; title: string; items: BoardScreen[] }> = [];
    if (filter === 'all' || filter === 'member') {
      const items = memberScreens.filter(matches);
      if (items.length > 0 || filter === 'member') {
        groups.push({ key: 'member', title: 'Member (A’zo ilovasi)', items });
      }
    }
    if (filter === 'all' || filter === 'admin') {
      const items = adminScreens.filter(matches);
      if (items.length > 0 || filter === 'admin') {
        groups.push({ key: 'admin', title: 'Admin (Boshqaruv ilovasi)', items });
      }
    }
    return groups;
  }, [filter, search, memberScreens, adminScreens]);

  const queuedCount = comments.filter((c) => c.status === 'queued').length;

  return (
    <div className="db-shell">
      <header className="db-header">
        <div className="db-header-top">
          <div className="db-brand">
            <span className="db-brand-icon" aria-hidden="true">K</span>
            <div>
              <h1 className="db-title">Kashfiyotchim Design Board</h1>
              <div className="db-subtitle">
                {manifest
                  ? `${screens.length} ekran · Yangilangan: ${manifest.updatedAtLocal}`
                  : connected
                    ? 'Hali suratga olinmagan'
                    : 'Ulanmoqda…'}
              </div>
            </div>
          </div>

          <div className="db-actions">
            {staticMode ? (
              <span className="db-badge db-badge-accent">Tashqi ko‘rinish (kirishsiz)</span>
            ) : (
              <span className="db-badge db-badge-success">Jonli panel · 3s</span>
            )}
            {queuedCount > 0 && (
              <span className="db-badge db-badge-warn">Navbatda: {queuedCount}</span>
            )}
            {!staticMode && (
              <button
                type="button"
                className="db-btn db-btn-primary"
                disabled={capturingAll}
                onClick={() => void handleRecapture()}
              >
                {capturingAll ? 'Suratga olinmoqda…' : '↻ Barchasini yangilash'}
              </button>
            )}
            {comments.length > 0 && (
              <button type="button" className="db-btn" onClick={() => void handleCopyAllPrompts()}>
                Izohlarni nusxalash ({comments.length})
              </button>
            )}
          </div>
        </div>

        <div className="db-nav-row">
          <nav aria-label="Ilova filtri">
            <div className="db-tablist" role="tablist">
              <button
                type="button"
                role="tab"
                className="db-tab"
                aria-selected={filter === 'all'}
                onClick={() => setFilter('all')}
              >
                Barchasi <span className="db-tab-count">{screens.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                className="db-tab"
                aria-selected={filter === 'member'}
                onClick={() => setFilter('member')}
              >
                Member <span className="db-tab-count">{memberScreens.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                className="db-tab"
                aria-selected={filter === 'admin'}
                onClick={() => setFilter('admin')}
              >
                Admin <span className="db-tab-count">{adminScreens.length}</span>
              </button>
            </div>
          </nav>

          <search className="db-search-wrap">
            <input
              type="search"
              className="db-search-input"
              aria-label="Ekranlarni qidirish"
              placeholder="Qidirish (nom, id, bo‘lim)…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </search>
        </div>
      </header>

      <main className="db-main">
        {staticMode && (
          <div className="db-banner">
            <div>
              <strong>Ochiq ko‘rish rejimi:</strong> har bir ekran ostida izoh yozib <strong>Yuborish</strong> tugmasini bosing — tayyor <code>[Design board]</code> xabari buferga nusxalanadi va pastdagi ro‘yxatga yig‘iladi.
            </div>
            {comments.length > 0 && (
              <div className="db-actions">
                <button type="button" className="db-btn db-btn-primary db-btn-sm" onClick={() => void handleCopyAllPrompts()}>
                  Hammasini nusxalash
                </button>
                <button type="button" className="db-btn db-btn-sm" onClick={handleClearStaticComments}>
                  Tozalash
                </button>
              </div>
            )}
          </div>
        )}

        {screens.length === 0 ? (
          <div className="db-empty">
            <p><strong>Ekranlar hali suratga olinmagan.</strong></p>
            <p>
              <code>kashfiyotchim/scripts/design-board/capture.sh --all</code> buyrug‘ini ishga tushiring
              {!staticMode && ' yoki yuqoridagi «Barchasini yangilash» tugmasini bosing'}.
            </p>
          </div>
        ) : (
          filteredGroups.map((group) => (
            <section key={group.key} className="db-group" aria-labelledby={`group-${group.key}`}>
              <div className="db-group-head">
                <h2 id={`group-${group.key}`} className="db-group-title">
                  <span>{group.title}</span>
                  <span className="db-badge">{group.items.length} ekran</span>
                </h2>
              </div>

              {group.items.length === 0 ? (
                <div className="db-empty">Qidiruv bo‘yicha ekran topilmadi.</div>
              ) : (
                <div className="db-grid">
                  {group.items.map((screen) => {
                    const isUpdated = updatedIds.has(screen.id);
                    const mode: CompareMode =
                      compareMode[screen.id] || 'current';
                    const isExpanded = Boolean(expandedCards[screen.id]);
                    const isCapturing = capturingIds.has(screen.id);
                    const screenComments = comments.filter((c) => c.screenId === screen.id);
                    const sectionOptions =
                      screen.sections.length > 0
                        ? screen.sections
                        : screen.detectedSections || [];

                    return (
                      <article
                        key={screen.id}
                        className={`db-card${isUpdated ? ' db-card-updated' : ''}`}
                      >
                        <div className="db-card-head">
                          <div className="db-card-meta">
                            <h3 className="db-card-title">
                              <span>{screen.name}</span>
                              {isUpdated && (
                                <span className="db-badge db-badge-success">Yangilandi</span>
                              )}
                            </h3>
                            <div className="db-card-sub">
                              <span>{screen.id}</span>
                              <span>·</span>
                              <span>{screen.capturedAt}</span>
                              <span>·</span>
                              <span>{screen.width}×{screen.height}</span>
                            </div>
                          </div>

                          <div className="db-card-tools">
                            <button
                              type="button"
                              className="db-btn db-btn-sm"
                              aria-label={`${screen.name} kattalashtirish`}
                              onClick={() =>
                                setLightbox({
                                  screen,
                                  version: mode === 'previous' && screen.hasPrevious ? 'previous' : 'current',
                                })
                              }
                            >
                              ⤢
                            </button>
                            {!staticMode && (
                              <button
                                type="button"
                                className="db-btn db-btn-sm"
                                disabled={isCapturing || capturingAll}
                                aria-label={`${screen.name} qayta suratga olish`}
                                onClick={() => void handleRecapture(screen.id)}
                              >
                                {isCapturing ? '…' : '↻'}
                              </button>
                            )}
                          </div>
                        </div>

                        {screen.hasPrevious && (
                          <div className="db-compare-bar">
                            <span>Taqqoslash:</span>
                            <div className="db-segmented" role="group" aria-label="Oldin va Keyin">
                              <button
                                type="button"
                                aria-pressed={mode === 'current'}
                                onClick={() =>
                                  setCompareMode((p) => ({ ...p, [screen.id]: 'current' }))
                                }
                              >
                                Keyin
                              </button>
                              <button
                                type="button"
                                aria-pressed={mode === 'previous'}
                                onClick={() =>
                                  setCompareMode((p) => ({ ...p, [screen.id]: 'previous' }))
                                }
                              >
                                Oldin
                              </button>
                              <button
                                type="button"
                                aria-pressed={mode === 'split'}
                                onClick={() =>
                                  setCompareMode((p) => ({ ...p, [screen.id]: 'split' }))
                                }
                              >
                                Yonma-yon
                              </button>
                            </div>
                          </div>
                        )}

                        <figure className="db-preview-wrap">
                          {mode === 'split' && screen.hasPrevious ? (
                            <div className="db-side-by-side">
                              <div className="db-side-col">
                                <span className="db-side-label">Oldin</span>
                                <div className={`db-phone-frame${isExpanded ? ' expanded' : ''}`}>
                                  <ScreenPartsView
                                    screen={screen}
                                    version="previous"
                                    staticMode={staticMode}
                                    loadImage={loadImage}
                                    cacheBust={screen.capturedAt}
                                  />
                                </div>
                              </div>
                              <div className="db-side-col">
                                <span className="db-side-label">Keyin</span>
                                <div className={`db-phone-frame${isExpanded ? ' expanded' : ''}`}>
                                  <ScreenPartsView
                                    screen={screen}
                                    version="current"
                                    staticMode={staticMode}
                                    loadImage={loadImage}
                                    cacheBust={screen.capturedAt}
                                  />
                                </div>
                              </div>
                            </div>
                          ) : (
                            <div className={`db-phone-frame${isExpanded ? ' expanded' : ''}`}>
                              <ScreenPartsView
                                screen={screen}
                                version={mode === 'previous' && screen.hasPrevious ? 'previous' : 'current'}
                                staticMode={staticMode}
                                loadImage={loadImage}
                                cacheBust={screen.capturedAt}
                              />
                            </div>
                          )}

                          <figcaption className="db-preview-foot">
                            <span>
                              {screen.path}
                              {screen.parts.length > 1 ? ` · ${screen.parts.length} qism` : ''}
                            </span>
                            {screen.height > 640 && (
                              <button
                                type="button"
                                className="db-btn db-btn-sm"
                                onClick={() =>
                                  setExpandedCards((p) => ({ ...p, [screen.id]: !isExpanded }))
                                }
                              >
                                {isExpanded ? 'Yig‘ish' : 'To‘liq ko‘rish'}
                              </button>
                            )}
                          </figcaption>
                        </figure>

                        <form
                          className="db-composer"
                          onSubmit={(e) => void handleSubmitComment(screen, e)}
                        >
                          <select
                            className="db-select"
                            aria-label={`${screen.name} qayer`}
                            value={selectedSection[screen.id] || ''}
                            onChange={(e) =>
                              setSelectedSection((p) => ({ ...p, [screen.id]: e.target.value }))
                            }
                          >
                            <option value="">Qayer (ixtiyoriy)…</option>
                            {sectionOptions.map((sec) => (
                              <option key={sec} value={sec}>
                                {sec}
                              </option>
                            ))}
                          </select>

                          <div className="db-composer-row">
                            <input
                              type="text"
                              className="db-input"
                              aria-label={`${screen.name} izoh`}
                              placeholder="Izoh…"
                              value={drafts[screen.id] || ''}
                              onChange={(e) =>
                                setDrafts((p) => ({ ...p, [screen.id]: e.target.value }))
                              }
                            />
                            <button
                              type="submit"
                              className="db-btn db-btn-primary"
                              disabled={!(drafts[screen.id] || '').trim()}
                            >
                              Yuborish
                            </button>
                          </div>

                          {screenComments.length > 0 && (
                            <ul className="db-comment-list">
                              {screenComments.slice(-4).map((c) => {
                                const badge = statusLabel(c.status);
                                return (
                                  <li key={c.id} className="db-comment-item">
                                    <div className="db-comment-top">
                                      <span className="db-comment-section">
                                        {c.section || 'Umumiy ekran'}
                                      </span>
                                      <span className={badge.cls}>{badge.text}</span>
                                    </div>
                                    <div>{c.comment}</div>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </form>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          ))
        )}
      </main>

      <dialog
        ref={dialogRef}
        className="db-dialog"
        aria-label={lightbox ? lightbox.screen.name : 'Ekran ko‘rinishi'}
        onCancel={() => setLightbox(null)}
        onClick={(e) => {
          if (e.target === dialogRef.current) setLightbox(null);
        }}
      >
        {lightbox && (
          <>
            <div className="db-dialog-head">
              <div>
                <strong>{lightbox.screen.name}</strong>{' '}
                <span className="db-subtitle">
                  ({lightbox.version === 'previous' ? 'Oldin' : 'Keyin'} · {lightbox.screen.capturedAt})
                </span>
              </div>
              <div className="db-actions">
                {lightbox.screen.hasPrevious && (
                  <button
                    type="button"
                    className="db-btn db-btn-sm"
                    onClick={() =>
                      setLightbox((cur) =>
                        cur
                          ? {
                              ...cur,
                              version: cur.version === 'current' ? 'previous' : 'current',
                            }
                          : null
                      )
                    }
                  >
                    {lightbox.version === 'current' ? 'Oldingi versiya' : 'Joriy versiya'}
                  </button>
                )}
                <button
                  type="button"
                  className="db-btn db-btn-sm"
                  onClick={() => setLightbox(null)}
                >
                  Yopish ✕
                </button>
              </div>
            </div>
            <div className="db-dialog-body">
              <div className="db-dialog-imgs">
                <ScreenPartsView
                  screen={lightbox.screen}
                  version={lightbox.version}
                  staticMode={staticMode}
                  loadImage={loadImage}
                  cacheBust={lightbox.screen.capturedAt}
                />
              </div>
            </div>
          </>
        )}
      </dialog>

      {toast && (
        <div role="status" aria-live="polite" className="db-toast">
          {toast}
        </div>
      )}
    </div>
  );
}

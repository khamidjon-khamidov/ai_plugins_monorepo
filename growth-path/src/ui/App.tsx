import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';
import type {
  GrowthPathPayload,
  PathStage,
  PathStep,
  StepStatus,
} from '../shared/types.js';

const CATEGORIES = ['Channel', 'Content', 'Lead Magnet', 'Growth', 'Cohort'];
const NEXT_STATUS: Record<StepStatus, StepStatus> = {
  todo: 'in_progress',
  in_progress: 'done',
  done: 'todo',
};

function fmtSubs(n: number): string {
  if (n >= 1000) {
    const k = n / 1000;
    return Number.isInteger(k) ? `${k}K` : `${k.toFixed(1)}K`;
  }
  return String(n);
}

function deriveStageState(stage: PathStage, firstIncompleteId: string | null) {
  const total = stage.steps.length;
  const done = stage.steps.filter((s) => s.status === 'done').length;
  const doing = stage.steps.filter((s) => s.status === 'in_progress').length;
  if (total > 0 && done === total) return 'completed' as const;
  if (doing > 0 || stage.id === firstIncompleteId) return 'active' as const;
  return 'upcoming' as const;
}

function categoryTone(cat?: string): string {
  switch ((cat || '').toLowerCase()) {
    case 'lead magnet':
      return 'cat-amber';
    case 'growth':
      return 'cat-teal';
    case 'content':
      return 'cat-blue';
    case 'cohort':
      return 'cat-purple';
    default:
      return 'cat-slate';
  }
}

export function GrowthPathApp() {
  const appRef = useRef<App | null>(null);
  const [payload, setPayload] = useState<GrowthPathPayload | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [filterMode, setFilterMode] = useState<'all' | 'active'>('all');
  const [canMessage, setCanMessage] = useState(false);
  const [canOpenLinks, setCanOpenLinks] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [editingSubs, setEditingSubs] = useState(false);
  const [subsInput, setSubsInput] = useState('');
  const [addingStageId, setAddingStageId] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [newNote, setNewNote] = useState('');
  const [newCategory, setNewCategory] = useState('Channel');

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 2200);
  }, []);

  const applyPayload = useCallback((next: GrowthPathPayload | undefined) => {
    if (!next || !next.data) return;
    setPayload(next);
    setExpandedIds((prev) => {
      if (prev.size > 0 && !next.focusStageId) return prev;
      const open = new Set<string>();
      if (next.focusStageId) {
        open.add(next.focusStageId);
      } else {
        const firstOpen = next.data.stages.find((s) =>
          s.steps.some((st) => st.status !== 'done')
        );
        if (firstOpen) open.add(firstOpen.id);
        else if (next.data.stages[0]) open.add(next.data.stages[0].id);
      }
      return open;
    });
  }, []);

  useEffect(() => {
    const app = new App({ name: 'Growth Path', version: '1.0.0' }, {});
    appRef.current = app;

    // Register handlers BEFORE connect() so nothing is missed.
    app.ontoolinput = () => {
      // Initial loading state already handled smoothly
    };
    app.ontoolresult = (result) => {
      const sc = result?.structuredContent as GrowthPathPayload | undefined;
      if (sc?.data) applyPayload(sc);
    };
    app.onhostcontextchanged = (ctx) => {
      if (ctx.theme) applyDocumentTheme(ctx.theme);
      if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    };

    let cancelled = false;
    (async () => {
      try {
        await app.connect();
        if (cancelled) return;
        const ctx = app.getHostContext();
        if (ctx?.theme) applyDocumentTheme(ctx.theme);
        if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
        const caps = app.getHostCapabilities();
        setCanMessage(Boolean(caps?.message));
        setCanOpenLinks(Boolean(caps?.openLinks));

        // Fetch fresh live state on mount (helps when opened directly or refreshed)
        if (caps?.serverTools) {
          const res = await app.callServerTool({
            name: 'app_get_state',
            arguments: {},
          });
          const sc = res?.structuredContent as GrowthPathPayload | undefined;
          if (!cancelled && sc?.data) applyPayload(sc);
        }
      } catch (err) {
        console.error('[growth-path] connect error:', err);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [applyPayload]);

  const callAppTool = useCallback(
    async (name: string, args: Record<string, unknown>, okMsg?: string) => {
      const app = appRef.current;
      if (!app) return;
      setSaving(true);
      try {
        const res = await app.callServerTool({ name, arguments: args });
        if (res?.isError) {
          showToast('Could not save change');
          return;
        }
        const sc = res?.structuredContent as GrowthPathPayload | undefined;
        if (sc?.data) setPayload(sc);
        if (okMsg) showToast(okMsg);
      } catch {
        showToast('Save failed — retry');
      } finally {
        setSaving(false);
      }
    },
    [showToast]
  );

  const handleCycleStatus = useCallback(
    (step: PathStep) => {
      const nextStatus = NEXT_STATUS[step.status];
      // Optimistic update for snappy 1-click feel
      setPayload((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          data: {
            ...prev.data,
            stages: prev.data.stages.map((st) => ({
              ...st,
              steps: st.steps.map((sp) =>
                sp.id === step.id ? { ...sp, status: nextStatus } : sp
              ),
            })),
          },
        };
      });
      const label =
        nextStatus === 'done'
          ? 'Marked done ✓'
          : nextStatus === 'in_progress'
            ? 'In progress'
            : 'Reset to todo';
      void callAppTool('app_update_step', { stepId: step.id, status: nextStatus }, label);
    },
    [callAppTool]
  );

  const handleSaveSubs = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const parsed = parseInt(subsInput.replace(/[^0-9]/g, ''), 10);
      if (!Number.isFinite(parsed) || parsed < 0) return;
      setEditingSubs(false);
      void callAppTool(
        'app_update_subs',
        { currentSubs: parsed },
        `Updated to ${parsed.toLocaleString('en-US')}`
      );
    },
    [callAppTool, subsInput]
  );

  const handleAddStep = useCallback(
    (e: React.FormEvent, stageId: string) => {
      e.preventDefault();
      if (!newTitle.trim()) return;
      const title = newTitle.trim();
      const note = newNote.trim();
      setNewTitle('');
      setNewNote('');
      setAddingStageId(null);
      void callAppTool(
        'app_add_step',
        { stageId, title, note: note || undefined, category: newCategory },
        'Step added'
      );
    },
    [callAppTool, newCategory, newNote, newTitle]
  );

  const handleRunWithAI = useCallback(
    async (stage: PathStage, step: PathStep) => {
      const app = appRef.current;
      if (!app || !canMessage) return;
      const text = `[Growth Path] Help me execute step "${step.id}" (${stage.badge} — ${stage.title}): ${step.title}`;
      try {
        await app.sendMessage({
          role: 'user',
          content: [{ type: 'text', text }],
        });
        showToast('Sent to chat');
      } catch {
        showToast('Could not send to chat');
      }
    },
    [canMessage, showToast]
  );

  const handleOpenExternal = useCallback(
    async (url: string) => {
      const app = appRef.current;
      if (!app) return;
      if (canOpenLinks) {
        try {
          await app.openLink({ url });
          return;
        } catch {
          // fallback below
        }
      }
      window.open(url, '_blank', 'noopener,noreferrer');
    },
    [canOpenLinks]
  );

  const handleOpenFile = useCallback(
    async (relFile: string) => {
      const app = appRef.current;
      if (!app || !payload) return;
      const channelRoot = payload.dataFilePath.replace(/\/strategy\/growth-path\.json$/, '');
      const fullPath = relFile.startsWith('/') ? relFile : `${channelRoot}/${relFile}`;
      if (!/\.[a-z0-9]+$/i.test(fullPath)) return;
      try {
        await app.request(
          {
            method: 'com.google.antigravity/toggle-aux-pane',
            params: { tabType: 'fileView', uri: `file://${fullPath}` },
          } as unknown as Parameters<App['request']>[0],
          z.object({ isError: z.boolean().optional() }).passthrough()
        );
      } catch {
        // Ignore gracefully on surfaces without fileView support
      }
    },
    [payload]
  );

  const stats = useMemo(() => {
    if (!payload) return null;
    const all = payload.data.stages.flatMap((s) => s.steps);
    const done = all.filter((s) => s.status === 'done').length;
    const doing = all.filter((s) => s.status === 'in_progress').length;
    const firstIncomplete =
      payload.data.stages.find((s) => s.steps.some((st) => st.status !== 'done'))?.id ?? null;
    const subsPct = Math.max(
      0,
      Math.min(
        100,
        Math.round(
          ((payload.data.currentSubs - payload.data.startSubs) /
            Math.max(1, payload.data.targetSubs - payload.data.startSubs)) *
            100
        )
      )
    );
    const stepsPct = all.length > 0 ? Math.round((done / all.length) * 100) : 0;
    return { total: all.length, done, doing, firstIncomplete, subsPct, stepsPct };
  }, [payload]);

  const toggleStage = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const expandAll = () => {
    if (!payload) return;
    setExpandedIds(new Set(payload.data.stages.map((s) => s.id)));
  };

  const collapseAll = () => setExpandedIds(new Set());

  if (!payload || !stats) {
    return (
      <div className="gp-shell gp-loading">
        <div className="gp-spinner" />
        <p>Loading Growth Path…</p>
      </div>
    );
  }

  const { data, posts } = payload;
  const visibleStages =
    filterMode === 'active'
      ? data.stages.filter((st) => {
          const state = deriveStageState(st, stats.firstIncomplete);
          return state === 'active' || state === 'upcoming';
        })
      : data.stages;

  return (
    <div className="gp-shell">
      {/* Compact Hero */}
      <header className="gp-hero">
        <div className="gp-hero-top">
          <div>
            <div className="gp-eyebrow">{data.channel} · 6-Month Roadmap</div>
            <h1 className="gp-title">{data.title}</h1>
          </div>
          <button
            type="button"
            className="gp-refresh-btn"
            title="Refresh live data"
            onClick={() => void callAppTool('app_get_state', {}, 'Refreshed')}
            disabled={saving}
          >
            ↻
          </button>
        </div>

        {/* Subscriber Progress */}
        <div className="gp-subs-card">
          <div className="gp-subs-row">
            {editingSubs ? (
              <form className="gp-subs-form" onSubmit={handleSaveSubs}>
                <input
                  type="number"
                  className="gp-subs-input"
                  value={subsInput}
                  onChange={(e) => setSubsInput(e.target.value)}
                  min={0}
                  autoFocus
                  aria-label="Current subscribers"
                />
                <button type="submit" className="gp-btn gp-btn-primary gp-btn-sm">
                  Save
                </button>
                <button
                  type="button"
                  className="gp-btn gp-btn-ghost gp-btn-sm"
                  onClick={() => setEditingSubs(false)}
                >
                  Cancel
                </button>
              </form>
            ) : (
              <button
                type="button"
                className="gp-subs-num-btn"
                title="Click to update live subscriber count"
                onClick={() => {
                  setSubsInput(String(data.currentSubs));
                  setEditingSubs(true);
                }}
              >
                <span className="gp-subs-current">
                  {data.currentSubs.toLocaleString('en-US')}
                </span>
                <span className="gp-subs-edit-hint">✎ edit</span>
              </button>
            )}
            <span className="gp-subs-target">
              Goal: {data.targetSubs.toLocaleString('en-US')}+
            </span>
          </div>
          <div className="gp-progress-track" aria-label="Subscriber progress">
            <div
              className="gp-progress-fill"
              style={{ width: `${Math.max(4, stats.subsPct)}%` }}
            />
          </div>
          <div className="gp-meta-pills">
            <span className="gp-pill gp-pill-green">
              ✓ {stats.done}/{stats.total} steps ({stats.stepsPct}%)
            </span>
            {stats.doing > 0 && (
              <span className="gp-pill gp-pill-amber">◐ {stats.doing} in progress</span>
            )}
            <span className="gp-pill gp-pill-slate">
              Posts: {posts.posted} posted · {posts.tested} tested · {posts.draft} draft
            </span>
          </div>
        </div>

        {/* Controls */}
        <div className="gp-toolbar">
          <div className="gp-segmented">
            <button
              type="button"
              className={filterMode === 'all' ? 'active' : ''}
              onClick={() => setFilterMode('all')}
            >
              All ({data.stages.length})
            </button>
            <button
              type="button"
              className={filterMode === 'active' ? 'active' : ''}
              onClick={() => setFilterMode('active')}
            >
              Remaining
            </button>
          </div>
          <div className="gp-toolbar-links">
            <button type="button" className="gp-link-btn" onClick={expandAll}>
              Expand all
            </button>
            <span className="gp-dot">·</span>
            <button type="button" className="gp-link-btn" onClick={collapseAll}>
              Collapse
            </button>
          </div>
        </div>
      </header>

      {/* Winding Vertical Milestone Path */}
      <main className="gp-path">
        {visibleStages.map((stage, idx) => {
          const state = deriveStageState(stage, stats.firstIncomplete);
          const doneCount = stage.steps.filter((s) => s.status === 'done').length;
          const pct = stage.steps.length ? Math.round((doneCount / stage.steps.length) * 100) : 0;
          const isOpen = expandedIds.has(stage.id);
          const isLast = idx === visibleStages.length - 1;
          const nextStage = visibleStages[idx + 1];
          const spineDone = state === 'completed' && nextStage;

          return (
            <section
              key={stage.id}
              className={`gp-stage gp-stage-${state} ${isOpen ? 'is-open' : ''}`}
            >
              {/* Left Milestone Spine */}
              <div className="gp-rail" aria-hidden="true">
                <div className={`gp-node gp-node-${state}`}>
                  {state === 'completed' ? '✓' : idx === 0 ? '★' : idx}
                </div>
                {!isLast && (
                  <div className={`gp-spine ${spineDone ? 'gp-spine-done' : ''}`} />
                )}
              </div>

              {/* Right Milestone Card */}
              <div className="gp-card">
                <button
                  type="button"
                  className="gp-card-header"
                  onClick={() => toggleStage(stage.id)}
                  aria-expanded={isOpen}
                >
                  <div className="gp-card-head-main">
                    <div className="gp-badges">
                      <span className={`gp-badge gp-badge-${state}`}>{stage.badge}</span>
                      <span className="gp-period">{stage.period}</span>
                      <span className="gp-subs-hop">
                        {fmtSubs(stage.subsFrom)} → {fmtSubs(stage.subsTo)}
                      </span>
                    </div>
                    <h2 className="gp-stage-title">{stage.title}</h2>
                    {stage.curriculum && (
                      <div className="gp-curriculum">{stage.curriculum}</div>
                    )}
                    <div className="gp-lever">⚡ {stage.lever}</div>
                  </div>
                  <div className="gp-card-head-side">
                    <span className="gp-step-count">
                      {doneCount}/{stage.steps.length}
                    </span>
                    <span className="gp-chevron">{isOpen ? '▾' : '▸'}</span>
                  </div>
                </button>

                {/* Thin completion bar */}
                <div className="gp-mini-bar">
                  <div
                    className={`gp-mini-fill gp-mini-fill-${state}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                {/* Expanded Actionable Steps */}
                {isOpen && (
                  <div className="gp-steps">
                    {stage.steps.map((step) => (
                      <div
                        key={step.id}
                        className={`gp-step gp-step-${step.status}`}
                      >
                        <button
                          type="button"
                          className={`gp-check gp-check-${step.status}`}
                          onClick={() => handleCycleStatus(step)}
                          title="Click to cycle: todo → in progress → done"
                          aria-label={`Mark "${step.title}" next status`}
                        >
                          {step.status === 'done'
                            ? '✓'
                            : step.status === 'in_progress'
                              ? '◐'
                              : ''}
                        </button>

                        <div className="gp-step-body">
                          <div className="gp-step-top">
                            <span className="gp-step-title">{step.title}</span>
                          </div>
                          {step.note && <p className="gp-step-note">{step.note}</p>}

                          <div className="gp-step-actions">
                            {step.category && (
                              <span className={`gp-cat ${categoryTone(step.category)}`}>
                                {step.category}
                              </span>
                            )}
                            {step.url && (
                              <button
                                type="button"
                                className="gp-chip-btn"
                                onClick={() => void handleOpenExternal(step.url!)}
                              >
                                Telegram ↗
                              </button>
                            )}
                            {step.file && /\.[a-z0-9]+$/i.test(step.file) && (
                              <button
                                type="button"
                                className="gp-chip-btn"
                                onClick={() => void handleOpenFile(step.file!)}
                                title={step.file}
                              >
                                File
                              </button>
                            )}
                            {canMessage && step.status !== 'done' && (
                              <button
                                type="button"
                                className="gp-chip-btn gp-chip-ai"
                                onClick={() => void handleRunWithAI(stage, step)}
                              >
                                Run with AI →
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}

                    {/* Inline Add Step */}
                    {addingStageId === stage.id ? (
                      <form
                        className="gp-add-form"
                        onSubmit={(e) => handleAddStep(e, stage.id)}
                      >
                        <input
                          type="text"
                          className="gp-input"
                          placeholder="Action step title…"
                          value={newTitle}
                          onChange={(e) => setNewTitle(e.target.value)}
                          autoFocus
                          required
                        />
                        <input
                          type="text"
                          className="gp-input"
                          placeholder="Short note (optional)"
                          value={newNote}
                          onChange={(e) => setNewNote(e.target.value)}
                        />
                        <div className="gp-add-row">
                          <select
                            className="gp-select"
                            value={newCategory}
                            onChange={(e) => setNewCategory(e.target.value)}
                          >
                            {CATEGORIES.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                          <div className="gp-add-btns">
                            <button
                              type="button"
                              className="gp-btn gp-btn-ghost gp-btn-sm"
                              onClick={() => setAddingStageId(null)}
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              className="gp-btn gp-btn-primary gp-btn-sm"
                            >
                              Add
                            </button>
                          </div>
                        </div>
                      </form>
                    ) : (
                      <button
                        type="button"
                        className="gp-add-trigger"
                        onClick={() => {
                          setAddingStageId(stage.id);
                          setNewTitle('');
                          setNewNote('');
                        }}
                      >
                        + Add step
                      </button>
                    )}
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </main>

      {/* Subtle Finish Flag */}
      <footer className="gp-finish">
        <span className="gp-finish-star">★</span>
        <span>Target: 10,000+ subscribers · June 2027</span>
      </footer>

      {toast && <div className="gp-toast">{toast}</div>}
    </div>
  );
}

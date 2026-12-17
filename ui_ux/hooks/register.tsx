/**
 * Claude Desktop Mod registration for Kashfiyotchim Design Board.
 *
 * - /board         -> $.ui.open({ id: 'design-board', title: 'Design board' })
 * - /board refresh -> $.prompt.submit({ text: 'Run kashfiyotchim/scripts/design-board/capture.sh --all' })
 * - Pane (ui.render on Pane): Box layout with lazy-loaded PNG Image bytes via $.fs.read(..., { as: 'bytes' }),
 *   Member/Admin filter, Oldin/Keyin version Select, "Izoh…" Input, "Qayer" section Select, and "Yuborish" Button.
 * - Queues comments via $.prompt.submit({ text }) and tracks Navbatda / Yuborildi / Yangilandi in $.state.
 * - 3s $.clock timer stats manifest.json; redraws only changed screens. Also redraws after Bash tool.call
 *   running design-board/capture.sh.
 */

import type {
  ClaudeDesktopModContext,
  CompareVersion,
  DesignBoardAppGroup,
  DesignBoardManifest,
  ManifestScreen,
  QueuedComment,
} from '../types/index.d.ts';

const PANE_ID = 'design-board';
const PANE_TITLE = 'Design board';
const POLL_MS = 3000;

const PROJECTS = [
  { id: 'kashfiyotchim', name: 'Kashfiyotchim', dirSuffix: '/.kashfiyotchim-board' },
  { id: 'goal-tracker', name: 'Goal Tracker', dirSuffix: '/.design-board/goal-tracker' },
] as const;

function getBoardDir(projectId = 'kashfiyotchim'): string {
  const home = (globalThis as any).process?.env?.HOME || '~';
  if (projectId === 'kashfiyotchim' && (globalThis as any).process?.env?.DESIGN_BOARD_DIR) {
    return (globalThis as any).process.env.DESIGN_BOARD_DIR;
  }
  const found = PROJECTS.find((p) => p.id === projectId) || PROJECTS[0];
  return `${home}${found.dirSuffix}`;
}

function formatMessage(params: {
  screenName: string;
  screenId: string;
  section?: string;
  comment: string;
  capturedAt: string;
}): string {
  const sectionPart = params.section && params.section.trim()
    ? ` — section: ${params.section.trim()}`
    : '';
  return [
    `[Design board] ${params.screenName}${sectionPart}`,
    `Comment: ${params.comment.trim()}`,
    `Screen id: ${params.screenId} · captured: ${params.capturedAt}`,
    `Fix it in the code (kashfiyotchim/user_front or admin_front), following that app's CLAUDE.md,`,
    `uncommitted on main, no deploy. Then run:`,
    `kashfiyotchim/scripts/design-board/capture.sh --screen ${params.screenId}`,
    `and say in one line what changed.`,
  ].join('\n');
}

export default function register($: ClaudeDesktopModContext) {
  const boardDir = getBoardDir();
  const manifestPath = `${boardDir}/manifest.json`;

  // Per-screen lazy byte cache keyed by `${version}:${part}:${capturedAt}` (evicted when screen updates)
  const imageBytesCache = new Map<string, Uint8Array>();

  const initState = () => {
    if (!$.state.get('filter')) $.state.set('filter', 'all');
    if (!$.state.get('draftComments')) $.state.set('draftComments', {});
    if (!$.state.get('draftSections')) $.state.set('draftSections', {});
    if (!$.state.get('versionChoice')) $.state.set('versionChoice', {});
    if (!$.state.get('screenVersions')) $.state.set('screenVersions', {});
    if (!$.state.get('updatedScreens')) $.state.set('updatedScreens', {});
    if (!$.state.get('queue')) $.state.set('queue', []);
    if ($.state.get('manifestMtimeMs') === undefined) $.state.set('manifestMtimeMs', 0);
    if ($.state.get('isTurnBusy') === undefined) $.state.set('isTurnBusy', false);
  };
  initState();

  function evictScreenImages(screenId: string) {
    for (const key of [...imageBytesCache.keys()]) {
      if (key.includes(`:${screenId}.`) || key.includes(`:${screenId}:`)) {
        imageBytesCache.delete(key);
      }
    }
  }

  async function syncManifest(force = false): Promise<boolean> {
    const st = await $.fs.stat(manifestPath);
    if (!st) return false;
    const prevMtime = $.state.get('manifestMtimeMs') || 0;
    if (!force && st.mtimeMs === prevMtime) return false;

    const raw = await $.fs.read(manifestPath, { as: 'utf8' });
    const manifest = JSON.parse(raw) as DesignBoardManifest;

    const prevVersions = { ...($.state.get('screenVersions') || {}) };
    const updated = { ...($.state.get('updatedScreens') || {}) };
    const queue = [...($.state.get('queue') || [])];
    let queueChanged = false;

    for (const s of manifest.screens || []) {
      const oldCapturedAt = prevVersions[s.id];
      if (oldCapturedAt && oldCapturedAt !== s.capturedAt) {
        updated[s.id] = true;
        evictScreenImages(s.id);
        for (const item of queue) {
          if (item.screenId === s.id && item.status === 'sent') {
            item.status = 'updated';
            queueChanged = true;
          }
        }
      }
      prevVersions[s.id] = s.capturedAt;
    }

    $.state.update({
      manifest,
      manifestMtimeMs: st.mtimeMs,
      screenVersions: prevVersions,
      updatedScreens: updated,
      ...(queueChanged ? { queue } : {}),
    });
    $.ui.invalidate(PANE_ID);
    return true;
  }

  async function drainPendingQueue() {
    if ($.state.get('isTurnBusy')) return;
    const queue = [...($.state.get('queue') || [])];
    const nextIdx = queue.findIndex((item) => item.status === 'queued');
    if (nextIdx < 0) return;

    const next = queue[nextIdx];
    await $.prompt.submit({ text: next.messageText });
    queue[nextIdx] = {
      ...next,
      status: 'sent',
      sentAt: new Date().toISOString(),
    };
    $.state.set('queue', queue);
    $.ui.invalidate(PANE_ID);
  }

  async function submitComment(screen: ManifestScreen) {
    const drafts = { ...($.state.get('draftComments') || {}) };
    const sections = { ...($.state.get('draftSections') || {}) };
    const comment = (drafts[screen.id] || '').trim();
    if (!comment) return;

    const section = (sections[screen.id] || '').trim() || undefined;
    const messageText = formatMessage({
      screenName: screen.name,
      screenId: screen.id,
      section,
      comment,
      capturedAt: screen.capturedAt,
    });

    const record: QueuedComment = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      screenId: screen.id,
      screenName: screen.name,
      section,
      comment,
      capturedAt: screen.capturedAt,
      messageText,
      status: 'queued',
      createdAt: new Date().toISOString(),
    };

    drafts[screen.id] = '';
    const queue = [...($.state.get('queue') || []), record];
    $.state.update({ draftComments: drafts, queue });
    $.ui.invalidate(PANE_ID);

    if (!$.state.get('isTurnBusy')) {
      await drainPendingQueue();
    }
  }

  async function readPartBytes(
    version: CompareVersion,
    part: string,
    capturedAt: string
  ): Promise<Uint8Array | null> {
    const key = `${version}:${part}:${capturedAt}`;
    const cached = imageBytesCache.get(key);
    if (cached) return cached;
    try {
      const bytes = await $.fs.read(`${boardDir}/${version}/${part}`, { as: 'bytes' });
      imageBytesCache.set(key, bytes);
      return bytes;
    } catch {
      return null;
    }
  }

  // /board & /board refresh slash commands
  $.commands.register('board', async (args: string) => {
    const trimmed = (args || '').trim().toLowerCase();
    if (trimmed === 'refresh') {
      await $.prompt.submit({
        text: 'Run kashfiyotchim/scripts/design-board/capture.sh --all',
      });
      return;
    }
    await syncManifest(true);
    $.ui.open({ id: PANE_ID, title: PANE_TITLE });
  });

  // Poll manifest.json mtime every 3 seconds
  $.clock.every(POLL_MS, async () => {
    await syncManifest(false);
  });

  // Track turn busy state so queued comments dispatch sequentially in order
  $.hooks.on('turn.start', () => {
    $.state.set('isTurnBusy', true);
  });

  $.hooks.on('turn.end', async () => {
    $.state.set('isTurnBusy', false);
    await drainPendingQueue();
  });

  // Immediate redraw after Bash runs design-board/capture.sh
  $.hooks.on('tool.call', async (evt: any) => {
    const toolName = evt?.tool || evt?.name || '';
    const cmd = String(evt?.input?.command || evt?.args?.command || '');
    if (toolName === 'Bash' && cmd.includes('design-board/capture.sh')) {
      await syncManifest(true);
    }
  });

  // Pane renderer (Box, Image, Input, Select, Button, Text)
  $.hooks.on('ui.render', async (ctx: any) => {
    if (ctx?.target !== 'Pane' || ctx?.id !== PANE_ID) return null;
    const { Box, Text, Image, Input, Select, Button } = ctx.components;

    const manifest = $.state.get('manifest') || null;
    const filter: DesignBoardAppGroup = $.state.get('filter') || 'all';
    const drafts = $.state.get('draftComments') || {};
    const draftSections = $.state.get('draftSections') || {};
    const versionChoice = $.state.get('versionChoice') || {};
    const updatedScreens = $.state.get('updatedScreens') || {};
    const queue = $.state.get('queue') || [];

    const allScreens = manifest?.screens || [];
    const visibleScreens =
      filter === 'all' ? allScreens : allScreens.filter((s) => s.app === filter);

    const screenCards = await Promise.all(
      visibleScreens.map(async (screen) => {
        const chosen: CompareVersion =
          screen.hasPrevious && versionChoice[screen.id] === 'previous'
            ? 'previous'
            : 'current';
        const parts =
          chosen === 'previous' ? screen.previousParts || screen.parts : screen.parts;

        // Lazy load PNG bytes only for screens currently being drawn
        const images = await Promise.all(
          parts.map(async (part) => {
            const bytes = await readPartBytes(chosen, part, screen.capturedAt);
            return bytes
              ? ctx.h(Image, { key: `${chosen}-${part}`, bytes, alt: screen.name })
              : null;
          })
        );

        const screenQueue = queue.filter((q) => q.screenId === screen.id).slice(-3);

        return ctx.h(
          Box,
          { key: screen.id, direction: 'column', gap: 8, padding: 10, border: true },
          ctx.h(
            Box,
            { direction: 'row', justify: 'space-between', align: 'center' },
            ctx.h(
              Text,
              { weight: 'bold' },
              `${screen.name}${updatedScreens[screen.id] ? ' · Yangilandi' : ''}`
            ),
            ctx.h(Text, { muted: true, size: 'sm' }, screen.capturedAt)
          ),
          screen.hasPrevious
            ? ctx.h(Select, {
                label: 'Versiya',
                value: chosen,
                options: [
                  { value: 'current', label: 'Keyin (joriy)' },
                  { value: 'previous', label: 'Oldin (avvalgi)' },
                ],
                onChange: (val: CompareVersion) => {
                  $.state.set('versionChoice', { ...versionChoice, [screen.id]: val });
                  $.ui.invalidate(PANE_ID);
                },
              })
            : null,
          ...images,
          ctx.h(Select, {
            label: 'Qayer',
            value: draftSections[screen.id] || '',
            options: [
              { value: '', label: 'Qayer (ixtiyoriy)…' },
              ...(screen.sections || []).map((sec) => ({ value: sec, label: sec })),
            ],
            onChange: (val: string) => {
              $.state.set('draftSections', { ...draftSections, [screen.id]: val });
              $.ui.invalidate(PANE_ID);
            },
          }),
          ctx.h(
            Box,
            { direction: 'row', gap: 6 },
            ctx.h(Input, {
              placeholder: 'Izoh…',
              value: drafts[screen.id] || '',
              onChange: (val: string) => {
                $.state.set('draftComments', { ...drafts, [screen.id]: val });
              },
            }),
            ctx.h(
              Button,
              {
                variant: 'primary',
                onClick: () => void submitComment(screen),
              },
              'Yuborish'
            )
          ),
          ...screenQueue.map((item) =>
            ctx.h(
              Text,
              { key: item.id, size: 'sm', muted: true },
              `[${item.status === 'queued' ? 'Navbatda' : item.status === 'updated' ? 'Yangilandi' : 'Yuborildi'}] ${item.section ? `${item.section}: ` : ''}${item.comment}`
            )
          )
        );
      })
    );

    return ctx.h(
      Box,
      { direction: 'column', gap: 12, padding: 12 },
      ctx.h(
        Box,
        { direction: 'row', justify: 'space-between', align: 'center', gap: 8 },
        ctx.h(Text, { weight: 'bold' }, `Design board (${visibleScreens.length})`),
        ctx.h(Select, {
          value: filter,
          options: [
            { value: 'all', label: `Barchasi (${allScreens.length})` },
            { value: 'member', label: 'Member' },
            { value: 'admin', label: 'Admin' },
          ],
          onChange: (val: DesignBoardAppGroup) => {
            $.state.set('filter', val);
            $.ui.invalidate(PANE_ID);
          },
        }),
        ctx.h(
          Button,
          {
            onClick: () =>
              void $.prompt.submit({
                text: 'Run kashfiyotchim/scripts/design-board/capture.sh --all',
              }),
          },
          'Yangilash'
        )
      ),
      ...(screenCards.length > 0
        ? screenCards
        : [
            ctx.h(
              Text,
              { muted: true },
              'Ekranlar topilmadi. /board refresh buyrug‘ini ishga tushiring.'
            ),
          ])
    );
  });
}

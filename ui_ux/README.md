# Design Board (`ui_ux`)

Figma-like infinite canvas Design Board plugin (**Antigravity MCP App** + **Claude Desktop mod**) and **GitHub Pages zero-login external viewer** supporting multiple projects:

- **Kashfiyotchim** (Active · 19 screens — 8 Member + 11 Admin; isolated DB/ports capture)
- **Goal Tracker** (Active · 26 screens — To Do, Goals, Notes, Onboarding & Templates, Settings; Light + Dark variants mapped directly to Flutter source files)
- **Voice Bridge**, **Raqamli Dokon**, **Vazifa** (Registered in `scripts/projects.json`, ready to wire up)

## Live External Viewer (No Login)
- https://goaltree.app/ai_plugins_monorepo/

## Figma-Like Features
- **Infinite Zoomable & Pannable Canvas**: Dot-grid studio canvas, `Space+drag` or Hand (`H`) pan, `Cmd/Ctrl+wheel` cursor-centered zoom, `Fit (0)` / `100% (1)`, dark & light canvas themes.
- **Figma Pin Commenting (`C`)**: Click any exact `(x%, y%)` coordinate on any artboard to drop a numbered teardrop pin, compose comments in a floating Figma popover with optional section picker (`Qayer`), resolve/reopen threads, reply inline, and jump straight to any pin from the right Comments sidebar.
- **Interactive Before/After Compare**: Toggle `Keyin | Oldin | Wipe` directly on each artboard with a draggable vertical wipe slider.
- **Multi-Project Switcher & Layers Tree**: Switch projects from the top bar, filter by section or Light/Dark theme, and click any layer frame to pan & focus it.

## Commands
```bash
# Build MCP server, single-file MCP App UI, and GitHub Pages bundle
cd ui_ux && npm run typecheck && npm run build

# Re-capture Kashfiyotchim screens (all 19 or single screen)
./scripts/capture.sh --all
./scripts/capture.sh --screen m-home

# Sync Goal Tracker reference screenshots
node ./scripts/sync-goal-tracker.mjs

# Sync all active projects & build GitHub Pages bundle
./scripts/publish-pages.sh
```

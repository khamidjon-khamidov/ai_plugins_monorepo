# Kashfiyotchim Design Board (`ui_ux`)

Dual plugin (**Antigravity MCP App** + **Claude Desktop mod**) and **GitHub Pages zero-login external viewer** for reviewing all 19 Kashfiyotchim Member & Admin Mini App screens.

## Features

- **19 Screens (8 Member + 11 Admin)**: Captures Member (`m-home`, `m-welcome`, `m-outside`, `m-group`, `m-certificates`, `m-profile`, `m-story`, `m-challenge`) and Admin (`a-dashboard`, `a-statistics`, `a-users`, `a-user-detail`, `a-activities`, `a-bonuses`, `a-challenges`, `a-challenge-detail`, `a-challenge-new`, `a-settings`, `a-audit-logs`). Never includes `/rating` for members.
- **100% Isolated Capture**: Clones `kashfiyotchim` to `kashfiyotchim_board`, shifts dates in two collision-free steps (`+1000` days then back to today in `Asia/Tashkent`), reactivates latest challenges, recomputes streaks/totals, starts isolated `:8091` backend (reusing running classpath, never running `mvn`) + `:5702` `user_front` + `:5703` patched `admin_front` copy, captures 390px 1× PNGs (slicing screens taller than 4096px into `.1.png`, `.2.png`), and cleans up all PIDs & drops `kashfiyotchim_board` on exit.
- **Section Comments & Queueing**: Write a comment under any screen, pick an optional Uzbek section (`Qayer`), press **Yuborish**. Formats the exact `[Design board]` prompt and queues messages in order (`Navbatda` → `Yuborildi` → `Yangilandi`).
- **Auto-Refresh & Before/After Compare**: Polls `~/.kashfiyotchim-board/manifest.json` mtime every 3 s and redraws only updated screens with **Oldin / Keyin / Yonma-yon** comparison.
- **External View Without Login**: `ui_ux/pages/` is a standalone static viewer published to GitHub Pages where external reviewers can inspect all screens, compare versions, and copy formatted `[Design board]` comments.

## Quick Commands

```bash
# Build MCP server, single-file MCP App UI, and GitHub Pages HTML
cd ui_ux && npm install && npm run build

# Capture all 19 screens (or a single screen)
./scripts/capture.sh --all
./scripts/capture.sh --screen m-home

# Sync snapshots into ui_ux/pages/board-data/ for GitHub Pages
./scripts/publish-pages.sh
```

## Installing Locally in Antigravity

Symlink `ui_ux` into `~/.gemini/config/plugins/design-board`:

```bash
ln -s /Users/khamidjon.khamidov/IdeaProjects/ai_plugins_monorepo/ui_ux ~/.gemini/config/plugins/design-board
```

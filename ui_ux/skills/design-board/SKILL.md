---
name: design-board
description: Open, capture, review, and publish the Kashfiyotchim Design Board (19 Member & Admin Mini App screens) in the Antigravity side pane, Claude Desktop mod, or external GitHub Pages viewer.
---

# Kashfiyotchim Design Board

Use this skill when the user invokes `/board`, asks to inspect Kashfiyotchim UI screens, sends a `[Design board]` comment, or asks to refresh/publish screenshots.

## Opening & Refreshing the Board

1. **Open the panel**: Call the `design-board_board` MCP tool `open_board` (`{}` or `{ filter: "member" | "admin", screenId: "<id>" }`) so the interactive Design Board opens beside the chat.
2. **Capture all 19 screens (`/board refresh`)**: Run `kashfiyotchim/scripts/design-board/capture.sh --all` (or call `capture_screens` with `{ all: true }`).
3. **Capture a single screen**: Run `kashfiyotchim/scripts/design-board/capture.sh --screen <id>` (or call `capture_screens` with `{ screenId: "<id>" }`).

## Isolation Guarantees

- The capture script copies `kashfiyotchim` into `kashfiyotchim_board`, shifts dates forward in two safe steps (`+1000` days then back to today in `Asia/Tashkent`), reactivates the latest challenges, and recomputes streaks/totals.
- It boots an isolated backend on `:8091` from the running classpath (never runs `mvn`), `user_front` on `:5702`, and a patched temp copy of `admin_front` on `:5703`.
- It cleans up all PIDs and drops `kashfiyotchim_board` on exit. Ports `:8090`, `:5273`, `:5274`, and DB `kashfiyotchim` are never touched.
- Member screens **never** include `/rating` (members never see the rating; staff only).

## Publishing External GitHub Pages View (No Login)

Run `ui_ux/scripts/publish-pages.sh` to copy the latest `~/.kashfiyotchim-board/` manifest and PNGs into `ui_ux/pages/board-data/` and rebuild the static GitHub Pages bundle, then commit and push to deploy via `.github/workflows/deploy-pages.yml`.

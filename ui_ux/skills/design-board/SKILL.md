---
name: design-board
description: Open, capture/sync, review with Figma-style pins, and publish the multi-project Design Board (Kashfiyotchim, Goal Tracker, Voice Bridge, Raqamli Dokon, Vazifa) in the Antigravity side pane, Claude Desktop mod, or zero-login GitHub Pages viewer.
---

# Multi-Project Figma-Style Design Board

Use this skill when the user invokes `/board`, asks to inspect screens for **Kashfiyotchim**, **Goal Tracker** (or future projects: Voice Bridge, Raqamli Dokon, Vazifa), sends a `[Design board]` pin comment, or asks to refresh/publish the board.

## Opening & Switching Projects

1. **Open the canvas**: Call `design-board_board` MCP tool `open_board` (`{ projectId: "kashfiyotchim" }` or `{ projectId: "goal-tracker" }`).
2. **Kashfiyotchim capture (`/board refresh`)**: Run `kashfiyotchim/scripts/design-board/capture.sh --all` (or `--screen <id>`), or call `capture_screens` with `{ projectId: "kashfiyotchim", screenId }`.
3. **Goal Tracker sync**: Run `sh goal-tracker/dev_tools/export_design_board.sh` (or `ONLY=<name> sh dev_tools/export_design_board.sh`) to export real Flutter components as vector DOM frames + layer trees, then run `node ui_ux/scripts/sync-goal-tracker.mjs` (or call `capture_screens` with `{ projectId: "goal-tracker" }`, which runs both automatically).

## Interpreting Pin Comments

Comments include optional section names and exact Figma pin coordinates `(pin: x=48%, y=31%)` pointing to the exact visual element on the screen. Use both the section and `(x%, y%)` coordinates (top-left is `0%, 0%`; bottom-right is `100%, 100%`) to locate the exact UI component before editing.

## Publishing External GitHub Pages View (No Login)

Run `ui_ux/scripts/publish-pages.sh` to sync all active projects into `ui_ux/pages/board-data/` and rebuild the Figma-style static canvas, then commit and push `main` to deploy to https://goaltree.app/ai_plugins_monorepo/.

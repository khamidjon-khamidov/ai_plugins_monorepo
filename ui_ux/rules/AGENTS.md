# Design Board Rules

Whenever a user message starts with `[Design board]` or asks to open/refresh the Design Board:

1. **Open `/board` immediately**: Call the `design-board_board` MCP tool `open_board` with the requested `projectId` (`kashfiyotchim` or `goal-tracker`).
2. **Respect pin coordinates & project rules**:
   - Read the target project's `CLAUDE.md` first (e.g. `kashfiyotchim/CLAUDE.md` + Mini App `CLAUDE.md`, or `goal-tracker/CLAUDE.md`).
   - Use the pin coordinates `(pin: x=..., y=...)` and section name to identify the exact element on the screen.
   - Make minimal, faithful edits, leave changes uncommitted, do **not** deploy, and preserve visible mutation feedback.
3. **Clarify conflicts**: If a board comment is unclear or contradicts a recorded owner decision (such as never showing `/rating` to Kashfiyotchim members), ask the user in chat instead of changing code.
4. **Re-capture / re-sync only the changed screen**:
   - **Kashfiyotchim:** `kashfiyotchim/scripts/design-board/capture.sh --screen <screen-id>`
   - **Goal Tracker:** `ONLY=<capture-key> sh dev_tools/screenshots.sh` then `node ui_ux/scripts/sync-goal-tracker.mjs`
   - Reply in one line summarizing what changed.

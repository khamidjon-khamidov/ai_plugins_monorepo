# Design Board Rules

Whenever a user message starts with `[Design board]`, asks to open/refresh the Design Board, **or asks for UI designs / mockups / "designs first"** for a Design Board project (`goal-tracker`, `kashfiyotchim`, etc.):

1. **Always use the Design Board for UI designs & open `/board` immediately**: Publish proposed screens / design options into a **`New Features`** subsection on the Design Board (never overwrite `Current`, and do not substitute standalone HTML artifacts when the Design Board covers the project) and call the `design-board_board` MCP tool `open_board` with the target `projectId` (`kashfiyotchim` or `goal-tracker`).
2. **Respect pin coordinates & project rules**:
   - Read the target project's `CLAUDE.md` first (e.g. `kashfiyotchim/CLAUDE.md` + Mini App `CLAUDE.md`, or `goal-tracker/CLAUDE.md`).
   - Use the pin coordinates `(pin: x=..., y=...)` and section name to identify the exact element on the screen.
   - Make minimal, faithful edits, leave changes uncommitted, do **not** deploy, and preserve visible mutation feedback.
3. **Clarify conflicts**: If a board comment is unclear or contradicts a recorded owner decision (such as never showing `/rating` to Kashfiyotchim members), ask the user in chat instead of changing code.
4. **Route updates into `New Features` subsections**:
   - Never overwrite **`Current`** unless the user explicitly promotes a subsection or asks to refresh `Current`.
   - When a change or batch comes from **`Current`**, capture/sync only the changed screen(s) into a new subsection under **`New Features`** using the `--section <slug> --section-title "<Title>"` flags from the prompt.
   - When a follow-up update is suggested inside an existing **`New Features`** subsection, update **that same subsection in place** using its existing `--section <slug>` — never create a duplicate subsection.
   - **Kashfiyotchim:** `kashfiyotchim/scripts/design-board/capture.sh --screen <screen-id> --section <slug> --section-title "<Title>"`
   - **Goal Tracker:** `ONLY=<capture-key> sh dev_tools/export_design_board.sh` then `node ui_ux/scripts/sync-goal-tracker.mjs --section <slug> --section-title "<Title>" --screens <screen-id>`
   - Reply in one line per change summarizing what changed.
5. **Handle `[Design board · Implement]` commands**:
   - When the user clicks **Implement** (`</>`) on a `New Features` subsection and confirms, the board sends a `[Design board · Implement]` message in chat and leaves the subsection under **`New Features`** so the user can review and remove it manually later.
   - Implement/finalize all changes from that subsection cleanly in the codebase following `CLAUDE.md`, run typechecks/tests, and refresh the affected screens in **`Current`** (without deleting the `New Features` subsection).
6. **Always reflect code updates in `Current`**:
   - Whenever new UI code is implemented or existing UI code is updated in a Design Board project (whether triggered from the board or directly in chat), always re-export and sync the changed/new screens into **`Current`** (`sh goal-tracker/dev_tools/export_design_board.sh` + `node ~/IdeaProjects/ai_plugins_monorepo/ui_ux/scripts/sync-goal-tracker.mjs` for Goal Tracker; `kashfiyotchim/scripts/design-board/capture.sh` for Kashfiyotchim) so `Current` always matches the live codebase.
7. **NEVER use static images on the Design Board — ALWAYS use real live components**:
   - Every screen on the Design Board (`Current` and `New Features`) MUST be rendered from **real live UI components** exported as vector Shadow DOM frames (`frames/*.json` + `layers/*.json`), NEVER static PNG/JPG screenshot images.
   - Never fall back to PNG screenshots when adding or updating Design Board screens; always export from real Flutter/React components (`export_design_board_test.dart` for Goal Tracker) so every layer is inspectable and reflects live code.

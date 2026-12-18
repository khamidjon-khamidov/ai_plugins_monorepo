# Design Board Rules

Whenever a user message starts with `[Design board]` or asks to open/refresh the Design Board:

1. **Open `/board` immediately**: Call the `design-board_board` MCP tool `open_board` with the requested `projectId` (`kashfiyotchim` or `goal-tracker`).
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
   - **Goal Tracker:** `ONLY=<capture-key> sh dev_tools/screenshots.sh` then `node ui_ux/scripts/sync-goal-tracker.mjs --section <slug> --section-title "<Title>" --screens <screen-id>`
   - Reply in one line per change summarizing what changed.
5. **Handle `[Design board · Implement]` commands**:
   - When the user clicks **Implement** (`</>`) on a `New Features` subsection and confirms, the board sends a `[Design board · Implement]` message in chat and leaves the subsection under **`New Features`** so the user can review and remove it manually later.
   - Implement/finalize all changes from that subsection cleanly in the codebase following `CLAUDE.md`, run typechecks/tests, and refresh the affected screens in **`Current`** (without deleting the `New Features` subsection).

# Design Board Rules

Whenever a user message starts with `[Design board]` or asks to open/refresh the Kashfiyotchim Design Board:

1. **Open `/board` immediately**: If the user asks to open the Design Board (or `/board`), call the `design-board_board` MCP tool `open_board`.
2. **Read `CLAUDE.md` first**: Before editing any UI code in `kashfiyotchim/user_front` or `kashfiyotchim/admin_front`, read `kashfiyotchim/CLAUDE.md` and that specific Mini App's `CLAUDE.md`.
3. **Minimal, faithful edits**: Keep existing behaviour, change only what the comment names, leave changes uncommitted on `main`, do **not** deploy, and ensure every mutation keeps visible success/error feedback.
4. **Clarify conflicts**: If a board comment is unclear or contradicts a recorded owner decision (such as never showing `/rating` to members), ask the user in chat instead of changing code.
5. **Re-capture only the commented screen**: After editing, run:
   ```bash
   kashfiyotchim/scripts/design-board/capture.sh --screen <screen-id>
   ```
   (never `--all` for a single-screen comment), and reply in one line summarizing what changed.

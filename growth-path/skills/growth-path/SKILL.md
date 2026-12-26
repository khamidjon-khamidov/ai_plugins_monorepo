---
name: growth-path
description: Open and update the visual 6-month Growth Path panel for Kashfiyotchim (@Kashfiyotchim 1.7K → 10K+ roadmap), showing live milestone progress, actionable steps, and post folder counts. Use whenever the user asks to view the roadmap, check off a growth step, update subscriber count, or handle a `[Growth Path]` message.
---

# Growth Path

- Call `open_growth_path` (server `growth-path_path`) to display the interactive visual milestone path in the side pane. Pass `stageId` (e.g. `"stage-1"`) to focus a specific month.
- Call `update_growth_step` to mark steps `todo` / `in_progress` / `done`, add new steps, or update `currentSubs` after checking live Telegram counts.
- When the user clicks **Run with AI →** inside the panel, the chat receives `[Growth Path] Help me execute step "<id>" (<stage>): <title>`. Execute that step faithfully (e.g. draft posts using `kashfiyotchim_channel/guzaloy-posts/SKILL.md`), then update its status on the Growth Path.

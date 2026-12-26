#!/usr/bin/env node
/**
 * Syncs Goal Tracker real Flutter component DOM frames (frames/*.json + shared CSS)
 * and Figma Dev Mode component layer trees (layers/*.json) from
 * goal-tracker/design/screenshots/ into ~/.design-board/goal-tracker/ with SHA-256
 * change detection. Falls back to PNGs only for screens without a real DOM frame.
 *
 * Usage:
 *   node ui_ux/scripts/sync-goal-tracker.mjs [--export] [--src <screenshots-dir>] [--out <board-dir>]
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_SRC_CANDIDATES = [
  process.env.GOAL_TRACKER_SCREENSHOTS_DIR,
  path.join(os.homedir(), 'IdeaProjects/mobile_platform/goal-tracker/design/screenshots'),
  path.join(os.homedir(), 'StudioProjects/mobile_platform-vb-agy/goal-tracker/design/screenshots'),
  path.join(os.homedir(), 'StudioProjects/mobile_platform-vb/goal-tracker/design/screenshots'),
].filter(Boolean);

const DEFAULT_OUT =
  process.env.GOAL_TRACKER_BOARD_DIR || path.join(os.homedir(), '.design-board', 'goal-tracker');

const GOAL_TRACKER_META = [
  // To Do
  {
    id: 'todo',
    group: 'todo',
    name: 'To Do · Today',
    theme: 'light',
    path: '/todo',
    sourceCode: 'lib/simple/todo_page.dart, widgets.dart, dock_bar.dart',
    howReached: 'Dock → To Do',
    captureKey: 'todo',
    sections: ['Top bar & Settings', 'List Tabs (Today / Work)', 'Today checklist', 'Coming up header', 'Bottom dock & FAB'],
  },
  {
    id: 'todo_dark',
    group: 'todo',
    name: 'To Do · Today (Dark)',
    theme: 'dark',
    path: '/todo (dark)',
    sourceCode: 'lib/simple/todo_page.dart, theme.dart, dock_bar.dart',
    howReached: 'Dock → To Do (Dark theme)',
    captureKey: 'todo',
    sections: ['Top bar & Settings', 'List Tabs (Today / Work)', 'Today checklist', 'Coming up header', 'Bottom dock & FAB'],
  },
  {
    id: 'todo_coming_up',
    group: 'todo',
    name: 'To Do · Coming Up',
    theme: 'light',
    path: '/todo#coming-up',
    sourceCode: 'lib/simple/todo_page.dart, planner.dart',
    howReached: 'To Do → Tap "Coming up"',
    captureKey: 'todo_coming_up',
    sections: ['Top bar', 'Today section', 'Coming up list', 'Bottom dock'],
  },
  {
    id: 'todo_coming_up_dark',
    group: 'todo',
    name: 'To Do · Coming Up (Dark)',
    theme: 'dark',
    path: '/todo#coming-up (dark)',
    sourceCode: 'lib/simple/todo_page.dart, theme.dart',
    howReached: 'To Do → Tap "Coming up" (Dark)',
    captureKey: 'todo_coming_up',
    sections: ['Top bar', 'Today section', 'Coming up list', 'Bottom dock'],
  },
  {
    id: 'todo_hold_menu',
    group: 'todo',
    name: 'To Do · Hold Menu',
    theme: 'light',
    path: '/todo#hold-menu',
    sourceCode: 'lib/simple/todo_page.dart (TodoCard._menu)',
    howReached: 'Long-press a To Do line',
    captureKey: 'todo_hold_menu',
    sections: ['Selected To Do card', 'Edit / Delete / Add to tab menu', 'Background list'],
  },
  {
    id: 'todo_add_to_tab',
    group: 'todo',
    name: 'To Do · Add to Tab Sheet',
    theme: 'light',
    path: '/todo#add-to-tab',
    sourceCode: 'lib/simple/lists_ui.dart (showMoveToTabSheet), todo_page.dart',
    howReached: 'Long-press a To Do → Add to tab',
    captureKey: 'todo_add_to_tab',
    sections: ['Sheet header & item title', 'Tabs list with item counts & check', 'New tab action'],
  },
  {
    id: 'add_todo_sheet',
    group: 'todo',
    name: 'To Do · New Sheet',
    theme: 'light',
    path: '/todo#add',
    sourceCode: 'lib/simple/add_sheet.dart',
    howReached: '+ button on To Do',
    captureKey: 'add_todo_sheet',
    sections: ['Sheet header', 'Task title input', 'Date / Repeat options', 'Save action'],
  },
  {
    id: 'reminder_picker',
    group: 'todo',
    name: 'To Do · Reminder Picker Dialog',
    theme: 'light',
    path: '/todo#reminder-picker',
    sourceCode: 'lib/simple/reminder_picker.dart, add_sheet.dart',
    howReached: 'New To Do → Reminder → Pick date & time…',
    captureKey: 'reminder_picker',
    sections: ['Dialog header & Date/Time tabs', 'Quick day chips', 'Calendar date picker', 'Preview & Set reminder action'],
  },

  // Goals
  {
    id: 'goals',
    group: 'goals',
    name: 'Goals · Outline',
    theme: 'light',
    path: '/goals',
    sourceCode: 'lib/simple/goals_page.dart, widgets.dart, goal_icons.dart',
    howReached: 'Dock → Goals',
    captureKey: 'goals',
    sections: ['Header', 'Goal cards & progress', 'Steps & habits preview', 'Bottom dock & FAB'],
  },
  {
    id: 'goals_dark',
    group: 'goals',
    name: 'Goals · Outline (Dark)',
    theme: 'dark',
    path: '/goals (dark)',
    sourceCode: 'lib/simple/goals_page.dart, theme.dart',
    howReached: 'Dock → Goals (Dark)',
    captureKey: 'goals',
    sections: ['Header', 'Goal cards & progress', 'Steps & habits preview', 'Bottom dock & FAB'],
  },
  {
    id: 'goal_map',
    group: 'goals',
    name: 'Goals · Goal Map',
    theme: 'light',
    path: '/goals/:id',
    sourceCode: 'lib/simple/goal_map_page.dart, notes/note_widgets.dart',
    howReached: 'Tap any goal card',
    captureKey: 'goal_map',
    sections: ['Goal header', 'Milestone tree / map', 'Habits & steps', 'Linked notes strip'],
  },
  {
    id: 'goal_map_dark',
    group: 'goals',
    name: 'Goals · Goal Map (Dark)',
    theme: 'dark',
    path: '/goals/:id (dark)',
    sourceCode: 'lib/simple/goal_map_page.dart, theme.dart',
    howReached: 'Tap any goal card (Dark)',
    captureKey: 'goal_map',
    sections: ['Goal header', 'Milestone tree / map', 'Habits & steps', 'Linked notes strip'],
  },
  {
    id: 'add_goal_sheet',
    group: 'goals',
    name: 'Goals · New Goal Sheet',
    theme: 'light',
    path: '/goals#add',
    sourceCode: 'lib/simple/add_sheet.dart',
    howReached: '+ button on Goals',
    captureKey: 'add_goal_sheet',
    sections: ['Sheet header', 'Title & icon picker', 'Start from template CTA', 'Save action'],
  },
  {
    id: 'done_goals',
    group: 'goals',
    name: 'Goals · Done Goals',
    theme: 'light',
    path: '/settings/done-goals',
    sourceCode: 'lib/simple/done_goals_page.dart',
    howReached: 'Settings → Done goals',
    captureKey: 'done_goals',
    sections: ['App bar', 'Completed goals list'],
  },

  // Notes
  {
    id: 'notes',
    group: 'notes',
    name: 'Notes · Feed',
    theme: 'light',
    path: '/notes',
    sourceCode: 'lib/simple/notes/notes_page.dart, note_widgets.dart, note_doc.dart',
    howReached: 'Dock → Notes',
    captureKey: 'notes',
    sections: ['Header', 'Date groupings', 'Note cards & colors', 'Bottom dock & FAB'],
  },
  {
    id: 'notes_dark',
    group: 'notes',
    name: 'Notes · Feed (Dark)',
    theme: 'dark',
    path: '/notes (dark)',
    sourceCode: 'lib/simple/notes/notes_page.dart, theme.dart',
    howReached: 'Dock → Notes (Dark)',
    captureKey: 'notes',
    sections: ['Header', 'Date groupings', 'Note cards & colors', 'Bottom dock & FAB'],
  },
  {
    id: 'note_editor',
    group: 'notes',
    name: 'Notes · Editor',
    theme: 'light',
    path: '/notes/:id',
    sourceCode: 'lib/simple/notes/note_editor_page.dart, note_doc.dart',
    howReached: 'Tap any note card',
    captureKey: 'note_editor',
    sections: ['Top bar & link action', 'Linked goal chip', 'Unified note body (1st line as card heading)'],
  },
  {
    id: 'note_editor_dark',
    group: 'notes',
    name: 'Notes · Editor (Dark)',
    theme: 'dark',
    path: '/notes/:id (dark)',
    sourceCode: 'lib/simple/notes/note_editor_page.dart, theme.dart',
    howReached: 'Tap any note card (Dark)',
    captureKey: 'note_editor',
    sections: ['Top bar & link action', 'Linked goal chip', 'Unified note body (1st line as card heading)'],
  },
  {
    id: 'note_toolbar',
    group: 'notes',
    name: 'Notes · Format Toolbar',
    theme: 'light',
    path: '/notes/:id#toolbar',
    sourceCode: 'lib/simple/notes/note_editor_page.dart (_formatBar)',
    howReached: 'Tap note text (keyboard open)',
    captureKey: 'note_toolbar',
    sections: ['Editor body', 'Formatting toolbar', 'Colour button'],
  },
  {
    id: 'note_colour_bar',
    group: 'notes',
    name: 'Notes · Colour Bar',
    theme: 'light',
    path: '/notes/:id#colours',
    sourceCode: 'lib/simple/notes/note_editor_page.dart (_colourDots), note_doc.dart',
    howReached: 'Toolbar → Colour button',
    captureKey: 'note_colour_bar',
    sections: ['Editor canvas', 'Colour swatch dots', 'Toolbar'],
  },
  {
    id: 'note_link_sheet',
    group: 'notes',
    name: 'Notes · Link Sheet',
    theme: 'light',
    path: '/notes/:id#link',
    sourceCode: 'lib/simple/notes/note_editor_page.dart (NoteLinkSheet)',
    howReached: 'Link icon in editor top bar',
    captureKey: 'note_link_sheet',
    sections: ['Sheet header', 'Goal / step link list'],
  },

  // Onboarding & Templates
  {
    id: 'welcome',
    group: 'onboarding',
    name: 'Onboarding · Welcome',
    theme: 'light',
    path: '/welcome',
    sourceCode: 'lib/simple/home_shell.dart',
    howReached: 'Fresh install',
    captureKey: 'welcome',
    sections: ['Hero illustration', 'Headline & copy', 'Primary CTA', 'See an example link'],
  },
  {
    id: 'welcome_example',
    group: 'onboarding',
    name: 'Onboarding · Example Goal',
    theme: 'light',
    path: '/welcome/example',
    sourceCode: 'lib/simple/templates_page.dart (TemplatePreviewPage)',
    howReached: 'Welcome → See an example',
    captureKey: 'welcome_example',
    sections: ['App bar', 'Goal tree preview', 'Use template CTA'],
  },
  {
    id: 'templates',
    group: 'onboarding',
    name: 'Templates · Catalog',
    theme: 'light',
    path: '/templates',
    sourceCode: 'lib/simple/templates_page.dart, domain/planner/goal_templates.dart',
    howReached: 'New goal sheet → Start from a template',
    captureKey: 'templates',
    sections: ['Header', 'Template categories', 'Template cards'],
  },
  {
    id: 'template_preview',
    group: 'onboarding',
    name: 'Templates · Tree Preview',
    theme: 'light',
    path: '/templates/:id',
    sourceCode: 'lib/simple/templates_page.dart (TemplatePreviewPage)',
    howReached: 'Templates → Tap a template',
    captureKey: 'template_preview',
    sections: ['Header', 'Steps & habits tree', 'Add goal button'],
  },

  // Settings
  {
    id: 'settings',
    group: 'settings',
    name: 'Settings · Main',
    theme: 'light',
    path: '/settings',
    sourceCode: 'lib/simple/settings_page.dart',
    howReached: 'Gear icon on any page',
    captureKey: 'settings',
    sections: ['App bar', 'Appearance & theme', 'Language & Done goals', 'Account / Backup'],
  },
  {
    id: 'settings_dark',
    group: 'settings',
    name: 'Settings · Main (Dark)',
    theme: 'dark',
    path: '/settings (dark)',
    sourceCode: 'lib/simple/settings_page.dart, theme.dart',
    howReached: 'Gear icon on any page (Dark)',
    captureKey: 'settings',
    sections: ['App bar', 'Appearance & theme', 'Language & Done goals', 'Account / Backup'],
  },
  {
    id: 'all_reminders',
    group: 'settings',
    name: 'Settings · All Reminders',
    theme: 'light',
    path: '/settings/reminders',
    sourceCode: 'lib/simple/all_reminders_page.dart',
    howReached: 'Settings → All reminders',
    captureKey: 'all_reminders',
    sections: ['App bar', 'Today reminders', 'Later reminders'],
  },
  {
    id: 'language',
    group: 'settings',
    name: 'Settings · Language',
    theme: 'light',
    path: '/settings/language',
    sourceCode: 'lib/simple/language_page.dart',
    howReached: 'Settings → Language',
    captureKey: 'language',
    sections: ['App bar', 'Language options list'],
  },

  // iOS · Liquid Glass
  {
    id: 'ios_todo',
    group: 'ios',
    name: 'iOS · To Do (Liquid Glass)',
    theme: 'light',
    path: '/ios/todo',
    sourceCode: 'lib/simple/todo_page.dart, ios_glass.dart, dock_bar.dart',
    howReached: 'iOS · Dock → To Do',
    captureKey: 'ios_todo',
    sections: ['Header & Glass Settings', 'Liquid Glass tab pills', 'Hairline To Do card', 'Liquid Glass dock & + orb'],
  },
  {
    id: 'ios_todo_dark',
    group: 'ios',
    name: 'iOS · To Do (Dark Glass)',
    theme: 'dark',
    path: '/ios/todo (dark)',
    sourceCode: 'lib/simple/todo_page.dart, ios_glass.dart, theme.dart',
    howReached: 'iOS · Dock → To Do (Dark)',
    captureKey: 'ios_todo_dark',
    sections: ['Header & Glass Settings', 'Liquid Glass tab pills', 'Hairline To Do card', 'Liquid Glass dock & + orb'],
  },
  {
    id: 'ios_todo_hold_menu',
    group: 'ios',
    name: 'iOS · Hold Context Menu',
    theme: 'light',
    path: '/ios/todo#hold-menu',
    sourceCode: 'lib/simple/todo_page.dart (TodoCard._menu), ios_glass.dart',
    howReached: 'iOS · Long-press a To Do line',
    captureKey: 'ios_todo_hold_menu',
    sections: ['Blurred backdrop', 'Elevated item preview', 'Liquid Glass Edit / Delete / Add to tab menu'],
  },
  {
    id: 'ios_todo_add_to_tab',
    group: 'ios',
    name: 'iOS · Add to Tab Sheet',
    theme: 'light',
    path: '/ios/todo#add-to-tab',
    sourceCode: 'lib/simple/lists_ui.dart (showMoveToTabSheet), ios_glass.dart',
    howReached: 'iOS · Long-press To Do → Add to tab',
    captureKey: 'ios_todo_add_to_tab',
    sections: ['Liquid Glass sheet header', 'Tabs with counts & active check', 'New tab row'],
  },
  {
    id: 'ios_add_todo_sheet',
    group: 'ios',
    name: 'iOS · New To Do Sheet (Glass)',
    theme: 'light',
    path: '/ios/todo#add',
    sourceCode: 'lib/simple/add_sheet.dart, lists_ui.dart (showSimpleSheet), ios_glass.dart',
    howReached: 'iOS · + button on To Do',
    captureKey: 'ios_add_todo_sheet',
    sections: ['Liquid Glass modal sheet & grabber', 'Title, icon & note fields', 'Date, Repeat & Reminder controls', 'Add To Do action'],
  },
  {
    id: 'ios_reminder_picker',
    group: 'ios',
    name: 'iOS · Reminder Picker Sheet',
    theme: 'light',
    path: '/ios/todo#reminder-picker',
    sourceCode: 'lib/simple/reminder_picker.dart, add_sheet.dart',
    howReached: 'iOS · New To Do → Reminder → Pick date & time…',
    captureKey: 'ios_reminder_picker',
    sections: ['Cancel / Reminder / Done header', 'Quick day chips', 'CupertinoDatePicker', 'Summary label'],
  },
  {
    id: 'ios_goals',
    group: 'ios',
    name: 'iOS · Goals (Liquid Glass)',
    theme: 'light',
    path: '/ios/goals',
    sourceCode: 'lib/simple/goals_page.dart, ios_glass.dart, dock_bar.dart',
    howReached: 'iOS · Dock → Goals',
    captureKey: 'ios_goals',
    sections: ['Header', 'Liquid Glass tab pills', 'Goal cards', 'Liquid Glass dock & + orb'],
  },
  {
    id: 'ios_goal_map',
    group: 'ios',
    name: 'iOS · Goal Map (Liquid Glass)',
    theme: 'light',
    path: '/ios/goals/:id',
    sourceCode: 'lib/simple/goal_map_page.dart, ios_glass.dart',
    howReached: 'iOS · Tap any goal card',
    captureKey: 'ios_goal_map',
    sections: ['Glass back pill & Edit', 'Dot-grid Goal tree canvas', 'Glass bottom tray & notes strip'],
  },
  {
    id: 'ios_goal_map_dark',
    group: 'ios',
    name: 'iOS · Goal Map (Dark Glass)',
    theme: 'dark',
    path: '/ios/goals/:id (dark)',
    sourceCode: 'lib/simple/goal_map_page.dart, ios_glass.dart, theme.dart',
    howReached: 'iOS · Tap any goal card (Dark)',
    captureKey: 'ios_goal_map_dark',
    sections: ['Dark glass back pill & Edit', 'Dark dot-grid Goal tree canvas', 'Dark glass bottom tray & notes strip'],
  },
  {
    id: 'ios_notes',
    group: 'ios',
    name: 'iOS · Notes (3-Line Cards)',
    theme: 'light',
    path: '/ios/notes',
    sourceCode: 'lib/simple/notes/notes_page.dart, note_widgets.dart, ios_glass.dart',
    howReached: 'iOS · Dock → Notes',
    captureKey: 'ios_notes',
    sections: ['Header & Search', 'Liquid Glass tab pills', 'Title-less 3-line note cards', 'Liquid Glass dock & + orb'],
  },
  {
    id: 'ios_note_editor',
    group: 'ios',
    name: 'iOS · Note Editor (No Title)',
    theme: 'light',
    path: '/ios/notes/:id',
    sourceCode: 'lib/simple/notes/note_editor_page.dart, note_doc.dart',
    howReached: 'iOS · Tap any note card',
    captureKey: 'ios_note_editor',
    sections: ['Glass back pill & top actions', 'Linked goal chip', 'Unified title-less editor'],
  },
  {
    id: 'ios_settings',
    group: 'ios',
    name: 'iOS · Settings (Cupertino)',
    theme: 'light',
    path: '/ios/settings',
    sourceCode: 'lib/simple/settings_page.dart, ios_glass.dart',
    howReached: 'iOS · Gear icon on any page',
    captureKey: 'ios_settings',
    sections: ['Glass back pill', 'Cupertino switches & grouped cards', 'Backup & Preferences'],
  },
  {
    id: 'premium',
    group: 'settings',
    name: 'Premium Paywall',
    theme: 'light',
    path: '/premium',
    sourceCode: 'lib/simple/premium_page.dart',
    howReached: 'Settings → Premium or Free limit',
    captureKey: 'premium',
    sections: ['Free vs Premium comparison', 'Plan offers with billing periods', 'Auto-renew disclosure, Restore, Privacy & Terms'],
  },
  {
    id: 'ios_all_reminders',
    group: 'ios',
    name: 'iOS · All Reminders',
    theme: 'light',
    path: '/ios/settings/reminders',
    sourceCode: 'lib/simple/all_reminders_page.dart',
    howReached: 'iOS · Settings → All reminders',
    captureKey: 'ios_all_reminders',
    sections: ['Filter pills (All / Alarms / Notifications)', 'Today & Later reminder rows', 'Quick remove × & edit sheet'],
  },
  {
    id: 'ios_premium',
    group: 'ios',
    name: 'iOS · Premium Paywall',
    theme: 'light',
    path: '/ios/premium',
    sourceCode: 'lib/simple/premium_page.dart',
    howReached: 'iOS · Settings → Premium or Free limit',
    captureKey: 'ios_premium',
    sections: ['Free vs Premium comparison', 'Plan offers with billing periods', 'Auto-renew disclosure, Restore, Privacy & Terms'],
  },
  // iOS · Widgets, Lock Screen & Control Center (SwiftUI WidgetKit + ControlWidget)
  {
    id: 'ios_widgets_todo_habits',
    group: 'ios',
    name: 'iOS Widgets · To Do, Habits & Quick Add (Light)',
    theme: 'light',
    path: '/ios/widgets/todo-habits',
    sourceCode: 'ios/HomeWidgetExtension/HomeWidgetExtension.swift, AppIntent.swift',
    howReached: 'iOS Home Screen · Add Widget → Goal Tree',
    captureKey: 'ios_widgets_todo_habits',
    sections: [
      'To Do Medium (4×2 · Interactive ticks & tab pills)',
      'Habits Medium (4×2 · 7-day dots & live toggle)',
      'Quick Add Small (2×2 · +To Do / +Goal / +Note)',
      'To Do Small (2×2 · Compact status)',
    ],
  },
  {
    id: 'ios_widgets_goals_notes',
    group: 'ios',
    name: 'iOS Widgets · Goals Outline & Notes (Light)',
    theme: 'light',
    path: '/ios/widgets/goals-notes',
    sourceCode: 'ios/HomeWidgetExtension/HomeWidgetExtension.swift (GoalTrackerGoalsWidget, GoalTrackerNotesWidget)',
    howReached: 'iOS Home Screen · Add Widget → Goals / Notes',
    captureKey: 'ios_widgets_goals_notes',
    sections: [
      'Goals Outline Large (4×4 · Interactive fold & leaf ticks)',
      'Notes Board Medium (4×2 · Write bar, mic & pastel cards)',
    ],
  },
  {
    id: 'ios_widgets_dark',
    group: 'ios',
    name: 'iOS Widgets · Dark Mode (Large To Do & Wide Quick Add)',
    theme: 'dark',
    path: '/ios/widgets/dark',
    sourceCode: 'ios/HomeWidgetExtension/HomeWidgetExtension.swift (WidgetPalette Dark)',
    howReached: 'iOS Home Screen (Dark Appearance)',
    captureKey: 'ios_widgets_dark',
    sections: [
      'To Do Large (4×4 Dark · 6 rows + tab switcher)',
      'Quick Add Wide (4×2 Dark · 3-tile capture strip)',
    ],
  },
  {
    id: 'ios_widgets_liquid_glass',
    group: 'ios',
    name: 'iOS 26 Widgets · Clear Liquid Glass Mode',
    theme: 'dark',
    path: '/ios/widgets/clear-glass',
    sourceCode: 'ios/HomeWidgetExtension/HomeWidgetExtension.swift (widgetRenderingMode Clear Glass)',
    howReached: 'iOS 26 Home Screen → Customize → Clear / Glass',
    captureKey: 'ios_widgets_liquid_glass',
    sections: [
      'To Do Medium (Clear Liquid Glass)',
      'Habits Small & Quick Add Small (Clear Glass)',
      'Notes Board Medium (Clear Liquid Glass)',
    ],
  },
  {
    id: 'ios_widgets_lockscreen',
    group: 'ios',
    name: 'iOS Lock Screen · Widgets, Time-Sensitive & Quick Action',
    theme: 'dark',
    path: '/ios/widgets/lockscreen',
    sourceCode: 'ios/HomeWidgetExtension/HomeWidgetExtension.swift (accessoryInline/Rectangular/Circular)',
    howReached: 'iOS Lock Screen → Customize',
    captureKey: 'ios_widgets_lockscreen',
    sections: [
      'Inline widget above clock',
      'Rectangular To Do + Circular Habits & Quick Add',
      'Time-Sensitive Reminder Notification',
      'Lock Screen Bottom Quick Action (+ To Do)',
    ],
  },
  {
    id: 'ios_widgets_control_center',
    group: 'ios',
    name: 'iOS Control Center · Liquid Glass Controls',
    theme: 'dark',
    path: '/ios/widgets/control-center',
    sourceCode: 'ios/HomeWidgetExtension/HomeWidgetExtension.swift (iOS 18+ ControlWidget)',
    howReached: 'Swipe down top-right → Control Center',
    captureKey: 'ios_widgets_control_center',
    sections: [
      'System Liquid Glass Controls',
      'Goal Tree + To Do (2×1 Blue Glass Control)',
      '+ Goal & Voice Note (1×1 Glass Orbs)',
      'Daily Habit Toggle & + Note (2×1 Glass Controls)',
    ],
  },
  // iOS · Siri & App Intents (SwiftUI AppIntents Snippets)
  {
    id: 'ios_siri_add_todo',
    group: 'ios',
    name: 'iOS Siri · Voice Add To Do (Liquid Glass Snippet)',
    theme: 'light',
    path: '/ios/siri/add-todo',
    sourceCode: 'ios/Runner/SiriAppIntents.swift (AddTodoSiriIntent, SiriAddTodoSnippetView)',
    howReached: '"Hey Siri, add Buy running socks at 6 PM in Goal Tree"',
    captureKey: 'ios_siri_add_todo',
    sections: [
      'Apple Intelligence edge aura & Siri response',
      'Liquid Glass confirmation snippet',
      'Pending queue item + 18:00 reminder badge',
      'Undo & Open in Goal Tree actions',
    ],
  },
  {
    id: 'ios_siri_briefing',
    group: 'ios',
    name: 'iOS Siri · Interactive To Do Briefing Snippet',
    theme: 'light',
    path: '/ios/siri/briefing',
    sourceCode: 'ios/Runner/SiriAppIntents.swift (ShowTodayTodosSiriIntent, SiriTodoBriefingSnippetView)',
    howReached: '"Hey Siri, what are my to-dos in Goal Tree?"',
    captureKey: 'ios_siri_briefing',
    sections: [
      'Spoken briefing header',
      'Liquid Glass interactive To Do list (live ticks)',
      'Add To Do & Open To Do snippet actions',
    ],
  },
  {
    id: 'ios_siri_habit_checkin',
    group: 'ios',
    name: 'iOS Siri · Habit Check-In Snippet (Dark Glass)',
    theme: 'dark',
    path: '/ios/siri/habit-checkin',
    sourceCode: 'ios/Runner/SiriAppIntents.swift (LogHabitSiriIntent, SiriHabitCheckInSnippetView)',
    howReached: '"Hey Siri, log Run 5 km in Goal Tree"',
    captureKey: 'ios_siri_habit_checkin',
    sections: [
      'Spoken streak confirmation',
      'Dark Liquid Glass logged habit card & 7-day dots',
      'Next habit quick-log strip',
      'Undo & Open Goal Map actions',
    ],
  },
];

function parseArgs(argv) {
  const args = { screens: [], removeSections: [], runExport: false };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--src') { args.src = argv[++i]; }
    else if (argv[i] === '--out') { args.out = argv[++i]; }
    else if (argv[i] === '--section') { args.section = argv[++i]; }
    else if (argv[i] === '--section-title') { args.sectionTitle = argv[++i]; }
    else if (argv[i] === '--remove-section') { args.removeSections.push(argv[++i]); }
    else if (argv[i] === '--export') { args.runExport = true; }
    else if (argv[i] === '--screens') {
      const val = argv[++i] || '';
      args.screens.push(...val.split(',').map((s) => s.trim()).filter(Boolean));
    }
  }
  return args;
}

function classifyPlatformAndFeature(id, legacyGroup) {
  if (id.startsWith('ios_') || legacyGroup === 'ios') {
    if (id.startsWith('ios_todo') || id.startsWith('ios_add_todo')) return { group: 'ios', feature: 'ios_todo' };
    if (id.startsWith('ios_goal') || id.startsWith('ios_add_goal')) return { group: 'ios', feature: 'ios_goals' };
    if (id.startsWith('ios_note')) return { group: 'ios', feature: 'ios_notes' };
    if (id.startsWith('ios_widgets_')) return { group: 'ios', feature: 'ios_widgets' };
    if (id.startsWith('ios_siri_')) return { group: 'ios', feature: 'ios_siri' };
    return { group: 'ios', feature: 'ios_settings' };
  }
  const map = {
    todo: 'android_todo',
    goals: 'android_goals',
    notes: 'android_notes',
    onboarding: 'android_onboarding',
    settings: 'android_settings',
  };
  return { group: 'android', feature: map[legacyGroup] || 'android_settings' };
}

function readPngDimensions(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(24);
    fs.readSync(fd, buf, 0, 24, 0);
    // PNG IHDR width/height live at bytes 16..23 big-endian
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
  } finally {
    fs.closeSync(fd);
  }
  return { width: 390, height: 844 };
}

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function formatLocal(date = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Tashkent',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date).replace('T', ' ');
}

function main() {
  const args = parseArgs(process.argv);
  const srcDir = args.src || DEFAULT_SRC_CANDIDATES.find((p) => fs.existsSync(p));
  if (!srcDir || !fs.existsSync(srcDir)) {
    console.error('Error: Goal Tracker screenshots directory not found.');
    process.exit(1);
  }

  const outDir = args.out || DEFAULT_OUT;
  if (args.runExport) {
    const gtRepoRoot = path.resolve(srcDir, '../..');
    const exportScript = path.join(gtRepoRoot, 'dev_tools', 'export_design_board.sh');
    if (fs.existsSync(exportScript)) {
      const env = { ...process.env };
      if (args.screens.length > 0) env.ONLY = args.screens.join(',');
      console.log(`[sync-goal-tracker] Exporting real Flutter components via ${exportScript}...`);
      execFileSync('sh', [exportScript], { cwd: gtRepoRoot, env, stdio: 'inherit' });
    }
  }

  const sectionId = args.section
    ? String(args.section).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
    : '';
  const targetRoot = sectionId ? path.join(outDir, 'sections', sectionId) : outDir;
  const currentDir = path.join(targetRoot, 'current');
  const previousDir = path.join(targetRoot, 'previous');
  const layersDir = path.join(targetRoot, 'layers');
  const framesDir = path.join(targetRoot, 'frames');
  const framesPrevDir = path.join(targetRoot, 'frames-previous');
  const sharedFramesDir = path.join(outDir, 'frames');
  const srcLayersDir = path.join(srcDir, 'layers');
  const srcFramesDir = path.join(srcDir, 'frames');
  fs.mkdirSync(currentDir, { recursive: true });
  fs.mkdirSync(previousDir, { recursive: true });
  fs.mkdirSync(layersDir, { recursive: true });
  fs.mkdirSync(framesDir, { recursive: true });
  fs.mkdirSync(framesPrevDir, { recursive: true });
  fs.mkdirSync(sharedFramesDir, { recursive: true });

  // Copy deduplicated shared CSS assets (_style-*.css, _global-*.css) into sharedFramesDir + framesDir
  if (fs.existsSync(srcFramesDir)) {
    for (const f of fs.readdirSync(srcFramesDir)) {
      if (/^_(style|global)-[a-f0-9]+\.css$/i.test(f)) {
        const srcCss = path.join(srcFramesDir, f);
        fs.copyFileSync(srcCss, path.join(sharedFramesDir, f));
        if (framesDir !== sharedFramesDir) {
          fs.copyFileSync(srcCss, path.join(framesDir, f));
        }
      }
    }
  }

  const frameIds = fs.existsSync(srcFramesDir)
    ? fs
        .readdirSync(srcFramesDir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => f.replace(/\.json$/, ''))
        .sort()
    : [];
  const pngFiles = fs.readdirSync(srcDir).filter((f) => f.endsWith('.png')).sort();
  const availableIds = new Set([...frameIds, ...pngFiles.map((f) => f.replace(/\.png$/, ''))]);
  const metaById = new Map(GOAL_TRACKER_META.map((m) => [m.id, m]));
  let orderedIds = [
    ...GOAL_TRACKER_META.map((m) => m.id).filter((id) => availableIds.has(id)),
    ...Array.from(availableIds).sort().filter((id) => !metaById.has(id)),
  ];
  if (args.screens.length > 0) {
    const wanted = new Set(args.screens);
    orderedIds = orderedIds.filter((id) => wanted.has(id));
  }

  const screens = [];
  let rotatedCount = 0;
  let domFrameCount = 0;

  for (const id of orderedIds) {
    const filename = `${id}.png`;
    const srcPath = path.join(srcDir, filename);
    const curPath = path.join(currentDir, filename);
    const prevPath = path.join(previousDir, filename);
    const srcFramePath = path.join(srcFramesDir, `${id}.json`);
    const curFramePath = path.join(framesDir, `${id}.json`);
    const prevFramePath = path.join(framesPrevDir, `${id}.json`);

    let hasFrame = false;
    let hasPreviousFrame = false;
    let frameDims = null;
    let frameCapturedAt = null;
    let frameMtimeMs = 0;

    if (fs.existsSync(srcFramePath)) {
      const srcHash = sha256(srcFramePath);
      if (fs.existsSync(curFramePath)) {
        const curHash = sha256(curFramePath);
        if (curHash !== srcHash) {
          fs.copyFileSync(curFramePath, prevFramePath);
          fs.copyFileSync(srcFramePath, curFramePath);
          rotatedCount++;
        }
      } else {
        fs.copyFileSync(srcFramePath, curFramePath);
      }
      hasPreviousFrame = fs.existsSync(prevFramePath);
      try {
        const fdoc = JSON.parse(fs.readFileSync(curFramePath, 'utf8'));
        if (fdoc && typeof fdoc.bodyHtml === 'string' && fdoc.bodyHtml.length > 0) {
          hasFrame = true;
          domFrameCount++;
          frameDims = { width: fdoc.width || 390, height: fdoc.height || 844 };
          frameCapturedAt = fdoc.capturedAt || null;
          frameMtimeMs = fs.statSync(srcFramePath).mtimeMs;
        }
      } catch {}
    }

    // Only sync fallback PNG when no real DOM frame exists.
    let hasPng = false;
    let hasPrevious = false;
    let pngDims = null;
    let pngMtimeMs = 0;
    if (!hasFrame && fs.existsSync(srcPath)) {
      const srcHash = sha256(srcPath);
      if (fs.existsSync(curPath)) {
        const curHash = sha256(curPath);
        if (curHash !== srcHash) {
          fs.copyFileSync(curPath, prevPath);
          fs.copyFileSync(srcPath, curPath);
          rotatedCount++;
        }
      } else {
        fs.copyFileSync(srcPath, curPath);
      }
      hasPng = true;
      hasPrevious = fs.existsSync(prevPath);
      pngDims = readPngDimensions(curPath);
      pngMtimeMs = fs.statSync(srcPath).mtimeMs;
    } else if (hasFrame && fs.existsSync(curPath)) {
      // Remove stale PNG copy so board serves pure real-component DOM frames.
      fs.rmSync(curPath, { force: true });
    }

    const dims = frameDims || pngDims || { width: 390, height: 844 };
    const mtimeMs = frameMtimeMs || pngMtimeMs || Date.now();
    const meta = metaById.get(id) || {
      id,
      group: id.startsWith('ios_') ? 'ios' : id.startsWith('note') ? 'notes' : id.startsWith('goal') ? 'goals' : id.startsWith('todo') ? 'todo' : 'settings',
      name: id.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      theme: id.endsWith('_dark') ? 'dark' : 'light',
      path: `/${id}`,
      sections: ['Header', 'Main content'],
    };

    let hasLayers = false;
    let layerCount = 0;
    const srcLayerFile = path.join(srcLayersDir, `${id}.json`);
    const dstLayerFile = path.join(layersDir, `${id}.json`);
    if (fs.existsSync(srcLayerFile)) {
      fs.copyFileSync(srcLayerFile, dstLayerFile);
    }
    if (fs.existsSync(dstLayerFile)) {
      try {
        const ldoc = JSON.parse(fs.readFileSync(dstLayerFile, 'utf8'));
        hasLayers = Array.isArray(ldoc.nodes) && ldoc.nodes.length > 0;
        layerCount = ldoc.nodeCount || ldoc.nodes?.length || 0;
      } catch {}
    }

    const classified = classifyPlatformAndFeature(id, meta.group);
    screens.push({
      id,
      group: classified.group,
      feature: classified.feature,
      app: classified.group,
      name: meta.name,
      path: meta.path,
      theme: meta.theme,
      sourceCode: meta.sourceCode,
      howReached: meta.howReached,
      captureKey: meta.captureKey || id.replace(/_dark$/, ''),
      sections: meta.sections,
      capturedAt: frameCapturedAt || formatLocal(new Date(mtimeMs)),
      capturedEpochMs: Math.floor(mtimeMs),
      width: dims.width,
      height: dims.height,
      parts: hasPng ? [filename] : [],
      hasPrevious: hasFrame ? hasPreviousFrame : hasPrevious,
      previousParts: !hasFrame && hasPrevious ? [filename] : [],
      hasLayers,
      layerCount,
      hasFrame,
      hasPreviousFrame,
      ...(sectionId ? { featureSectionId: sectionId } : {}),
    });
  }

  const manifestPath = path.join(outDir, 'manifest.json');
  let oldManifest = null;
  if (fs.existsSync(manifestPath)) {
    try {
      oldManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch {}
  }

  const nowIso = new Date().toISOString();
  const nowLocal = formatLocal(new Date());
  let finalScreens = screens;
  let newFeatures = Array.isArray(oldManifest?.newFeatures) ? [...oldManifest.newFeatures] : [];

  if (sectionId) {
    finalScreens = oldManifest?.screens || [];
    const idx = newFeatures.findIndex((nf) => nf.id === sectionId);
    const existingSection = idx >= 0 ? newFeatures[idx] : null;
    const byId = new Map((existingSection?.screens || []).map((s) => [s.id, s]));
    for (const sc of screens) byId.set(sc.id, sc);
    const defaultTitle =
      args.sectionTitle ||
      existingSection?.title ||
      sectionId
        .split(/[-_]+/)
        .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
        .join(' ');
    const updatedSection = {
      id: sectionId,
      title: defaultTitle,
      createdAt: existingSection?.createdAt || nowLocal,
      updatedAt: nowLocal,
      screens: Array.from(byId.values()),
    };
    if (idx >= 0) newFeatures[idx] = updatedSection;
    else newFeatures.push(updatedSection);
  } else if (args.screens.length > 0 && Array.isArray(oldManifest?.screens) && oldManifest.screens.length > 0) {
    const byId = new Map(oldManifest.screens.map((s) => [s.id, s]));
    for (const sc of screens) byId.set(sc.id, sc);
    const ordered = [];
    for (const m of GOAL_TRACKER_META) {
      if (byId.has(m.id)) {
        ordered.push(byId.get(m.id));
        byId.delete(m.id);
      }
    }
    for (const rest of byId.values()) ordered.push(rest);
    finalScreens = ordered;
  }

  if (args.removeSections.length > 0) {
    const removeSet = new Set(args.removeSections);
    newFeatures = newFeatures.filter((nf) => !removeSet.has(nf.id));
  }

  const manifest = {
    version: 2,
    projectId: 'goal-tracker',
    projectName: 'Goal Tracker',
    updatedAt: nowIso,
    updatedAtLocal: nowLocal,
    outputDir: outDir,
    groups: [
      { id: 'android', label: 'Android', color: '#16a34a' },
      { id: 'ios', label: 'iOS', color: '#2b5fd9' },
    ],
    features: [
      { id: 'android_todo', label: 'To Do', group: 'android', color: '#0d9488' },
      { id: 'android_goals', label: 'Goals', group: 'android', color: '#2563eb' },
      { id: 'android_notes', label: 'Notes', group: 'android', color: '#d97706' },
      { id: 'android_onboarding', label: 'Onboarding & Templates', group: 'android', color: '#8b5cf6' },
      { id: 'android_settings', label: 'Settings, Reminders & Premium', group: 'android', color: '#64748b' },
      { id: 'ios_todo', label: 'To Do', group: 'ios', color: '#0d9488' },
      { id: 'ios_goals', label: 'Goals', group: 'ios', color: '#2563eb' },
      { id: 'ios_notes', label: 'Notes', group: 'ios', color: '#d97706' },
      { id: 'ios_settings', label: 'Settings, Reminders & Premium', group: 'ios', color: '#64748b' },
      { id: 'ios_widgets', label: 'Widgets, Lock Screen & Control Center', group: 'ios', color: '#0284c7' },
      { id: 'ios_siri', label: 'Siri & App Intents', group: 'ios', color: '#7c3aed' },
    ],
    screens: finalScreens,
    newFeatures,
  };

  const tmpPath = `${manifestPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmpPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, manifestPath);

  console.log(
    `[sync-goal-tracker] Synced ${screens.length} screens (${domFrameCount} real Flutter DOM frames, ${rotatedCount} updated)${sectionId ? ` into section "${sectionId}"` : ''} from ${srcDir} -> ${targetRoot}`
  );
}

main();

# Changelog

All notable changes to plugins in `paseo-custom` are documented here.
Each plugin follows independent semantic versioning (`<plugin-id>-vX.Y.Z` Git tags).

## `section-sidebar`

### `0.7.0` (2027-01-02)
- **Workspace context menu**: Replaced opening the edit modal directly on right-click, long-press, or `⋯` with an adaptive context menu (cursor-anchored floating menu on desktop/web with global outside-click, iframe blur, and `Esc` dismissal; touch-friendly action sheet modal on mobile) featuring Rename/Edit, Pin/Unpin, Open in split view, Copy path, Copy branch name, and two-step Archive confirmation.
- **Mark as read / unread & Mark all as read**: Added per-workspace **Mark as read** (including nested subagent workspaces), **Mark as unread** (for `done` workspaces), and **Mark all as read** (across all online-host workspaces, subagents, and standalone sessions with live unread count) via Paseo's native `clearAttention()` / `markUnread()` APIs with graceful fallback on older hosts.

### `0.6.6` (2026-12-31)
- **Keep parent workspaces active while subagents run**: Roll up live `running` and `needs_input` statuses from nested subagent workspaces into their parent workspace row so an idle/waiting parent remains visible in pinned Active sessions with a compact subagent activity badge (`↳ N`), while always preserving an active parent's own status and ignoring finished-but-unread `attention`/`failed` subagents.

### `0.6.5` (2026-12-27)
- **Exclude subagent workspaces from Active sessions**: Keep nested and subagent-only workspaces out of the pinned Active sessions list and status filter counts across all statuses while preserving their collapsible nested rows and activity badge underneath their parent workspace.

### `0.6.4` (2026-12-27)
- **Projectless workspace crash fix (Android / Paseo 0.22.4+)**: Guarded nullable `workspace.project` and `agent.workspace` references across sidebar grouping, project icons, and workspace badges so `managed` / projectless workspaces no longer throw `TypeError: Cannot read property 'key' of null`, and grouped truly root-level projectless workspaces into a single per-host **No project** group.
- **Collapsible nested subagent workspaces**: Displays subagent workspaces directly beneath their parent workspace row as an indented, collapsible list with per-device persisted collapse state, a child-count / running-activity toggle badge, and automatic expansion while searching (while leaving regular worktree workspaces at the top level).
- **Internal sidebar error boundary**: Added a self-contained fallback error view with error details, copy, and retry controls so unexpected render failures never get silently swallowed.

### `0.6.3` (2026-12-27)
- **Prevent status label truncation**: Keep workspace and active-session status labels (`Running`, `실행 중`, etc.) from truncating to ellipsis when paired with branch names and large diff stats by disabling flex-shrinking on status text and allowing branch/host metadata to absorb narrow widths.

### `0.6.2` (2026-12-26)
- **Prevent icon squishing on narrow sidebars**: Fixed CSS Flexbox `flex-shrink` squeezing collapsible chevrons, remote-host badge icons, project icons, and row icons on narrow desktop/Electron sidebars when long project or section titles truncate.

### `0.6.1` (2026-12-25)
- **Plugin icon**: Added a 512×512 PNG manifest icon (`assets/icon.png`) styled as a cohesive sky-blue squircle depicting the collapsible section and project hierarchy.

### `0.6.0` (2026-12-24)
- **Sidebar sorting modes (preserving custom order)**: Added 6 device-persisted sorting modes—Default custom order (`ListOrdered`), Needs attention (`BellRing`, demoting offline-host stale indicators), Newest (`ClockArrowDown`), Oldest (`ClockArrowUp`), Name A–Z (`ArrowDownAZ`), and Name Z–A (`ArrowDownZA`) with natural numeric collation—applied to projects within each section, workspaces within each project, and standalone orphan agents without ever overwriting saved custom drag-and-drop order (drag reordering is automatically paused outside Default mode).
- **Compact icon sort bar & live mode labels**: Added a bottom-toolbar Sort trigger button (reflecting the active sort mode's icon with a hover tooltip) that opens a single-row 6-icon sort strip with an instant hover/active mode header label for desktop and mobile clarity.

### `0.5.0` (2026-12-21)
- **OS folder picker & inline directory browser**: Added a **Browse** button inside the Add Project modal that opens the native OS folder dialog on desktop local hosts (macOS Finder `choose folder`, Windows PowerShell `FolderBrowserDialog`, Linux `zenity`/`kdialog`) and falls back automatically to an inline directory browser (parent/home navigation, folder filter, hidden-folder toggle, and `.git` badges) on mobile, remote hosts, or unsupported environments.
- **Bottom toolbar layout**: Moved **Add project** right beside **Add section** on the left side of the bottom sidebar toolbar.
- **Sidebar background inheritance**: Removed hardcoded `surface0` fills from the sidebar root and pinned Active sessions container so the sidebar seamlessly inherits Paseo's native `surfaceSidebar` canvas on both desktop and mobile.
- **Android project icon rendering & native fallback**: Switched plugin icon rendering to direct `<Icon>` and memoized `<Image>` without clipping wrappers, stripped Illustrator `enable-background` root SVG styles, and added Paseo's native `<ProjectIcon>` as a fallback when the local scanner finds no favicon (e.g. remote hosts).

### `0.4.0` (2026-12-20)
- **Custom project icons (with 64px auto-resizing)**: Added a per-project icon editor (reachable from Manage project → Change icon) supporting Lucide icon presets + colors, emojis, and custom images (web file picker with 64×64 client Canvas downscaling + local path with macOS `sips` 64px PNG downscaling + SVG normalization, instant revision cache sync across Mac/Android/iOS, and Restore default).
- **Inline active-session status filtering**: Integrated right-aligned compact status filter chips (running spinner/colored dots + counts) and a clickable total All chip directly into the pinned Active sessions header so each status (`needs_input`, `failed`, `attention`, `running`) can be filtered in one tap without adding a second row.
- **Bottom sidebar toolbar & toast icon cleanup**: Moved the Add section / Add project / Search / Settings toolbar (and search input) to the bottom of the sidebar, and replaced the quick-assign toast's `Sparkles` icon with `Layers`.
- **Android Korean/CJK IME fix**: Switched all modal, search, and settings `TextInput` fields to uncontrolled `defaultValue` + ref inputs so Android Hangul IME composition no longer splits jamo.
- **Split View sidebar coordination**: Publishes a ref-counted runtime Symbol presence signal while `SectionedSidebarView` is mounted so `split-view` can automatically hide its redundant header row.

### `0.3.1` (2026-12-20)
- **Mobile & relay SVG icon normalization**: Added SVG normalization (`prepareSvgForPluginIcon`) that strips leading XML declarations/comments/DOCTYPEs, inlines safe CSS class rules from `<style>` blocks (skipping nested at-rules like `@media`), fills missing root `width`/`height` attributes from `viewBox`, and falls back to mobile-renderable raster icons (including PWA PNGs) when an SVG still cannot pass validation.
- **Batched icon loading & relay reconnect recovery**: Replaced simultaneous per-project icon RPC bursts with a single `project.icons.batch` RPC backed by a server-side TTL cache, gated client queries on online host status via `useHosts()`, and added automatic recovery refetching after relay reconnects.

### `0.3.0` (2026-12-19)
- **Direct project creation with section selection**: Added a `+` button in the sidebar toolbar and on each section header to register projects directly via `project.create` RPC (supporting local `~` expansion, remote hosts via `hosts.json`, base-folder quick-fill suggestions, and sanitized JSON CLI error messages) and immediately assign them to the chosen section or Unassigned.
- **Bottom quick-assign toast**: Added a bottom-docked quick-assign card for newly created unassigned projects added through Paseo's stock UI, with one-tap section chips, multi-project queueing, and automatic filtering of initial hydration, host reconnects, bulk syncs, auto-categorized projects, and modal-created projects.
- **Pinned active sessions overview**: Added a collapsible, top-pinned Active sessions section (with bounded internal scrolling and non-truncating status labels) showing online-host running, failed, attention, and input-needed sessions across projects, sorted by urgency and auto-hidden when idle.

### `0.2.0` (2026-12-15)
- **Running status visibility**: Separated running workspaces/sessions with a theme-aware blue indicator (`#38bdf8` dark / `#0284c7` light), rotating mini spinner, bold status label, pulsing overlay dot, and pulsing running dot on collapsed project/section headers while keeping green for `done`.
- **Waiting status support (Paseo 0.21+)**: Added `waiting` and default fallback styling using `theme.colors.foregroundMuted` (legible in both dark and light themes), `Clock` fallback icon, and safe comparator fallbacks.
- **Remote host actions**: Enabled renaming/deleting remote host projects and renaming remote sessions via `hosts.json` endpoint resolution (`--host`) with redacted CLI error messages.
- **Mobile & relay project icons**: Fixed project icons on Android/iOS and relay clients by checking daemon `projects.json` ownership, rendering validated SVGs via Paseo's native `<Icon>` component, and retrying transient relay RPC errors.

### `0.1.0` (2026-12-09)
- Initial release with custom collapsible sections, drag-and-drop project/workspace reordering, right-click editing, multi-host filtering, automatic project icons, optional path-based auto-categorization, optional `split-view` integration, and EN/KO/JA localization.

## `split-view`

### `0.1.3` (2026-12-27)
- **Projectless workspace safety & parent project name inheritance**: Guarded nullable `workspace.project` and `agent.workspace` references in the Session Picker and resolved inherited parent workspace project names cleanly for `managed` subagent workspaces.

### `0.1.2` (2026-12-25)
- **Plugin icon**: Added a 512×512 PNG manifest icon (`assets/icon.png`) styled as a cohesive violet squircle featuring the split two-pane `Columns2` glyph.

### `0.1.1` (2026-12-20)
- **Compact sidebar header sizing**: Replaced Paseo's default oversized `<SidebarRow>` with a compact custom header button aligned to `section-sidebar`'s typography, icon size, and spacing.
- **Auto-hide with custom sidebar**: Subscribes to the zero-cross-import runtime Symbol presence bridge and hides the top Split View header item automatically whenever `SectionedSidebarView` is active (reappearing automatically if the user switches back to Paseo's stock sidebar).

### `0.1.0` (2026-12-09)
- Initial release supporting native side-by-side workspace panes from the Command Center, default sidebar, and optional `section-sidebar` runtime bridge with EN/KO/JA localization.

## `generative-ui`

### `0.1.1` (2026-12-25)
- **Plugin icon**: Added a 512×512 PNG manifest icon (`assets/icon.png`) styled as a cohesive mint squircle featuring the `Sparkles` glyph.

### `0.1.0` (2026-12-15)
- Initial release enabling any Paseo LLM provider to render visual Generative UI widgets (inline SVG diagrams, charts, gauges, calculators, sliders, simulators, and live previews) directly inside chat replies using `generative-ui` code blocks and Paseo's sandboxed `HtmlFrame`.
- Off by default with zero prompt or tool injection when disabled; configurable per chat via the composer toggle or the native `Generative UI` pill above the input box (colored icon when on, muted monochrome when off) with automatic idle-session reload, plus global defaults in plugin settings and EN/KO/JA localization.

## `usage-sidebar`

### `0.3.0` (2027-01-02)
- **Companion weekly percentage beside 5h meters**: Automatically displays the matching account's overall weekly percentage right beside each pinned 5-hour meter (e.g. `42% · W 18%` / `42% · 주 18%` / `42% · 週 18%` with independent tone coloring and Used/Remaining mode support, plus inline `42%·18%` in collapsed summary), keeping the single compact progress bar, suppressing duplicates when the weekly window is already pinned separately, and adding a `Show weekly beside 5h limit` toggle in Settings (enabled by default).

### `0.2.0` (2026-12-25)
- **Collapsed single-row provider summary**: Collapsing the sidebar footer widget now hides the gauge icon and title and displays compact inline per-provider percentages (grouped by account as `[icon] 42%·18%` with full Used/Remaining and tone coloring) on a single row to save vertical space on compact screens.
- **Plugin icon**: Added a 512×512 PNG manifest icon (`assets/icon.png`) styled as a cohesive amber squircle featuring the `Gauge` glyph.

### `0.1.0` (2026-12-21)
- Initial release adding resident multi-provider usage mini-meters to the Paseo sidebar footer with provider SVG icons, progress bars, optional pace markers, inline reset countdowns beside item names, and localized period labels (`5h`/`5시간`/`5時間`, `Weekly`/`주간`/`週間`, `Monthly`/`월간`/`月間`, including `Rolling` windows).
- Clicking the header or any mini-meter opens a native Paseo `<Modal>` overview (with optional full-screen dashboard expansion and Command Center shortcut) supporting Used % / Remaining % switching, manual `--refresh`, pinning and reordering windows, inline renaming of pinned items (Android Hangul IME safe), hiding/unhiding accounts, and EN/KO/JA localization.

## `prompt-suggestions`

### `0.2.0` (2026-12-27)
- **Per-provider lightweight model selection**: Automatically selects each provider's latest lightweight model (latest non-legacy Haiku for Claude, `mini`/`luna` for Codex, `flash-lite`/`flash`/`helium` for Antigravity/Gemini) without ever falling back to a different provider, with per-provider model overrides (`Auto`, `Disabled`, or explicit model) in Settings → Prompt Suggestions.
- **Unconfigured provider notice pill**: Shows a dismissible notice pill linking directly to Settings when an active session uses a provider without a built-in lightweight default (such as OpenCode Go) instead of silently failing or cross-calling another provider.
- **Subagent exclusion**: Skips prediction generation, RPC regeneration, and composer pill rendering on child subagents and background agents.
- **Workspace-scoped helper agents**: Spawns hidden prediction helper agents inside the existing workspace (`paseo.workspaces.ref(workspaceId).agents.create`) instead of passing raw `cwd`, preventing Paseo from auto-registering git worktrees as duplicate projects.

### `0.1.2` (2026-12-26)
- **Filter provider & system error outputs**: Rejected rate-limit, quota, and `[System Error]` messages from helper agent outputs so provider errors are never shown as clickable `Tab` prompt suggestions.

### `0.1.1` (2026-12-25)
- **Plugin icon**: Added a 512×512 PNG manifest icon (`assets/icon.png`) styled as a cohesive coral squircle featuring a Tab-accept pill glyph.

### `0.1.0` (2026-12-24)
- **Composer next-prompt predictions**: Automatically predicts the user's likely follow-up prompt whenever an interactive agent finishes a turn (`agent.turn.after`) and displays a clickable suggestion pill directly above the composer input box (`addComposerPillItem`) with zero extra API keys (uses Paseo's hidden `background: true, autoArchive: true` helper agent with automatic fastest-model selection or a user-chosen `provider/model`).
- **`Tab` acceptance & re-appear on clear**: Press `Tab` (customizable in Settings → Shortcuts, shown as a native `<Shortcut>` keycap) or click the pill to fill and focus the composer; hides automatically while typing, reappears if you clear the input box, clears on the next turn (`agent.turn.before`), and dismisses explicitly via `X`.
- **Multilingual detection & settings**: Detects Korean, Japanese, and English from the latest user turn (stripping short quoted snippets, code blocks, URLs, and pasted error logs) and prompts natively in the detected language matching the user's tone, with Settings for enable/disable, model selection, language override, loading indicator, timeout, Command Center regeneration, and full EN/KO/JA localization.

## `remote-preview`

### `0.1.1` (2026-12-27)
- **Unified composer pill layout**: Redesigned the composer preview pill into a single rounded capsule matching Paseo's native pill geometry, placing the desktop local-host hide button (`MonitorOff`) and dismiss button (`X`) inside the pill behind a thin vertical divider with inline expanding hover labels (`Hide locally`/`Dismiss`, `로컬 숨김`/`닫기`, `ローカル非表示`/`閉じる`) that never clip inside Paseo's horizontal pill bar.

### `0.1.0` (2026-12-26)
- **Bundled HTML file viewer & dynamic asset bridge**: Adds a **Bundled HTML Preview** file panel for `.html`/`.htm` files that inlines local images (`<img>`, `srcset`, CSS `url()`, `file://`, root-relative paths, favicons, SVG `<image>`), CSS (`@import`), fonts, and local JS, plus a runtime dynamic asset bridge (`preview.html.asset`) that streams JS-loaded images and `fetch()` assets on demand over Paseo RPC with live loading badges and error reporting.
- **Remote Preview workspace panel & tunnels**: Adds a workspace panel for opening any host `.html` path (with bare-filename auto-lookup across recent chats, workspace subfolders, and temp directories), auto-detecting recent chat/tool HTML & `localhost` links, and exposing local ports or static folders via private **Tailscale Serve** or **Cloudflare Quick Tunnel**.
- **Zero-friction composer pill & per-device local-host hiding**: Shows a one-tap composer preview pill when a chat references an HTML file or `localhost` server, always enabled on mobile and toggleable per local host on desktop via one-click hide or Settings → Remote Preview, with EN/KO/JA localization and a cohesive 512×512 plugin icon.

## `git-tree`

### `0.1.1` (2026-12-28)
- **Opt-in Explorer auto-open for Git workspaces**: Added an off-by-default setting (`autoPinInExplorer`) that automatically pins the **Git Tree** tab in the background when the Explorer side panel opens on workspaces containing a Git repository (including nested repositories via lightweight `git.tree.has_repo` detection), while remembering manually closed tabs per device with a reset action in Settings.

### `0.1.0` (2026-12-27)
- **Read-only Git Tree & Commit Graph side panel**: Adds a workspace panel for Paseo's Explorer side panel and main workspace tabs (`locations: ["explorer", "workspace"]`) with a seamless SVG commit/branch graph, HEAD/branch/tag/stash ref badges, working-tree status summary, search (hash/author/subject, Android IME safe), pagination, and Command Center shortcut.
- **Hierarchical branch & worktree filter tree**: Includes quick All / HEAD scope filters plus an expandable drawer grouping local and remote branches by `/` folders (with ahead/behind counts), worktrees, tags, and stashes, plus automatic nested Git repository discovery (depth 2, multi-repo switcher) for non-git root workspaces.
- **Commit detail & inline unified diff inspector**: Clicking any commit shows full message, hash copy, clickable parent hashes, changed files (`A`/`M`/`D`/`R`, `+/-` stats), and expandable per-file unified diffs, with EN/KO/JA localization, settings, and a cohesive 512×512 plugin icon.

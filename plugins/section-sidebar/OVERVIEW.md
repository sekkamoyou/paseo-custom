Section Sidebar organizes Paseo projects and their workspaces into custom collapsible sections in a single sidebar view, such as Work and Personal, with drag-and-drop reordering and multi-host session visibility.

## How it works

When any sessions are running or need attention, a collapsible Active sessions overview appears at the top of the sidebar with all matching workspaces and standalone sessions across projects, sorted by urgency, while keeping sessions in their normal project sections below. Projects are grouped under custom sections that you create, rename, reorder, and delete directly from the sidebar or Settings. Sort projects and workspaces from the bottom toolbar using Default (saved custom drag order), Attention, Newest, Oldest, or Name A–Z/Z–A; switching to another sort mode never overwrites the saved custom order, and drag-and-drop remains available in Default mode. Add a project directly from the sidebar toolbar or the + button on any section header, choosing its folder path, host, base-folder suggestion, and destination section. On desktop local hosts, Browse opens the native OS folder picker (macOS Finder, Windows PowerShell, or Linux zenity/kdialog); on mobile, compact layouts, unsupported environments, or remote hosts it automatically falls back to an inline directory browser with folder navigation, filtering, hidden-folder toggle, and one-click selection. Projects created through Paseo's standard UI appear in a bottom quick-assign toast where you can assign them to a section or dismiss them without leaving the sidebar. Each project can also use a custom icon—a preset Lucide icon with a color, an emoji, or a local image automatically resized to 64px—chosen from the project actions menu. Drag projects up or down to reorder them within a section, or drag them onto another section header or project to move them across sections. Workspaces inside each project can also be reordered by dragging. Right-click any section, project, workspace, or standalone session to edit, rename, pin, archive, or remove it from Paseo. Unassigned projects appear under Unassigned at the bottom so nothing is hidden.

## Setup

After enabling the plugin, select **Section Sidebar** in **Settings -> Sidebar -> Sidebar view**. Requires Paseo 0.20.2 or later.

## Capabilities and settings

- Custom sections with configurable name, icon, and color, stored in host-scoped plugin settings so they stay synced across clients connected to the same daemon.
- Multi-host filter bar and cross-host project, workspace, and standalone session listing, including adding projects to local or configured remote hosts with a section preselected from the sidebar.
- Native OS folder picker on desktop local hosts (macOS Finder, Windows PowerShell, Linux zenity/kdialog) with automatic fallback to an inline directory browser on mobile, compact layouts, unsupported environments, and remote hosts; inline browser supports folder filtering, hidden-folder toggle, parent/home navigation, and one-click folder selection.
- Bottom quick-assign toast for projects created via Paseo's standard UI, with one-tap section assignment and multi-project queue support.
- Automatic project icon discovery from HTML icon links, web manifests, and project asset directories, with monogram fallback.
- Per-project custom icons: preset Lucide icons with a color, emoji, or custom images automatically resized to 64px (with SVG normalization and mobile-renderable raster fallback).
- Optional path-based auto-categorization rules (disabled by default) matching project root paths such as `~/Git` or `/Users/name/Dev`. Manual project assignments always take precedence over automatic rules.
- Optional workspace row badge showing the assigned section when using the default sidebar.
- Collapsible top Active sessions overview listing running and attention-needing sessions across all projects, with urgency-aware accent colors and counts.
- Sidebar sorting modes (Default, Attention, Newest, Oldest, Name A–Z/Z–A) that preserve the saved custom drag-and-drop order when switching modes.
- Device-local collapse state and sort mode for sections and projects.
- Interface localized in English, Korean, and Japanese based on Paseo's language setting.

Section Sidebar organizes Paseo projects and their workspaces into custom collapsible sections in a single sidebar view, such as Work and Personal, with drag-and-drop reordering and multi-host session visibility.

## How it works

Projects are grouped under custom sections that you create, rename, reorder, and delete directly from the sidebar or Settings. Drag projects up or down to reorder them within a section, or drag them onto another section header or project to move them across sections. Workspaces inside each project can also be reordered by dragging. Right-click any section, project, workspace, or standalone session to edit, rename, pin, archive, or remove it from Paseo. Unassigned projects appear under Unassigned at the bottom so nothing is hidden.

## Setup

After enabling the plugin, select **Section Sidebar** in **Settings -> Sidebar -> Sidebar view**. Requires Paseo 0.20.2 or later.

## Capabilities and settings

- Custom sections with configurable name, icon, and color, stored in host-scoped plugin settings so they stay synced across clients connected to the same daemon.
- Multi-host filter bar and cross-host project, workspace, and standalone session listing.
- Automatic project icon discovery from HTML icon links, web manifests, and project asset directories, with monogram fallback.
- Optional path-based auto-categorization rules (disabled by default) matching project root paths such as `~/Git` or `/Users/name/Dev`. Manual project assignments always take precedence over automatic rules.
- Optional workspace row badge showing the assigned section when using the default sidebar.
- Device-local collapse state for sections and projects.
- Interface localized in English, Korean, and Japanese based on Paseo's language setting.

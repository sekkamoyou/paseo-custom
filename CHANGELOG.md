# Changelog

All notable changes to plugins in `paseo-custom` are documented here.
Each plugin follows independent semantic versioning (`<plugin-id>-vX.Y.Z` Git tags).

## `section-sidebar`

### `0.2.0` (2026-12-15)
- **Running status visibility**: Separated running workspaces/sessions with a theme-aware blue indicator (`#38bdf8` dark / `#0284c7` light), rotating mini spinner, bold status label, pulsing overlay dot, and pulsing running dot on collapsed project/section headers while keeping green for `done`.
- **Waiting status support (Paseo 0.21+)**: Added `waiting` and default fallback styling using `theme.colors.foregroundMuted` (legible in both dark and light themes), `Clock` fallback icon, and safe comparator fallbacks.
- **Remote host actions**: Enabled renaming/deleting remote host projects and renaming remote sessions via `hosts.json` endpoint resolution (`--host`) with redacted CLI error messages.
- **Mobile & relay project icons**: Fixed project icons on Android/iOS and relay clients by checking daemon `projects.json` ownership, rendering validated SVGs via Paseo's native `<Icon>` component, and retrying transient relay RPC errors.

### `0.1.0` (2026-12-09)
- Initial release with custom collapsible sections, drag-and-drop project/workspace reordering, right-click editing, multi-host filtering, automatic project icons, optional path-based auto-categorization, optional `split-view` integration, and EN/KO/JA localization.

## `split-view`

### `0.1.0` (2026-12-09)
- Initial release supporting native side-by-side workspace panes from the Command Center, default sidebar, and optional `section-sidebar` runtime bridge with EN/KO/JA localization.

## `generative-ui`

### `0.1.0` (2026-12-15)
- Initial release enabling any Paseo LLM provider to render visual Generative UI widgets (inline SVG diagrams, charts, gauges, calculators, sliders, simulators, and live previews) directly inside chat replies using `generative-ui` code blocks and Paseo's sandboxed `HtmlFrame`.
- Off by default with zero prompt or tool injection when disabled; configurable per chat via the composer toggle or the native `Generative UI` pill above the input box (colored icon when on, muted monochrome when off) with automatic idle-session reload, plus global defaults in plugin settings and EN/KO/JA localization.

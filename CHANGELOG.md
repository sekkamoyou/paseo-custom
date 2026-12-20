# Changelog

All notable changes to plugins in `paseo-custom` are documented here.
Each plugin follows independent semantic versioning (`<plugin-id>-vX.Y.Z` Git tags).

## `section-sidebar`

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

### `0.1.0` (2026-12-09)
- Initial release supporting native side-by-side workspace panes from the Command Center, default sidebar, and optional `section-sidebar` runtime bridge with EN/KO/JA localization.

## `generative-ui`

### `0.1.0` (2026-12-15)
- Initial release enabling any Paseo LLM provider to render visual Generative UI widgets (inline SVG diagrams, charts, gauges, calculators, sliders, simulators, and live previews) directly inside chat replies using `generative-ui` code blocks and Paseo's sandboxed `HtmlFrame`.
- Off by default with zero prompt or tool injection when disabled; configurable per chat via the composer toggle or the native `Generative UI` pill above the input box (colored icon when on, muted monochrome when off) with automatic idle-session reload, plus global defaults in plugin settings and EN/KO/JA localization.

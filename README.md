# paseo-custom

**English** | [한국어](./README.ko.md) | [日本語](./README.ja.md)

Custom plugins monorepo for [Paseo](https://paseo.sh). Each directory under `plugins/` is an independent Paseo plugin that can be installed selectively.

## Plugins

| Plugin | Path | Description |
| --- | --- | --- |
| `section-sidebar` | [`plugins/section-sidebar`](./plugins/section-sidebar) | Organizes projects and workspaces into custom collapsible sections (e.g. Work / Personal) with drag-and-drop reordering, right-click editing, multi-host filtering, automatic project icons, per-project custom icons (preset icon with color, emoji, or 64px auto-resized image), optional path-based auto-categorization, direct project creation with section selection and folder browsing (native OS folder picker on desktop plus inline directory browser fallback), a bottom quick-assign toast for projects added via Paseo's stock UI, a pinned Active sessions overview, sidebar sorting modes (Default custom order, Attention, Newest, Oldest, Name A–Z/Z–A) that preserve saved custom order, and EN/KO/JA localization. |
| `split-view` | [`plugins/split-view`](./plugins/split-view) | Opens sessions side by side in Paseo’s native workspace panes from the Command Center or default sidebar. |
| `generative-ui` | [`plugins/generative-ui`](./plugins/generative-ui) | Lets any model provider render visual Generative UI widgets (SVG diagrams, charts, gauges, calculators, sliders, simulators, and live previews) directly inline in chat from `generative-ui` code blocks. Off by default with zero prompt or tool injection when off, configurable in settings, with a composer toggle, a `Generative UI` status pill above the input box (colored icon when on, monochrome when off), and sandboxed `HtmlFrame` rendering. |
| `usage-sidebar` | [`plugins/usage-sidebar`](./plugins/usage-sidebar) | Shows resident multi-provider usage mini-meters in the sidebar footer with provider SVG icons, progress bars, optional pace markers, reset countdowns beside item names, custom pinned item names, and localized period labels (`5h`, `Weekly`, `Monthly`, `Rolling`). Clicking the header or any meter opens a native modal overview with an optional full-screen dashboard, Used/Remaining % switching, manual refresh, pinning/reordering, inline renaming of pinned items, and hiding/unhiding accounts; localized in EN/KO/JA. |
| `prompt-suggestions` | [`plugins/prompt-suggestions`](./plugins/prompt-suggestions) | Predicts the user's likely next follow-up prompt when an interactive agent finishes a turn and shows a clickable suggestion pill above the composer. Press `Tab` or click the pill to fill and focus the composer; hides while typing, returns when cleared, and is customizable in Settings → Shortcuts. Uses Paseo's hidden `background: true, autoArchive: true` helper agent with automatic fastest-model selection or a chosen `provider/model`, detects Korean/Japanese/English from the latest user turn and prompts natively in that language, and includes EN/KO/JA localization. |
| `remote-preview` | [`plugins/remote-preview`](./plugins/remote-preview) | Previews `.html`/`.htm` files in a bundled HTML file viewer with inlined images, CSS, fonts, and local JS plus a runtime dynamic asset bridge, and opens any host HTML path or `localhost` server in a workspace panel via private Tailscale Serve or Cloudflare Quick Tunnel. Shows a one-tap composer preview pill when a chat references an HTML file or local server, with per-device local-host hiding and EN/KO/JA localization. |
| `git-tree` | [`plugins/git-tree`](./plugins/git-tree) | Read-only Git history panel for Explorer and workspace tabs with a seamless SVG commit graph, branch/worktree/tag/stash drawer, working-tree status summary, hash/author/message search, commit detail with inline file diffs, automatic nested repository discovery, and EN/KO/JA localization. |

With Section Sidebar and Split View enabled, Section Sidebar adds **Open in split view** to workspace and standalone session rows. Each plugin can be installed and used independently.

## Installation

Enable plugins on your Paseo daemon first (once):

```bash
paseo daemon config set pluginsEnabled true
```

### Install from Paseo App (Settings → Plugins → Install from source)

Paste the source string for any plugin you want:

- `git:sekkamoyou/paseo-custom:plugins/section-sidebar`
- `git:sekkamoyou/paseo-custom:plugins/split-view`
- `git:sekkamoyou/paseo-custom:plugins/generative-ui`
- `git:sekkamoyou/paseo-custom:plugins/usage-sidebar`
- `git:sekkamoyou/paseo-custom:plugins/prompt-suggestions`
- `git:sekkamoyou/paseo-custom:plugins/remote-preview`
- `git:sekkamoyou/paseo-custom:plugins/git-tree`

### Install from CLI (GitHub)

```bash
paseo plugin add git:sekkamoyou/paseo-custom:plugins/section-sidebar
paseo plugin enable section-sidebar

paseo plugin add git:sekkamoyou/paseo-custom:plugins/split-view
paseo plugin enable split-view

paseo plugin add git:sekkamoyou/paseo-custom:plugins/generative-ui
paseo plugin enable generative-ui

paseo plugin add git:sekkamoyou/paseo-custom:plugins/usage-sidebar
paseo plugin enable usage-sidebar

paseo plugin add git:sekkamoyou/paseo-custom:plugins/prompt-suggestions
paseo plugin enable prompt-suggestions

paseo plugin add git:sekkamoyou/paseo-custom:plugins/remote-preview
paseo plugin enable remote-preview

paseo plugin add git:sekkamoyou/paseo-custom:plugins/git-tree
paseo plugin enable git-tree
```

### Install from a local clone

```bash
paseo plugin add /path/to/paseo-custom/plugins/section-sidebar
paseo plugin enable section-sidebar

paseo plugin add /path/to/paseo-custom/plugins/split-view
paseo plugin enable split-view

paseo plugin add /path/to/paseo-custom/plugins/generative-ui
paseo plugin enable generative-ui

paseo plugin add /path/to/paseo-custom/plugins/usage-sidebar
paseo plugin enable usage-sidebar

paseo plugin add /path/to/paseo-custom/plugins/prompt-suggestions
paseo plugin enable prompt-suggestions

paseo plugin add /path/to/paseo-custom/plugins/remote-preview
paseo plugin enable remote-preview

paseo plugin add /path/to/paseo-custom/plugins/git-tree
paseo plugin enable git-tree
```

After enabling `section-sidebar`, select **Section Sidebar** (**섹션 사이드바** / **セクションサイドバー**) in **Settings → Sidebar → Sidebar view**. After enabling `generative-ui`, Generative UI is **OFF by default**. Turn it on per chat with the **Generative UI** toggle in the composer or by clicking the **Generative UI** pill above the input box, or enable **Enable Generative UI by default** in **Settings → Plugins → Generative UI**.

## Updating

Plugins installed from GitHub (`git:sekkamoyou/paseo-custom:...`) automatically detect new commits and release tags (`<plugin-id>-vX.Y.Z`) in **Settings → Plugins** or via CLI:

```bash
paseo plugin update --check --all
paseo plugin update section-sidebar
paseo plugin update split-view
paseo plugin update generative-ui
paseo plugin update usage-sidebar
paseo plugin update prompt-suggestions
paseo plugin update remote-preview
paseo plugin update git-tree
```

Local directory installs are updated directly with `paseo plugin reload <plugin-id>`. See [CHANGELOG.md](./CHANGELOG.md) for release history.

## Development

Each plugin is self-contained inside `plugins/<plugin-id>/`:

```bash
cd plugins/section-sidebar
bun install
bun test
bun run typecheck
paseo plugin reload section-sidebar
```

## License

[MIT](./LICENSE)

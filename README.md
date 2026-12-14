# paseo-custom

**English** | [한국어](./README.ko.md) | [日本語](./README.ja.md)

Custom plugins monorepo for [Paseo](https://paseo.sh). Each directory under `plugins/` is an independent Paseo plugin that can be installed selectively.

## Plugins

| Plugin | Path | Description |
| --- | --- | --- |
| `section-sidebar` | [`plugins/section-sidebar`](./plugins/section-sidebar) | Organizes projects and workspaces into custom collapsible sections (e.g. Work / Personal) with drag-and-drop reordering, right-click editing, multi-host filtering, automatic project icons, optional path-based auto-categorization, and EN/KO/JA localization. |
| `split-view` | [`plugins/split-view`](./plugins/split-view) | Opens sessions side by side in Paseo’s native workspace panes from the Command Center or default sidebar. |

With both plugins enabled, Section Sidebar adds **Open in split view** to workspace and standalone session rows. Each plugin can be installed and used independently.

## Installation

Enable plugins on your Paseo daemon first (once):

```bash
paseo daemon config set pluginsEnabled true
```

### Install from Paseo App (Settings → Plugins → Install from source)

Paste the source string for any plugin you want:

- `git:sekkamoyou/paseo-custom:plugins/section-sidebar`
- `git:sekkamoyou/paseo-custom:plugins/split-view`

### Install from CLI (GitHub)

```bash
paseo plugin add git:sekkamoyou/paseo-custom:plugins/section-sidebar
paseo plugin enable section-sidebar

paseo plugin add git:sekkamoyou/paseo-custom:plugins/split-view
paseo plugin enable split-view
```

### Install from a local clone

```bash
paseo plugin add /path/to/paseo-custom/plugins/section-sidebar
paseo plugin enable section-sidebar

paseo plugin add /path/to/paseo-custom/plugins/split-view
paseo plugin enable split-view
```

After enabling `section-sidebar`, select **Section Sidebar** (**섹션 사이드바** / **セクションサイドバー**) in **Settings → Sidebar → Sidebar view**.

## Updating

Plugins installed from GitHub (`git:sekkamoyou/paseo-custom:...`) automatically detect new commits and release tags (`<plugin-id>-vX.Y.Z`) in **Settings → Plugins** or via CLI:

```bash
paseo plugin update --check --all
paseo plugin update section-sidebar
paseo plugin update split-view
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

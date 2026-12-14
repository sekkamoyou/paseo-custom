# paseo-custom

[English](./README.md) | [한국어](./README.ko.md) | **日本語**

[Paseo](https://paseo.sh) 向けのカスタムプラグイン・モノレポです。`plugins/` 配下の各ディレクトリは独立した Paseo プラグインになっており、必要なものだけを選んでインストールできます。

## プラグイン一覧

| プラグイン | パス | 説明 |
| --- | --- | --- |
| `section-sidebar` | [`plugins/section-sidebar`](./plugins/section-sidebar) | プロジェクトとワークスペースを仕事・個人などの折りたたみ可能なカスタムセクションに整理します。ドラッグ＆ドロップによる並び替え・セクション移動、右クリック編集、マルチホストフィルター、プロジェクトアイコン自動検出、パスベースの自動分類（デフォルト無効）、英語・韓国語・日本語に対応しています。 |
| `split-view` | [`plugins/split-view`](./plugins/split-view) | コマンドセンターや標準サイドバーから、別のセッションを Paseo 標準のワークスペースペインに並べて開きます。 |

両方のプラグインを有効にすると、セクションサイドバーのワークスペースと独立セッションに **分割ビューで開く** が追加されます。各プラグインは単独でもインストールして使用できます。

## インストール

まず Paseo デーモンでプラグイン機能を有効にします（初回のみ）：

```bash
paseo daemon config set pluginsEnabled true
```

### Paseo アプリからインストール (Settings → Plugins → Install from source)

インストールしたいプラグインのソース文字列を貼り付けてください：

- `git:sekkamoyou/paseo-custom:plugins/section-sidebar`
- `git:sekkamoyou/paseo-custom:plugins/split-view`

### CLI から GitHub 経由でインストール

```bash
paseo plugin add git:sekkamoyou/paseo-custom:plugins/section-sidebar
paseo plugin enable section-sidebar

paseo plugin add git:sekkamoyou/paseo-custom:plugins/split-view
paseo plugin enable split-view
```

### ローカルクローンからインストール

```bash
paseo plugin add /path/to/paseo-custom/plugins/section-sidebar
paseo plugin enable section-sidebar

paseo plugin add /path/to/paseo-custom/plugins/split-view
paseo plugin enable split-view
```

`section-sidebar` を有効にしたあと、**Settings → Sidebar → Sidebar view** で **セクションサイドバー** を選択すると適用されます。

## アップデート

GitHub ソース (`git:sekkamoyou/paseo-custom:...`) からインストールしたプラグインは、新しいコミットやリリースタグ (`<plugin-id>-vX.Y.Z`) がプッシュされると **Settings → Plugins** または CLI から自動的に更新を検出します：

```bash
paseo plugin update --check --all
paseo plugin update section-sidebar
paseo plugin update split-view
```

ローカルディレクトリからインストールしている場合は `paseo plugin reload <plugin-id>` で即時反映できます。変更履歴は [CHANGELOG.md](./CHANGELOG.md) を参照してください。

## 開発

各プラグインは `plugins/<plugin-id>/` 内で独立して管理されています：

```bash
cd plugins/section-sidebar
bun install
bun test
bun run typecheck
paseo plugin reload section-sidebar
```

## ライセンス

[MIT](./LICENSE)

# paseo-custom

[English](./README.md) | [한국어](./README.ko.md) | **日本語**

[Paseo](https://paseo.sh) 向けのカスタムプラグイン・モノレポです。`plugins/` 配下の各ディレクトリは独立した Paseo プラグインになっており、必要なものだけを選んでインストールできます。

## プラグイン一覧

| プラグイン | パス | 説明 |
| --- | --- | --- |
| `section-sidebar` | [`plugins/section-sidebar`](./plugins/section-sidebar) | プロジェクトとワークスペースを仕事・個人などの折りたたみ可能なカスタムセクションに整理します。ドラッグ＆ドロップによる並び替え・セクション移動、右クリック編集、マルチホストフィルター、プロジェクトアイコン自動検出、プロジェクト別カスタムアイコン（色付きプリセットアイコン・絵文字・自動で64pxに縮小される画像）、パスベースの自動分類（デフォルト無効）、セクションを選んでのプロジェクト直接追加とフォルダー参照（デスクトップのネイティブ OS フォルダー選択とインラインフォルダーブラウザーへのフォールバック）、Paseo 標準 UI から追加したプロジェクト向けの下部クイック割り当てトースト、上部に固定表示される折りたたみ可能なアクティブセッション概要、保存済みのカスタム順を保持するサイドバー並び替えモード（デフォルト、要対応、新しい順、古い順、名前昇順/降順）、英語・韓国語・日本語に対応しています。 |
| `split-view` | [`plugins/split-view`](./plugins/split-view) | コマンドセンターや標準サイドバーから、別のセッションを Paseo 標準のワークスペースペインに並べて開きます。 |
| `generative-ui` | [`plugins/generative-ui`](./plugins/generative-ui) | あらゆる LLM プロバイダーが `generative-ui` コードブロックから SVG 図解・チャート・ゲージ・計算機・スライダー・シミュレーター・ライブプレビューなどの視覚的ウィジェットをチャット本文に直接表示できます。デフォルトはオフで、オフのときはプロンプトもツールも一切注入しません。入力欄のトグル、入力欄上の `Generative UI` ステータスピル（オンで有彩色／オフで無彩色アイコン）、サンドボックス化された `HtmlFrame`、チャット別の個別設定に対応します。 |
| `usage-sidebar` | [`plugins/usage-sidebar`](./plugins/usage-sidebar) | サイドバー下部に複数プロバイダーの使用量ミニメーターを常駐表示します。プロバイダー SVG アイコン、進捗バー、オプションのペースマーカー、項目名横のリセットカウントダウン、カスタム固定項目名、ローカライズされた期間ラベル（`5時間`、`週間`、`月間`、`ローリング`）に対応します。ヘッダーやメーターをクリックすると、フルスクリーンダッシュボード拡張と Command Center ショートカットを備えたネイティブモーダル概要が開き、使用率/残量％切替、手動更新、固定・並べ替え、固定項目の名前変更（Android ハングル IME 対応）、アカウントの表示/非表示切替、英語・韓国語・日本語に対応します。 |
| `prompt-suggestions` | [`plugins/prompt-suggestions`](./plugins/prompt-suggestions) | 対話型エージェントがターンを終えると、次に入力しそうなフォローアッププロンプトを予測し、入力欄の上にクリック可能なサジェストピルを表示します。`Tab` を押すかピルをクリックすると入力欄に入力してフォーカスでき、入力中は自動的に非表示になって入力欄を消すと再表示され、ショートカットは Settings → Shortcuts で変更できます。Paseo の隠し `background: true, autoArchive: true` ヘルパーエージェントと最速モデルの自動選択または指定した `provider/model` を使い、最新のユーザーターンから韓国語・日本語・英語を判定してその言語で自然に提案し、英語・韓国語・日本語のローカライズに対応します。 |
| `remote-preview` | [`plugins/remote-preview`](./plugins/remote-preview) | `.html`/`.htm` ファイルを、画像・CSS・フォント・ローカル JS をインライン化するバンドル HTML ファイルビューアーとランタイム動的アセットブリッジでプレビューし、任意のホストの HTML パスや `localhost` サーバーをプライベートな Tailscale Serve または Cloudflare Quick Tunnel 経由でワークスペースパネルに開きます。チャットで HTML ファイルやローカルサーバーを参照するとワンタップの入力欄プレビューピルを表示し、デバイスごとのローカルホスト非表示と英語・韓国語・日本語のローカライズに対応します。 |
| `git-tree` | [`plugins/git-tree`](./plugins/git-tree) | エクスプローラーとワークスペースタブで使う読み取り専用の Git 履歴パネルです。継ぎ目のない SVG コミットグラフ、ブランチ・ワークツリー・タグ・スタッシュのドロワー、作業ツリーの状態概要、ハッシュ・作者・メッセージ検索、インラインのファイル diff 付きコミット詳細、ネストされたリポジトリの自動検出、英語・韓国語・日本語のローカライズに対応します。 |

セクションサイドバーとスプリットビューを有効にすると、セクションサイドバーのワークスペースと独立セッションに **分割ビューで開く** が追加されます。各プラグインは単独でもインストールして使用できます。

## インストール

まず Paseo デーモンでプラグイン機能を有効にします（初回のみ）：

```bash
paseo daemon config set pluginsEnabled true
```

### Paseo アプリからインストール (Settings → Plugins → Install from source)

インストールしたいプラグインのソース文字列を貼り付けてください：

- `git:sekkamoyou/paseo-custom:plugins/section-sidebar`
- `git:sekkamoyou/paseo-custom:plugins/split-view`
- `git:sekkamoyou/paseo-custom:plugins/generative-ui`
- `git:sekkamoyou/paseo-custom:plugins/usage-sidebar`
- `git:sekkamoyou/paseo-custom:plugins/prompt-suggestions`
- `git:sekkamoyou/paseo-custom:plugins/remote-preview`
- `git:sekkamoyou/paseo-custom:plugins/git-tree`

### CLI から GitHub 経由でインストール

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

### ローカルクローンからインストール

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

`section-sidebar` を有効にしたあと、**Settings → Sidebar → Sidebar view** で **セクションサイドバー** を選択すると適用されます。`generative-ui` を有効にするとデフォルトは **オフ** です。入力欄の **Generative UI** トグル、または入力欄上の **Generative UI** ピルをクリックしてチャットごとに切り替えられ、**Settings → Plugins → Generative UI** で **デフォルトで Generative UI を有効にする** をオンにすることもできます。

## アップデート

GitHub ソース (`git:sekkamoyou/paseo-custom:...`) からインストールしたプラグインは、新しいコミットやリリースタグ (`<plugin-id>-vX.Y.Z`) がプッシュされると **Settings → Plugins** または CLI から自動的に更新を検出します：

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

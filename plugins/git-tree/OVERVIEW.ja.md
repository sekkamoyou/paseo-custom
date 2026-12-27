Git Tree は Paseo ワークスペース向けの読み取り専用 Git 履歴・ブランチエクスプローラーです。継ぎ目のない SVG レーンレイアウトでコミットグラフを描画し、ローカル・リモートブランチ、ワークツリー、タグ、スタッシュを閲覧でき、ワークスペースパネルやエクスプローラーでコミットの詳細とインラインのファイル diff を開けます。

## ワークスペースパネル

**Git Tree** を登録すると `id: "git-tree"` のワークスペースパネルが追加され、メインワークスペースに置けます（`locations: ["explorer", "workspace"]`、`minWidth: 320`）。Command Center のワークスペース操作からは **Open Git Tree**（`open-git-tree`）で開け、**Settings → Plugins → Git Tree** で設定画面が開きます。

パネルヘッダーにはリポジトリ名、現在のブランチ（切断時は `HEAD` バッジ）、作業ツリーの概要（`+ステージ ~未ステージ ?未追跡`、競合時は `!競合`、クリーン時は緑のドット）が表示されます。ヘッダーのボタンで ref・ワークツリードロワー、検索、更新、設定を切り替えます。

ヘッダーの下には次の要素があります。

- **クイックフィルター** は **All** ref と **HEAD** を切り替え、選択したブランチ・タグ・ワークツリーの解除可能なチップを表示します。
- **検索** は非制御入力（Android のハングル IME 対応）で、ホスト側でコミットハッシュ接頭辞、作者名・メール、件名、ref 装飾を照合します。
- **コミットグラフ** はコミットごとに固定高さの行を 1 つ描画します。左側にレーン幅と行高に合わせて切り抜いた正方形の SVG グラフセルがあり、1 行目に ref バッジと件名、2 行目に短いハッシュ・作者・相対時刻を表示します。コミットを押すとインスペクターが開きます。履歴が続く場合は **さらに読み込む** で追加ページを取得します。

ワークスペースのフォルダー自体が Git リポジトリでない場合、ホストがサブディレクトリを最大 2 階層までスキャンし（`node_modules`、ビルド出力、隠しフォルダーを除外）、`subapp/.git` や複数リポジトリを含むフォルダーなどのネストされたリポジトリを検出します。1 つなら自動で開き、複数ある場合はヘッダー下の横スクロールの切り替えチップから選べます。アクティブなリポジトリの相対パスはヘッダーのバッジに表示され、コミット詳細とファイル diff はそのリポジトリのルートから読み込まれます。

## Ref・ワークツリードロワー

折りたたみ可能なドロワーには **ローカル**、**リモート**、**ワークツリー**、**タグ**、**スタッシュ** のタブがあります。

- ローカル・リモートブランチは `/` で折りたたみ可能なフォルダーツリーにまとめられ（例: `feat/alpha` と `feat/beta` は `feat` の下）、現在のブランチ表示と上流追跡の `↑先行 ↓遅れ` バッジが付きます。
- ワークツリーはパスとチェックアウト中のブランチ、現在のワークツリー表示を示し、選択するとパネルの対象がそのチェックアウトに切り替わります。
- タグとスタッシュはワンタップのフィルターで、スタッシュを選ぶとコミットの詳細とファイル diff が直接開きます。
- ブランチやタグを選ぶとその ref に履歴の範囲が絞られ、有効なフィルターチップが表示されます。

## コミット詳細・diff インスペクター

インスペクターは `onLayout` でパネル幅に適応します。680px より広い場合は右側の分割パネル、狭いエクスプローラーやモバイルでは閉じるボタン付きの下半分パネルになります。件名と本文全体、すべての ref バッジ、**ハッシュをコピー** ボタン付きの完全なハッシュ、押せる親コミットの短いハッシュ、作者と時刻、概要統計（`N files · +A -D`）を表示します。

変更ファイルの行にはステータスバッジ、パス（リネーム時は `oldPath → path`）、`+N -M` または `Binary` が表示されます。ファイルを押すとインラインの統合 diff ビューアーが開き、`+`、`-`、`@@`、ヘッダー行が色分けされた等幅テキストとして横スクロール領域に表示されます。バイナリファイル、空の diff、切り詰められた出力の案内も表示します。

## 読み取り専用ホスト RPC

Git へのアクセスはすべて `server/git-service.ts` で `execFile("git", ["--no-pager", ...args], { cwd, maxBuffer, timeout })` を使って行い、シェル補間は使いません。コミットハッシュは 4〜40 文字の hex または `stash@{N}` のみ許可し、`-` で始まる ref フィルターは拒否し、ファイルパスは常に `--` の後に渡します。コマンドは `GIT_OPTIONAL_LOCKS=0` で実行され、リポジトリに書き込みません。

- **`git.tree.overview`** — 入力 `{ workspaceId?, directory?, refFilter?, scope?, search?, limit?, skip?, includeRemotes?, includeStashes? }`。`directory` またはワークスペースから対象を解決し、`rev-parse --show-toplevel`、`rev-parse --abbrev-ref HEAD`、`rev-parse HEAD`、`status --porcelain=v1`、上流の ahead/behind を含むローカル・リモート・タグ ref 用の `for-each-ref`、`worktree list --porcelain`、`stash list`、NUL 区切りレコードを使う `git log --topo-order` を実行するため、特殊文字を含む件名や作者も壊れずに解析されます。Git 以外のフォルダー、コミットのないリポジトリ、切断 HEAD、リンクされたワークツリーを処理します。`isGitRepo`、`repoRoot`、`repoName`、`currentBranch`、`headHash`、`isDetachedHead`、`workingTree`、`branches: { local, remote }`、`worktrees`、`tags`、`stashes`、`commits`、`hasMore`、`error` を返します。
- **`git.tree.commit_detail`** — 入力 `{ workspaceId?, directory?, hash }`。メタデータ（`hash`、`shortHash`、`parents`、作者・コミッター、日時、`subject`、`body`、`refs`）、集計 `stats`、ファイル一覧（`path`、省略可能な `oldPath`、`status`（`A`/`M`/`D`/`R`/`C`/`T`/`U`）、`additions`、`deletions`、`binary`）を返します。`--root` と first-parent diff を使った `git show --numstat` と `git show --name-status -M` により、ルートコミットやマージの変更も表示します。
- **`git.tree.commit_file_diff`** — 入力 `{ workspaceId?, directory?, hash, path, oldPath? }`。`{ path, binary, truncated, diff }` を返し、`git show --format= --patch --root` の出力を 1,200 行 / 200 KB に制限して大きな diff でもモバイルで快適に表示します。

## グラフエンジンとパーサー

`shared/git-graph.ts` はホストとクライアントで共有する純粋なモジュールです。

- `computeCommitGraphLayout(commits, headHash)` は 8 色パレットから安定した色を割り当てる決定的なレーンを作り、直線レール、分岐・マージ曲線、重複レーンの合流、ルート、オクトパスマージ、マージの二重ノード、HEAD の強調リングを処理します。
- `renderGraphRowSvg(rowLayout, options)` は正方形の SVG（`squareSize = max(graphWidth, rowHeight)`）を出力し、内容は `[0..graphWidth, 0..rowHeight]` の内側だけに描画します。全高レールには `stroke-linecap="butt"` を使うため隣接行が隙間なくつながり、クライアントは正方形アイコンをレーンセルに合わせて切り抜くのでデスクトップ・Android・iOS で同じ表示になります。
- `buildBranchHierarchyTree(branches)` は `/` 区切りのブランチ名を並び替え済みの折りたたみ可能なフォルダー・リーフノードにまとめます。
- パーサー: `parseGitLogRecords`、`parseGitRefsOutput`、`parseWorktreePorcelain`、`parseGitStatusPorcelain`、`parseCommitFilesOutput`、`parseUnifiedDiffLines`、`parseStashList`。

## 設定

**Settings → Plugins → Git Tree**（ホストスコープ、バージョン 1）:

- **既定のコミット読み込み数** — 最初に読み込むコミット数 25〜500（既定 100）。
- **リモートブランチを表示** — ref ツリーとすべての ref スコープにリモート追跡ブランチを含めます（既定オン）。
- **タグを表示** — ref ツリーとコミットバッジにタグを表示します（既定オン）。
- **スタッシュを表示** — スタッシュを一覧表示し、コミットの詳細を開けるようにします（既定オン）。
- **エクスプローラーサイドパネルで自動的に開く** — 既定はオフ（オプトイン）: エクスプローラーサイドパネルを開いたとき、Git リポジトリ（ネストされたリポジトリを含む）があるワークスペースでのみ Git Tree タブをバックグラウンドで自動追加します。手動で閉じたタブはデバイスごとに記憶され、この画面からリセットできます。

すべての UI 文字列は英語・韓国語・日本語にローカライズされています。

Paseo 0.21.3 以降が必要です。

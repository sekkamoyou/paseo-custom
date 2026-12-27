Git Tree is a read-only Git history and branch explorer for Paseo workspaces. It renders a commit graph with a seamless SVG lane layout on the host-client boundary, lets you browse local and remote branches, worktrees, tags, and stashes, and opens commit details with inline file diffs in a workspace panel or the Explorer.

## Workspace panel

Registering **Git Tree** adds a workspace panel with `id: "git-tree"` that can live in the main workspace (`locations: ["explorer", "workspace"]`, `minWidth: 320`). It is also available from the Command Center workspace actions as **Open Git Tree** (`open-git-tree`), and **Settings → Plugins → Git Tree** opens its settings screen.

The panel header shows the repository name, the current branch (or a detached `HEAD` badge), and a working-tree summary (`+staged ~unstaged ?untracked`, plus `!conflicted` when present, or a green dot when clean). Header actions toggle the refs/worktrees drawer, toggle search, refresh the view, and open settings.

Below the header:

- **Quick filters** switch between **All** refs and **HEAD**, and show removable chips for a selected branch, tag, or worktree.
- **Search** is an uncontrolled input (Android Hangul IME safe) that matches commit hash prefixes, author names and emails, subjects, and ref decorations on the host.
- **Commit graph** renders one fixed-height row per commit: a square SVG graph cell clipped to the lane width and row height on the left, ref badges and subject on the first line, short hash, author, and relative time on the second. Clicking a commit opens the inspector. **Load more** fetches additional pages when history continues.

When the workspace folder itself is not a Git repository, the host scans subdirectories up to two levels deep (skipping `node_modules`, build output, and hidden folders) for nested repositories such as `subapp/.git` or multi-repo folders. A single discovered repository opens automatically; multiple repositories show a compact switcher chip bar below the header, with the active repository's relative path as a badge. Commit details and file diffs are loaded from the active repository's root.

## Refs and worktrees drawer

The collapsible drawer has tabs for **Local** branches, **Remote** branches, **Worktrees**, **Tags**, and **Stashes**:

- Local and remote branches are grouped into collapsible folder trees by `/` (for example `feat/alpha` and `feat/beta` under `feat`), with a current-branch marker and `↑ahead ↓behind` badges from upstream tracking.
- Worktrees list their path and checked-out branch with a current-worktree marker; selecting one retargets the panel to that checkout.
- Tags and stashes are one-tap filters; selecting a stash opens its commit details and file diffs directly.
- Selecting a branch or tag scopes history to that ref and adds an active filter chip.

## Commit detail and diff inspector

The inspector adapts to the panel via `onLayout`: a right-side split when the panel is wider than 680 px, or a stacked bottom half with a close button in narrower Explorer and mobile layouts. It shows the full subject and body, all ref badges, full hash with **Copy hash**, clickable parent short-hashes, author and timestamp, and summary stats (`N files · +A -D`).

Each changed file row shows its status badge, path (`oldPath → path` for renames), and `+N -M` or `Binary`. Tapping a file toggles an inline unified diff viewer with colored `+`, `-`, `@@`, and header lines in monospace text inside a horizontal scroller, with notices for binary files, empty diffs, and truncated output.

## Read-only host RPCs

All Git access happens on the host in `server/git-service.ts` using `execFile("git", ["--no-pager", ...args], { cwd, maxBuffer, timeout })` without shell interpolation. Commit hashes must match a 4–40 character hex hash or `stash@{N}`; ref filters starting with `-` are rejected; file paths always follow `--`. Commands run with `GIT_OPTIONAL_LOCKS=0` so they never write to the repository.

- **`git.tree.overview`** — input `{ workspaceId?, directory?, refFilter?, scope?, search?, limit?, skip?, includeRemotes?, includeStashes? }`. Resolves the target from `directory` or the workspace, then runs `rev-parse --show-toplevel`, `rev-parse --abbrev-ref HEAD`, `rev-parse HEAD`, `status --porcelain=v1`, `for-each-ref` for local/remote/tag refs with upstream ahead/behind, `worktree list --porcelain`, `stash list`, and `git log --topo-order` with NUL-delimited records so subjects and authors with special characters never break parsing. Handles non-Git directories, empty/unborn repositories, detached HEAD, and linked worktrees. Returns `isGitRepo`, `repoRoot`, `repoName`, `currentBranch`, `headHash`, `isDetachedHead`, `workingTree`, `branches: { local, remote }`, `worktrees`, `tags`, `stashes`, `commits`, `hasMore`, and `error`.
- **`git.tree.commit_detail`** — input `{ workspaceId?, directory?, hash }`. Returns metadata (`hash`, `shortHash`, `parents`, author/committer fields, dates, `subject`, `body`, `refs`), aggregate `stats`, and `files` with `path`, optional `oldPath`, `status` (`A`/`M`/`D`/`R`/`C`/`T`/`U`), `additions`, `deletions`, and `binary`, built from `git show --numstat` and `git show --name-status -M` with `--root` and first-parent diffs so root commits and merges show their changes.
- **`git.tree.commit_file_diff`** — input `{ workspaceId?, directory?, hash, path, oldPath? }`. Returns `{ path, binary, truncated, diff }`, with `git show --format= --patch --root` output capped at 1,200 lines / 200 KB so large diffs stay responsive on mobile.

## Graph engine and parsers

`shared/git-graph.ts` is pure and shared by host and clients:

- `computeCommitGraphLayout(commits, headHash)` assigns deterministic lanes with stable colors from an 8-color palette, handling straight rails, branch-out and merge-in curves, duplicate-lane convergence, roots, octopus merges, merge double-nodes, and a HEAD highlight ring.
- `renderGraphRowSvg(rowLayout, options)` emits a square SVG (`squareSize = max(graphWidth, rowHeight)`) whose content stays inside `[0..graphWidth, 0..rowHeight]`. Full-height rails use `stroke-linecap="butt"` so adjacent rows connect without gaps, and the client clips the square icon to the lane cell so rendering is identical on desktop, Android, and iOS.
- `buildBranchHierarchyTree(branches)` groups slash-delimited branch names into sorted collapsible folder and leaf nodes.
- Parsers: `parseGitLogRecords`, `parseGitRefsOutput`, `parseWorktreePorcelain`, `parseGitStatusPorcelain`, `parseCommitFilesOutput`, `parseUnifiedDiffLines`, and `parseStashList`.

## Settings

In **Settings → Plugins → Git Tree** (host scope, version 1):

- **Default commit limit** — 25–500 commits loaded initially (default 100).
- **Show remote branches** — include remote-tracking branches in the refs tree and all-refs scope (on by default).
- **Show tags** — show tags in the refs tree and as commit badges (on by default).
- **Show stashes** — list stashes so their commit details can be opened (on by default).
- **Auto-open in Explorer side panel** — off by default (opt-in): opening the Explorer side panel automatically adds the Git Tree tab in the background only on workspaces containing a Git repository, including nested repositories. Manually closed tabs are remembered per device and can be reset from this screen.

All UI strings are localized in English, Korean, and Japanese.

Requires Paseo 0.21.3 or later.

import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { PaseoApi } from "@getpaseo/client";
import {
  DEFAULT_GIT_TREE_SETTINGS,
  type DiscoveredRepo,
  type GitBranch,
  type GitCommit,
  type GitCommitDetail,
  type GitCommitFile,
  type GitCommitFileDiff,
  type GitCommitFileDiffInput,
  type GitCommitDetailInput,
  type GitTreeHasRepoResult,
  type GitStash,
  type GitTag,
  type GitTreeOverview,
  type GitTreeOverviewInput,
  type GitTreeSettingsValues,
  type GitWorktree,
  type GitWorkingTree,
} from "../shared/contracts";
import {
  isValidCommitHash,
  isValidRefFilter,
  parseCommitFilesOutput,
  parseDecorationRefs,
  parseGitLogRecords,
  parseGitRefsOutput,
  parseGitStatusPorcelain,
  parseStashList,
  parseWorktreePorcelain,
  type GitLogRecord,
} from "../shared/git-graph";

const GIT_MAX_BUFFER = 16 * 1024 * 1024;
const GIT_TIMEOUT_MS = 15_000;
const MAX_LIMIT = 5000;
const SEARCH_SCAN_MIN = 2000;
const SEARCH_SCAN_MAX = 10_000;

export const DIFF_MAX_LINES = 1200;
export const DIFF_MAX_BYTES = 200 * 1024;

const LOG_FORMAT =
  "%H%x00%h%x00%P%x00%an%x00%ae%x00%aI%x00%cn%x00%cI%x00%D%x00%s";
const REFS_FORMAT =
  "%(refname)%00%(refname:short)%00%(objectname)%00%(objectname:short)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(HEAD)%00%(objecttype)%00%(subject)%00%(symref)";
const STASH_FORMAT = "%gd%x00%H%x00%h%x00%gs%x00%cI";
const DETAIL_FORMAT =
  "%H%x00%h%x00%P%x00%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI%x00%D%x00%s%x00%b";

export interface GitServiceOptions {
  paseo: PaseoApi;
  settings?: GitTreeSettingsValues;
}

interface GitExecResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  errorMessage: string;
}

function runGit(cwd: string, args: readonly string[]): Promise<GitExecResult> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["--no-pager", ...args],
      {
        cwd,
        maxBuffer: GIT_MAX_BUFFER,
        timeout: GIT_TIMEOUT_MS,
        encoding: "utf8",
        env: {
          ...process.env,
          GIT_OPTIONAL_LOCKS: "0",
          GIT_TERMINAL_PROMPT: "0",
          LC_ALL: "C",
        },
      },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          stdout: typeof stdout === "string" ? stdout : String(stdout ?? ""),
          stderr: typeof stderr === "string" ? stderr : String(stderr ?? ""),
          errorMessage: error ? error.message : "",
        });
      },
    );
  });
}

function gitErrorMessage(result: GitExecResult, fallback: string): string {
  const text = (result.stderr || result.stdout || "").trim();
  if (!text) return fallback;
  const firstLine =
    text.split(/\r?\n/).find((line) => line.trim().length > 0) ?? "";
  return firstLine.trim().replace(/^fatal:\s*/i, "") || fallback;
}

interface WorkspaceLike {
  workspaceDirectory?: string | null;
  projectRootPath?: string | null;
}

export async function resolveWorkspaceDirectory(
  paseo: PaseoApi,
  workspaceId: string,
): Promise<string | null> {
  try {
    const handle = paseo.workspaces.ref(workspaceId);
    let workspace: WorkspaceLike | null = null;
    try {
      workspace = (await handle.refresh()) as unknown as WorkspaceLike | null;
    } catch {
      workspace = null;
    }
    if (!workspace) {
      try {
        workspace = handle.current() as unknown as WorkspaceLike | null;
      } catch {
        workspace = null;
      }
    }
    const directory =
      workspace?.workspaceDirectory?.trim() ||
      workspace?.projectRootPath?.trim() ||
      handle.directory?.trim() ||
      "";
    return directory || null;
  } catch {
    return null;
  }
}

async function resolveTargetDirectory(
  input: { directory?: string; workspaceId?: string },
  paseo: PaseoApi,
): Promise<string | null> {
  const direct = input.directory?.trim();
  if (direct) return direct;
  const workspaceId = input.workspaceId?.trim();
  if (!workspaceId) return null;
  return resolveWorkspaceDirectory(paseo, workspaceId);
}

const EMPTY_WORKING_TREE: GitWorkingTree = {
  staged: 0,
  unstaged: 0,
  untracked: 0,
  conflicted: 0,
  clean: true,
};

function emptyOverview(error: string | null): GitTreeOverview {
  return {
    isGitRepo: false,
    repoRoot: null,
    repoName: null,
    currentBranch: null,
    headHash: null,
    isDetachedHead: false,
    workingTree: { ...EMPTY_WORKING_TREE },
    branches: { local: [], remote: [] },
    worktrees: [],
    tags: [],
    stashes: [],
    commits: [],
    hasMore: false,
    error,
    discoveredRepos: [],
    activeRepoRelativePath: null,
  };
}

function stripTrailingSeparators(value: string): string {
  const trimmed = value.replace(/[\\/]+$/, "");
  return trimmed.length > 0 ? trimmed : value;
}

function samePath(left: string, right: string): boolean {
  return stripTrailingSeparators(left) === stripTrailingSeparators(right);
}

async function safeRealpath(target: string): Promise<string> {
  try {
    return await fs.realpath(target);
  } catch {
    return target;
  }
}

const DISCOVERY_IGNORED_DIRS = new Set([
  "node_modules",
  ".next",
  "dist",
  "build",
  "target",
  "vendor",
  ".venv",
  "__pycache__",
]);

async function hasGitEntry(directory: string): Promise<boolean> {
  try {
    await fs.lstat(path.join(directory, ".git"));
    return true;
  } catch {
    return false;
  }
}

/**
 * Scan subdirectories of a non-Git workspace root for nested Git repositories (directories
 * containing a `.git` file or directory) up to `maxDepth`, skipping dependency/build/hidden
 * folders. A discovered repository is not traversed further.
 */
export async function discoverNestedGitRepos(
  rootDir: string,
  maxDepth = 2,
  maxRepos = 12,
): Promise<DiscoveredRepo[]> {
  const found: DiscoveredRepo[] = [];
  if (maxDepth < 1 || maxRepos < 1) return found;

  const resolvedRoot = path.resolve(rootDir);
  const baseDir = await safeRealpath(resolvedRoot);
  const visitedDirs = new Set<string>();

  const scanDirectory = async (
    directory: string,
    relative: string,
    depth: number,
  ): Promise<void> => {
    if (depth > maxDepth || found.length >= maxRepos) return;
    const realDirectory = await safeRealpath(directory);
    if (visitedDirs.has(realDirectory)) return;
    visitedDirs.add(realDirectory);

    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((left, right) =>
      left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
    );

    for (const entry of entries) {
      if (found.length >= maxRepos) break;
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith(".")) continue;
      if (DISCOVERY_IGNORED_DIRS.has(entry.name)) continue;

      const childPath = path.join(directory, entry.name);
      const childRelative = relative
        ? `${relative}/${entry.name}`
        : entry.name;

      if (await hasGitEntry(childPath)) {
        found.push({
          path: childPath,
          relativePath: childRelative,
          name: entry.name,
        });
        // Do not recurse into a repository's children.
        continue;
      }
      if (depth < maxDepth) {
        await scanDirectory(childPath, childRelative, depth + 1);
      }
    }
  };

  await scanDirectory(baseDir, "", 1);
  found.sort((left, right) =>
    left.relativePath < right.relativePath
      ? -1
      : left.relativePath > right.relativePath
        ? 1
        : 0,
  );
  return found;
}

async function pickDiscoveredRepo(
  repos: readonly DiscoveredRepo[],
  selectedRepoPath?: string,
): Promise<DiscoveredRepo> {
  const fallback = repos[0]!;
  const raw = selectedRepoPath?.trim();
  if (!raw) return fallback;
  const trimmed = stripTrailingSeparators(raw);
  for (const repo of repos) {
    if (
      repo.path === raw ||
      stripTrailingSeparators(repo.path) === trimmed ||
      repo.relativePath === trimmed
    ) {
      return repo;
    }
  }
  const resolvedSelected = stripTrailingSeparators(path.resolve(raw));
  for (const repo of repos) {
    if (
      stripTrailingSeparators(path.resolve(repo.path)) === resolvedSelected
    ) {
      return repo;
    }
  }
  const realSelected = stripTrailingSeparators(await safeRealpath(raw));
  for (const repo of repos) {
    const realRepo = stripTrailingSeparators(await safeRealpath(repo.path));
    if (realRepo === realSelected) return repo;
  }
  return fallback;
}

function clampLimit(value: number): number {
  if (!Number.isFinite(value)) return 100;
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(value)));
}

export function commitMatchesSearch(
  commit: GitLogRecord,
  query: string,
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  if (commit.hash.toLowerCase().startsWith(needle)) return true;
  if (commit.shortHash.toLowerCase().startsWith(needle)) return true;
  if (commit.authorName.toLowerCase().includes(needle)) return true;
  if (commit.authorEmail.toLowerCase().includes(needle)) return true;
  if (commit.subject.toLowerCase().includes(needle)) return true;
  return commit.refs.some((ref) => ref.toLowerCase().includes(needle));
}

function buildLogArgs(input: {
  scope: "all" | "head" | "ref";
  refFilter: string | null;
  includeRemotes: boolean;
  search: string;
  limit: number;
  skip: number;
}): string[] {
  const revisionArgs =
    input.scope === "head"
      ? ["HEAD"]
      : input.scope === "ref"
        ? [input.refFilter ?? ""]
        : [
            "--branches",
            "--tags",
            ...(input.includeRemotes ? ["--remotes"] : []),
          ];
  const args = [
    "log",
    "--topo-order",
    "-z",
    `--format=${LOG_FORMAT}`,
  ];
  if (input.search) {
    const scanLimit = Math.min(
      SEARCH_SCAN_MAX,
      Math.max(SEARCH_SCAN_MIN, input.skip + input.limit + 500),
    );
    args.push(`--max-count=${scanLimit}`, ...revisionArgs, "--");
    return args;
  }
  if (input.skip > 0) args.push(`--skip=${input.skip}`);
  args.push(`--max-count=${input.limit + 1}`, ...revisionArgs, "--");
  return args;
}

export async function getGitTreeOverview(
  input: GitTreeOverviewInput,
  options: GitServiceOptions,
): Promise<GitTreeOverview> {
  if (input.refFilter !== undefined && !isValidRefFilter(input.refFilter)) {
    throw new Error("Invalid ref filter.");
  }
  const scope =
    input.scope ?? (input.refFilter !== undefined ? "ref" : "all");
  const refFilter = input.refFilter?.trim() ?? null;
  if (scope === "ref" && (refFilter === null || !isValidRefFilter(refFilter))) {
    throw new Error("Invalid ref filter.");
  }

  const settings = options.settings ?? DEFAULT_GIT_TREE_SETTINGS;
  const limit = clampLimit(input.limit ?? settings.defaultCommitLimit);
  const skip = Math.max(0, Math.floor(input.skip ?? 0));
  const search = (input.search ?? "").trim();
  const includeRemotes =
    input.includeRemotes ?? settings.showRemoteBranches;
  const includeStashes =
    input.includeStashes ?? settings.showStashes;

  const targetDirectory = await resolveTargetDirectory(
    input,
    options.paseo,
  );
  if (!targetDirectory) {
    return emptyOverview("No workspace directory.");
  }

  const topLevel = await runGit(targetDirectory, [
    "rev-parse",
    "--show-toplevel",
  ]);
  let repoRoot = topLevel.ok ? topLevel.stdout.trim() : "";
  let discoveredRepos: DiscoveredRepo[] = [];
  let activeRepoRelativePath: string | null = null;

  if (!repoRoot) {
    if (/ENOENT/i.test(topLevel.errorMessage)) {
      return emptyOverview("Workspace directory is unavailable.");
    }
    discoveredRepos = await discoverNestedGitRepos(targetDirectory, 2, 12);
    if (discoveredRepos.length === 0) {
      return emptyOverview("Not a git repository.");
    }
    const activeRepo = await pickDiscoveredRepo(
      discoveredRepos,
      input.selectedRepoPath,
    );
    const nestedTopLevel = await runGit(activeRepo.path, [
      "rev-parse",
      "--show-toplevel",
    ]);
    if (!nestedTopLevel.ok) {
      return {
        ...emptyOverview("Not a git repository."),
        discoveredRepos,
        activeRepoRelativePath: activeRepo.relativePath,
      };
    }
    repoRoot = nestedTopLevel.stdout.trim() || activeRepo.path;
    activeRepoRelativePath = activeRepo.relativePath;
  }
  const repoName = path.basename(repoRoot) || repoRoot;

  const [headResult, branchResult, statusResult, refsResult, worktreeResult, stashResult] =
    await Promise.all([
      runGit(repoRoot, ["rev-parse", "HEAD"]),
      runGit(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]),
      runGit(repoRoot, ["status", "--porcelain=v1"]),
      runGit(repoRoot, [
        "for-each-ref",
        `--format=${REFS_FORMAT}`,
        "refs/heads",
        "refs/remotes",
        "refs/tags",
      ]),
      runGit(repoRoot, ["worktree", "list", "--porcelain"]),
      includeStashes
        ? runGit(repoRoot, ["stash", "list", `--format=${STASH_FORMAT}`])
        : Promise.resolve<GitExecResult>({
            ok: true,
            stdout: "",
            stderr: "",
            errorMessage: "",
          }),
    ]);

  const headHash = headResult.ok ? headResult.stdout.trim() || null : null;
  let currentBranch: string | null = null;
  let isDetachedHead = false;
  if (headHash) {
    const abbrev = branchResult.ok ? branchResult.stdout.trim() : "";
    if (abbrev && abbrev !== "HEAD") {
      currentBranch = abbrev;
    } else {
      const symbolic = await runGit(repoRoot, [
        "symbolic-ref",
        "--short",
        "--quiet",
        "HEAD",
      ]);
      const name = symbolic.ok ? symbolic.stdout.trim() : "";
      if (name) currentBranch = name;
      else isDetachedHead = true;
    }
  } else {
    const symbolic = await runGit(repoRoot, [
      "symbolic-ref",
      "--short",
      "--quiet",
      "HEAD",
    ]);
    currentBranch = symbolic.ok ? symbolic.stdout.trim() || null : null;
  }

  const workingTree = parseGitStatusPorcelain(
    statusResult.ok ? statusResult.stdout : "",
  );
  const parsedRefs = parseGitRefsOutput(
    refsResult.ok ? refsResult.stdout : "",
  );
  const allRemoteBranches: GitBranch[] = parsedRefs.remote;
  const remoteBranches = includeRemotes ? allRemoteBranches : [];
  const localBranches = parsedRefs.local;
  const tags: GitTag[] = settings.showTags ? parsedRefs.tags : [];
  const stashes: GitStash[] =
    includeStashes && stashResult.ok
      ? parseStashList(stashResult.stdout)
      : [];

  const parsedWorktrees = parseWorktreePorcelain(
    worktreeResult.ok ? worktreeResult.stdout : "",
    repoRoot,
  );
  const realRoot = await safeRealpath(repoRoot);
  const worktrees: GitWorktree[] = parsedWorktrees.map((worktree) => ({
    ...worktree,
    isCurrent:
      worktree.isCurrent ||
      samePath(worktree.path, repoRoot) ||
      samePath(worktree.path, realRoot),
  }));

  let commits: GitCommit[] = [];
  let hasMore = false;
  let error: string | null = null;
  const canLoadLog = !(scope === "head" && !headHash);
  if (canLoadLog) {
    const logResult = await runGit(
      repoRoot,
      buildLogArgs({
        scope,
        refFilter,
        includeRemotes,
        search,
        limit,
        skip,
      }),
    );
    if (logResult.ok) {
      const records = parseGitLogRecords(logResult.stdout);
      if (search) {
        const scanLimit = Math.min(
          SEARCH_SCAN_MAX,
          Math.max(SEARCH_SCAN_MIN, skip + limit + 500),
        );
        const filtered = records.filter((record) =>
          commitMatchesSearch(record, search),
        );
        commits = filtered.slice(skip, skip + limit);
        hasMore =
          filtered.length > skip + limit || records.length >= scanLimit;
      } else {
        hasMore = records.length > limit;
        commits = records.slice(0, limit);
      }
    } else if (scope === "ref" || headHash) {
      error = gitErrorMessage(logResult, "Could not load commits.");
    }
  }

  const remoteBranchNames = new Set(
    allRemoteBranches.map((branch) => branch.name),
  );
  const remoteNames = new Set(
    allRemoteBranches
      .map((branch) => branch.remoteName)
      .filter((name): name is string => Boolean(name)),
  );
  const remoteHeadRefs = new Set(
    [...remoteNames].map((name) => `${name}/HEAD`),
  );
  commits = commits.map((commit) => {
    const refs = commit.refs.filter((ref) => {
      if (!settings.showTags && ref.startsWith("tag: ")) return false;
      if (remoteHeadRefs.has(ref)) return false;
      if (!includeRemotes && remoteBranchNames.has(ref)) return false;
      return true;
    });
    return refs.length === commit.refs.length ? commit : { ...commit, refs };
  });

  return {
    isGitRepo: true,
    repoRoot,
    repoName,
    currentBranch,
    headHash,
    isDetachedHead,
    workingTree,
    branches: { local: localBranches, remote: remoteBranches },
    worktrees,
    tags,
    stashes,
    commits,
    hasMore,
    error,
    discoveredRepos,
    activeRepoRelativePath,
  };
}

/**
 * Fast repository-presence check used by the Explorer auto-pin watcher. Checks the directory
 * itself first and otherwise stops after discovering the first nested repository (depth 2).
 */
export async function checkHasGitRepo(
  input: { workspaceId?: string; directory?: string },
  options: GitServiceOptions,
): Promise<GitTreeHasRepoResult> {
  const targetDirectory = await resolveTargetDirectory(input, options.paseo);
  if (!targetDirectory) return { hasRepo: false, repoRoot: null };

  const topLevel = await runGit(targetDirectory, [
    "rev-parse",
    "--show-toplevel",
  ]);
  if (topLevel.ok) {
    const repoRoot = topLevel.stdout.trim();
    if (repoRoot) return { hasRepo: true, repoRoot };
  }

  const nested = await discoverNestedGitRepos(targetDirectory, 2, 1);
  if (nested.length > 0) {
    return { hasRepo: true, repoRoot: nested[0]!.path };
  }
  return { hasRepo: false, repoRoot: null };
}

async function resolveRepositoryRoot(
  input: { directory?: string; workspaceId?: string },
  paseo: PaseoApi,
): Promise<string> {
  const targetDirectory = await resolveTargetDirectory(input, paseo);
  if (!targetDirectory) throw new Error("No workspace directory.");
  const topLevel = await runGit(targetDirectory, [
    "rev-parse",
    "--show-toplevel",
  ]);
  if (!topLevel.ok) {
    if (/ENOENT/i.test(topLevel.errorMessage)) {
      throw new Error("Workspace directory is unavailable.");
    }
    throw new Error("Not a git repository.");
  }
  const repoRoot = topLevel.stdout.trim();
  if (!repoRoot) throw new Error("Not a git repository.");
  return repoRoot;
}

export async function getCommitDetail(
  input: GitCommitDetailInput,
  options: GitServiceOptions,
): Promise<GitCommitDetail> {
  const hash = input.hash.trim();
  if (!isValidCommitHash(hash)) throw new Error("Invalid commit hash.");
  const repoRoot = await resolveRepositoryRoot(input, options.paseo);

  const metadataResult = await runGit(repoRoot, [
    "show",
    "-s",
    `--format=${DETAIL_FORMAT}`,
    hash,
    "--",
  ]);
  if (!metadataResult.ok) {
    throw new Error(gitErrorMessage(metadataResult, "Could not read commit."));
  }
  const fields = metadataResult.stdout.split("\0");
  if (fields.length < 12) {
    throw new Error("Could not parse commit metadata.");
  }
  const fullHash = fields[0] ?? "";
  const shortHash = fields[1] ?? "";
  const parents = (fields[2] ?? "").split(/\s+/).filter(Boolean);
  const authorName = fields[3] ?? "";
  const authorEmail = fields[4] ?? "";
  const authorDate = fields[5] ?? "";
  const committerName = fields[6] ?? "";
  const committerDate = fields[8] ?? "";
  const refs = parseDecorationRefs(fields[9] ?? "");
  const subject = fields[10] ?? "";
  const body = (fields[11] ?? "").trim();

  const diffArgs = [
    "show",
    "--format=",
    "--root",
    "--first-parent",
    "-M",
    "-z",
  ];
  const [numstatResult, nameStatusResult] = await Promise.all([
    runGit(repoRoot, [...diffArgs, "--numstat", hash, "--"]),
    runGit(repoRoot, [...diffArgs, "--name-status", hash, "--"]),
  ]);
  if (!numstatResult.ok) {
    throw new Error(
      gitErrorMessage(numstatResult, "Could not read commit files."),
    );
  }
  if (!nameStatusResult.ok) {
    throw new Error(
      gitErrorMessage(nameStatusResult, "Could not read commit files."),
    );
  }

  const files: GitCommitFile[] = parseCommitFilesOutput(
    numstatResult.stdout,
    nameStatusResult.stdout,
  );
  let insertions = 0;
  let deletions = 0;
  for (const file of files) {
    insertions += file.additions ?? 0;
    deletions += file.deletions ?? 0;
  }

  return {
    hash: fullHash || hash,
    shortHash,
    parents,
    authorName,
    authorEmail,
    authorDate,
    committerName,
    committerDate,
    subject,
    body,
    refs,
    stats: {
      filesChanged: files.length,
      insertions,
      deletions,
    },
    files,
  };
}

export function isBinaryDiffOutput(diff: string): boolean {
  return (
    /^Binary files .* differ$/m.test(diff) || /^GIT binary patch$/m.test(diff)
  );
}

/** Cap diff output at 1,200 lines and 200 KB without splitting a UTF-8 code point. */
export function capDiffOutput(raw: string): {
  diff: string;
  truncated: boolean;
} {
  let truncated = false;
  let text = raw;

  const endsWithNewline = text.endsWith("\n");
  const lines = (endsWithNewline ? text.slice(0, -1) : text).split("\n");
  if (lines.length > DIFF_MAX_LINES) {
    text = lines.slice(0, DIFF_MAX_LINES).join("\n");
    truncated = true;
  }

  if (Buffer.byteLength(text, "utf8") > DIFF_MAX_BYTES) {
    const buffer = Buffer.from(text, "utf8");
    let end = DIFF_MAX_BYTES;
    while (end > 0 && (buffer[end]! & 0xc0) === 0x80) end -= 1;
    text = buffer.subarray(0, end).toString("utf8");
    truncated = true;
  }

  return { diff: text, truncated };
}

export async function getCommitFileDiff(
  input: GitCommitFileDiffInput,
  options: GitServiceOptions,
): Promise<GitCommitFileDiff> {
  const hash = input.hash.trim();
  if (!isValidCommitHash(hash)) throw new Error("Invalid commit hash.");
  if (typeof input.path !== "string" || input.path.length === 0) {
    throw new Error("Invalid file path.");
  }
  const repoRoot = await resolveRepositoryRoot(input, options.paseo);
  const paths =
    input.oldPath && input.oldPath.length > 0 && input.oldPath !== input.path
      ? [input.oldPath, input.path]
      : [input.path];

  const result = await runGit(repoRoot, [
    "show",
    "--format=",
    "--patch",
    "--root",
    "--first-parent",
    "-M",
    hash,
    "--",
    ...paths,
  ]);
  if (!result.ok) {
    throw new Error(gitErrorMessage(result, "Could not load file diff."));
  }
  const raw = result.stdout;
  const binary = isBinaryDiffOutput(raw);
  const capped = capDiffOutput(raw);
  return {
    path: input.path,
    binary,
    truncated: capped.truncated,
    diff: capped.diff,
  };
}

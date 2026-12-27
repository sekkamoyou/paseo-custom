import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { PaseoApi } from "@getpaseo/client";
import { execFile } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  DEFAULT_GIT_TREE_SETTINGS,
  DiscoveredRepoSchema,
  GitCommitDetailInputSchema,
  GitCommitFileDiffInputSchema,
  GitTreeOverviewInputSchema,
  GitTreeSettingsSchema,
  gitTreeCommitDetailRpc,
  gitTreeCommitFileDiffRpc,
  gitTreeExplorerDeviceSettings,
  gitTreeHasRepoRpc,
  gitTreeOverviewRpc,
  gitTreeSettings,
  type GitTreeSettingsValues,
} from "../shared/contracts";
import {
  DIFF_MAX_BYTES,
  DIFF_MAX_LINES,
  capDiffOutput,
  checkHasGitRepo,
  discoverNestedGitRepos,
  getCommitDetail,
  getCommitFileDiff,
  getGitTreeOverview,
  resolveWorkspaceDirectory,
} from "../server/git-service";

const execFileAsync = promisify(execFile);

const TEST_GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
  GIT_AUTHOR_NAME: "Alice",
  GIT_AUTHOR_EMAIL: "alice@example.com",
  GIT_COMMITTER_NAME: "Alice",
  GIT_COMMITTER_EMAIL: "alice@example.com",
};

async function git(
  cwd: string,
  args: string[],
  env?: Record<string, string>,
): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    env: { ...TEST_GIT_ENV, ...env },
    encoding: "utf8",
  });
  return stdout;
}

function createFakePaseo(
  directories: Record<string, string | null>,
): PaseoApi {
  return {
    workspaces: {
      ref: (workspaceId: string) => {
        const directory = directories[workspaceId] ?? null;
        return {
          directory,
          current: () =>
            directory
              ? {
                  workspaceDirectory: directory,
                  projectRootPath: directory,
                }
              : null,
          refresh: async () =>
            directory
              ? {
                  workspaceDirectory: directory,
                  projectRootPath: directory,
                }
              : null,
        };
      },
    },
  } as unknown as PaseoApi;
}

async function createGitRepo(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await git(dir, ["init", "-q", "-b", "main"]);
  await git(dir, ["config", "user.name", "Alice"]);
  await git(dir, ["config", "user.email", "alice@example.com"]);
}

async function commitFile(
  dir: string,
  fileName: string,
  content: string,
  message: string,
): Promise<string> {
  await writeFile(path.join(dir, fileName), content);
  await git(dir, ["add", "--", fileName]);
  await git(dir, ["commit", "-q", "-m", message]);
  return (await git(dir, ["rev-parse", "HEAD"])).trim();
}

let tempRoot = "";
let repoDir = "";
let worktreeDir = "";
let remoteDir = "";
let nonGitDir = "";
let unbornDir = "";
let paseo: PaseoApi;
const hashes: Record<string, string> = {};

beforeAll(async () => {
  tempRoot = await mkdtemp(path.join(tmpdir(), "git-tree-service-"));
  repoDir = path.join(tempRoot, "alpha");
  worktreeDir = path.join(tempRoot, "alpha-worktree");
  remoteDir = path.join(tempRoot, "alpha-remote.git");
  nonGitDir = path.join(tempRoot, "not-a-repo");
  unbornDir = path.join(tempRoot, "unborn");
  paseo = createFakePaseo({
    "ws-main": repoDir,
    "ws-worktree": worktreeDir,
    "ws-unborn": unbornDir,
    "ws-missing": null,
  });

  await mkdir(repoDir, { recursive: true });
  await mkdir(nonGitDir, { recursive: true });
  await mkdir(unbornDir, { recursive: true });
  await git(repoDir, ["init", "-q", "-b", "main"]);
  await git(repoDir, ["config", "user.name", "Alice"]);
  await git(repoDir, ["config", "user.email", "alice@example.com"]);

  // Root commit.
  await writeFile(path.join(repoDir, "a.txt"), "line1\nline2\n");
  await git(repoDir, ["add", "a.txt"]);
  await git(repoDir, ["commit", "-q", "-m", "initial commit"]);
  hashes.root = (await git(repoDir, ["rev-parse", "HEAD"])).trim();

  // Feature branch with a subject containing shell-special characters.
  await git(repoDir, ["checkout", "-q", "-b", "feat/alpha"]);
  await writeFile(path.join(repoDir, "feature.txt"), "feature\n");
  await git(repoDir, ["add", "feature.txt"]);
  await git(repoDir, ["commit", "-q", "-m", "add feature | pipe & <tag>"]);
  hashes.feature = (await git(repoDir, ["rev-parse", "HEAD"])).trim();

  // Main branch with a special author name and subject.
  await git(repoDir, ["checkout", "-q", "main"]);
  await writeFile(path.join(repoDir, "a.txt"), "line1\nline2 changed\n");
  await git(repoDir, ["add", "a.txt"]);
  await git(
    repoDir,
    ["commit", "-q", "-m", 'main | "quotes" `tick` & $dollar'],
    { GIT_AUTHOR_NAME: 'Alicé "Q" | dev' },
  );
  hashes.mainChange = (await git(repoDir, ["rev-parse", "HEAD"])).trim();

  // Merge commit.
  await git(repoDir, [
    "merge",
    "-q",
    "--no-ff",
    "feat/alpha",
    "-m",
    "Merge branch 'feat/alpha'",
  ]);
  hashes.merge = (await git(repoDir, ["rev-parse", "HEAD"])).trim();

  // Tags.
  await git(repoDir, ["tag", "-a", "v1.0", "-m", "release v1.0"]);
  await git(repoDir, ["tag", "light"]);

  // Bare remote and upstream tracking.
  await mkdir(remoteDir, { recursive: true });
  await git(remoteDir, ["init", "-q", "--bare", "-b", "main"]);
  await git(repoDir, ["remote", "add", "origin", remoteDir]);
  await git(repoDir, ["push", "-q", "-u", "origin", "main"]);
  await git(repoDir, ["push", "-q", "origin", "feat/alpha"]);
  await git(repoDir, [
    "branch",
    "--set-upstream-to=origin/feat/alpha",
    "feat/alpha",
  ]);
  await git(repoDir, ["remote", "set-head", "origin", "-a"]);

  // Local commit ahead of origin/main.
  await writeFile(path.join(repoDir, "main.txt"), "main only\n");
  await git(repoDir, ["add", "main.txt"]);
  await git(repoDir, ["commit", "-q", "-m", "local ahead commit"]);
  hashes.ahead = (await git(repoDir, ["rev-parse", "HEAD"])).trim();

  // Rename.
  await git(repoDir, ["mv", "a.txt", "renamed.txt"]);
  await git(repoDir, ["commit", "-q", "-m", "rename a.txt to renamed.txt"]);
  hashes.rename = (await git(repoDir, ["rev-parse", "HEAD"])).trim();

  // Binary file.
  await writeFile(
    path.join(repoDir, "blob.bin"),
    Buffer.from([0, 1, 2, 3, 0, 255, 254, 10]),
  );
  await git(repoDir, ["add", "blob.bin"]);
  await git(repoDir, ["commit", "-q", "-m", "add binary blob"]);
  hashes.binary = (await git(repoDir, ["rev-parse", "HEAD"])).trim();

  // Multi-line commit body.
  await writeFile(path.join(repoDir, "notes.txt"), "note\n");
  await git(repoDir, ["add", "notes.txt"]);
  await git(repoDir, [
    "commit",
    "-q",
    "-m",
    "multiline subject",
    "-m",
    "body line 1\nbody line 2",
  ]);
  hashes.body = (await git(repoDir, ["rev-parse", "HEAD"])).trim();

  // File whose name starts with a dash.
  await writeFile(path.join(repoDir, "-weird.txt"), "dash\n");
  await git(repoDir, ["add", "--", "-weird.txt"]);
  await git(repoDir, ["commit", "-q", "-m", "add dash file"]);
  hashes.dash = (await git(repoDir, ["rev-parse", "HEAD"])).trim();

  // Large diff: many lines.
  const manyLines =
    Array.from({ length: 1500 }, (_, index) => `line ${index + 1}`).join(
      "\n",
    ) + "\n";
  await writeFile(path.join(repoDir, "many.txt"), manyLines);
  await git(repoDir, ["add", "many.txt"]);
  await git(repoDir, ["commit", "-q", "-m", "add many lines"]);
  hashes.many = (await git(repoDir, ["rev-parse", "HEAD"])).trim();

  // Large diff: one very long line over the 200 KB byte cap.
  await writeFile(
    path.join(repoDir, "long.txt"),
    `${"x".repeat(DIFF_MAX_BYTES + 5000)}\n`,
  );
  await git(repoDir, ["add", "long.txt"]);
  await git(repoDir, ["commit", "-q", "-m", "add long line"]);
  hashes.long = (await git(repoDir, ["rev-parse", "HEAD"])).trim();

  // Stash.
  await writeFile(
    path.join(repoDir, "notes.txt"),
    "note\nstashed change\n",
  );
  await git(repoDir, ["stash", "push", "-q", "-m", "wip stash"]);
  hashes.stash = (await git(repoDir, ["rev-parse", "stash@{0}"])).trim();

  // Linked worktree with its own commit.
  await git(repoDir, ["worktree", "add", "-q", "-b", "wt/extra", worktreeDir]);
  await writeFile(path.join(worktreeDir, "wt.txt"), "worktree\n");
  await git(worktreeDir, ["add", "wt.txt"]);
  await git(worktreeDir, ["commit", "-q", "-m", "worktree commit"]);
  hashes.wt = (await git(worktreeDir, ["rev-parse", "HEAD"])).trim();

  // Unborn repository with an untracked file.
  await git(unbornDir, ["init", "-q", "-b", "main"]);
  await writeFile(path.join(unbornDir, "todo.txt"), "wip\n");
}, 60_000);

afterAll(async () => {
  if (tempRoot) {
    await rm(tempRoot, { recursive: true, force: true });
  }
}, 30_000);

describe("contracts and settings", () => {
  test("settings schema defaults, ranges and metadata", () => {
    expect(GitTreeSettingsSchema.parse({})).toEqual(
      DEFAULT_GIT_TREE_SETTINGS,
    );
    expect(DEFAULT_GIT_TREE_SETTINGS).toEqual({
      defaultCommitLimit: 100,
      showRemoteBranches: true,
      showTags: true,
      showStashes: true,
      autoPinInExplorer: false,
    });
    expect(GitTreeSettingsSchema.parse({}).autoPinInExplorer).toBe(false);
    expect(
      GitTreeSettingsSchema.safeParse({ autoPinInExplorer: true }).success,
    ).toBe(true);
    expect(
      GitTreeSettingsSchema.safeParse({ defaultCommitLimit: 24 }).success,
    ).toBe(false);
    expect(
      GitTreeSettingsSchema.safeParse({ defaultCommitLimit: 501 }).success,
    ).toBe(false);
    expect(
      GitTreeSettingsSchema.safeParse({ defaultCommitLimit: 25 }).success,
    ).toBe(true);
    expect(
      GitTreeSettingsSchema.safeParse({ defaultCommitLimit: 500 }).success,
    ).toBe(true);
    expect(gitTreeSettings.id).toBe("git-tree");
    expect(gitTreeSettings.scope).toBe("host");
    expect(gitTreeSettings.version).toBe(1);

    expect(gitTreeExplorerDeviceSettings.id).toBe(
      "git-tree-explorer-device",
    );
    expect(gitTreeExplorerDeviceSettings.scope).toBe("device");
    expect(gitTreeExplorerDeviceSettings.version).toBe(1);
    expect(gitTreeExplorerDeviceSettings.schema.parse({})).toEqual({
      dismissedWorkspaceIds: [],
    });
    expect(
      gitTreeExplorerDeviceSettings.schema.parse({
        dismissedWorkspaceIds: ["ws-a", "ws-b"],
      }),
    ).toEqual({ dismissedWorkspaceIds: ["ws-a", "ws-b"] });
  });

  test("RPC names and hashes/ref filters are validated before reaching git", () => {
    expect(gitTreeOverviewRpc.name).toBe("git.tree.overview");
    expect(gitTreeCommitDetailRpc.name).toBe("git.tree.commit_detail");
    expect(gitTreeCommitFileDiffRpc.name).toBe("git.tree.commit_file_diff");
    expect(gitTreeHasRepoRpc.name).toBe("git.tree.has_repo");

    expect(
      GitTreeOverviewInputSchema.safeParse({ directory: "/repo" }).success,
    ).toBe(true);
    expect(
      GitTreeOverviewInputSchema.safeParse({
        directory: "/repo",
        refFilter: "--exec=echo hi",
      }).success,
    ).toBe(false);
    expect(
      GitTreeOverviewInputSchema.safeParse({
        directory: "/repo",
        refFilter: "  --upload-pack=echo hi",
      }).success,
    ).toBe(false);
    expect(
      GitTreeOverviewInputSchema.safeParse({
        directory: "/repo",
        scope: "ref",
      }).success,
    ).toBe(false);
    expect(
      GitTreeOverviewInputSchema.safeParse({
        directory: "/repo",
        scope: "ref",
        refFilter: "refs/heads/main",
      }).success,
    ).toBe(true);

    expect(
      GitCommitDetailInputSchema.safeParse({
        directory: "/repo",
        hash: "--exec=echo hi",
      }).success,
    ).toBe(false);
    expect(
      GitCommitDetailInputSchema.safeParse({
        directory: "/repo",
        hash: "stash@{0}",
      }).success,
    ).toBe(true);
    expect(
      GitCommitDetailInputSchema.safeParse({
        directory: "/repo",
        hash: "abc",
      }).success,
    ).toBe(false);
    expect(
      GitCommitFileDiffInputSchema.safeParse({
        directory: "/repo",
        hash: "abcd1234",
        path: "a.txt",
        oldPath: "old.txt",
      }).success,
    ).toBe(true);
    expect(
      GitCommitFileDiffInputSchema.safeParse({
        directory: "/repo",
        hash: "--exec=echo hi",
        path: "a.txt",
      }).success,
    ).toBe(false);

    expect(
      DiscoveredRepoSchema.safeParse({
        path: "/repo/subapp",
        relativePath: "subapp",
        name: "subapp",
      }).success,
    ).toBe(true);
    expect(DiscoveredRepoSchema.safeParse({ path: "/repo" }).success).toBe(
      false,
    );
    expect(
      GitTreeOverviewInputSchema.safeParse({
        directory: "/repo",
        selectedRepoPath: "/repo/subapp",
      }).success,
    ).toBe(true);
  });

  test("resolveWorkspaceDirectory falls back through refresh, current and handle directory", async () => {
    const refreshed = {
      workspaces: {
        ref: () => ({
          directory: "/repo/handle",
          refresh: async () => ({
            workspaceDirectory: "",
            projectRootPath: "/repo/project-root",
          }),
          current: () => null,
        }),
      },
    } as unknown as PaseoApi;
    expect(await resolveWorkspaceDirectory(refreshed, "ws")).toBe(
      "/repo/project-root",
    );

    const currentFallback = {
      workspaces: {
        ref: () => ({
          directory: null,
          refresh: async () => {
            throw new Error("offline");
          },
          current: () => ({ workspaceDirectory: "/repo/current" }),
        }),
      },
    } as unknown as PaseoApi;
    expect(await resolveWorkspaceDirectory(currentFallback, "ws")).toBe(
      "/repo/current",
    );

    const handleDirectory = {
      workspaces: {
        ref: () => ({
          directory: "/repo/handle",
          refresh: async () => null,
          current: () => null,
        }),
      },
    } as unknown as PaseoApi;
    expect(await resolveWorkspaceDirectory(handleDirectory, "ws")).toBe(
      "/repo/handle",
    );

    const broken = {
      workspaces: {
        ref: () => {
          throw new Error("unknown workspace");
        },
      },
    } as unknown as PaseoApi;
    expect(await resolveWorkspaceDirectory(broken, "ws")).toBeNull();
  });
});

describe("git.tree.overview", () => {
  test("returns repository metadata, branches, tags, stashes, worktrees and commits", async () => {
    const overview = await getGitTreeOverview(
      { workspaceId: "ws-main" },
      { paseo },
    );

    expect(overview.isGitRepo).toBe(true);
    expect(overview.error).toBeNull();
    expect(overview.repoRoot).toBe(await realpath(repoDir));
    expect(overview.repoName).toBe("alpha");
    expect(overview.currentBranch).toBe("main");
    expect(overview.isDetachedHead).toBe(false);
    expect(overview.headHash).toBe(hashes.long);
    expect(overview.workingTree).toEqual({
      staged: 0,
      unstaged: 0,
      untracked: 0,
      conflicted: 0,
      clean: true,
    });

    // Local branches and upstream tracking.
    const localNames = overview.branches.local.map((branch) => branch.name);
    expect(localNames).toContain("main");
    expect(localNames).toContain("feat/alpha");
    expect(localNames).toContain("wt/extra");
    const main = overview.branches.local.find(
      (branch) => branch.name === "main",
    )!;
    expect(main.isCurrent).toBe(true);
    expect(main.upstream).toBe("origin/main");
    expect(main.ahead).toBe(7);
    expect(main.behind).toBe(0);
    const feat = overview.branches.local.find(
      (branch) => branch.name === "feat/alpha",
    )!;
    expect(feat.isCurrent).toBe(false);
    expect(feat.upstream).toBe("origin/feat/alpha");
    expect(feat.ahead).toBe(0);
    expect(feat.behind).toBe(0);
    const wtBranch = overview.branches.local.find(
      (branch) => branch.name === "wt/extra",
    )!;
    expect(wtBranch.upstream).toBeNull();
    expect(wtBranch.isCurrent).toBe(false);

    // Remote branches (symbolic origin/HEAD is skipped).
    expect(overview.branches.remote.map((branch) => branch.name)).toEqual([
      "origin/feat/alpha",
      "origin/main",
    ]);
    expect(
      overview.branches.remote.every(
        (branch) => branch.isRemote && branch.remoteName === "origin",
      ),
    ).toBe(true);

    // Tags.
    expect(overview.tags.map((tag) => tag.name)).toEqual(["light", "v1.0"]);
    expect(
      overview.tags.find((tag) => tag.name === "v1.0")!.subject,
    ).toContain("release v1.0");

    // Stashes.
    expect(overview.stashes).toHaveLength(1);
    expect(overview.stashes[0]).toEqual({
      index: 0,
      selector: "stash@{0}",
      hash: hashes.stash,
      shortHash: hashes.stash.slice(0, 7),
      message: "On main: wip stash",
      date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    });

    // Worktrees.
    expect(overview.worktrees).toHaveLength(2);
    const realMainDir = await realpath(repoDir);
    const realWorktreeDir = await realpath(worktreeDir);
    const mainWorktree = overview.worktrees.find(
      (worktree) => worktree.path === realMainDir,
    )!;
    expect(mainWorktree.branch).toBe("main");
    expect(mainWorktree.isCurrent).toBe(true);
    expect(mainWorktree.isDetached).toBe(false);
    const linkedWorktree = overview.worktrees.find(
      (worktree) => worktree.path === realWorktreeDir,
    )!;
    expect(linkedWorktree.branch).toBe("wt/extra");
    expect(linkedWorktree.isCurrent).toBe(false);
    expect(linkedWorktree.isDetached).toBe(false);

    // Commits: all branches/tags/remotes are included.
    expect(overview.hasMore).toBe(false);
    expect(overview.commits).toHaveLength(12);
    const byHash = new Map(
      overview.commits.map((commit) => [commit.hash, commit]),
    );
    expect(byHash.has(hashes.root)).toBe(true);
    expect(byHash.has(hashes.feature)).toBe(true);
    expect(byHash.has(hashes.merge)).toBe(true);
    expect(byHash.has(hashes.wt)).toBe(true);

    const mergeCommit = byHash.get(hashes.merge)!;
    expect(mergeCommit.parents).toEqual([hashes.mainChange, hashes.feature]);
    expect(mergeCommit.subject).toBe("Merge branch 'feat/alpha'");
    expect(mergeCommit.refs).toContain("tag: v1.0");
    expect(mergeCommit.refs).toContain("origin/main");

    const rootCommit = byHash.get(hashes.root)!;
    expect(rootCommit.parents).toEqual([]);
    expect(rootCommit.authorName).toBe("Alice");
    expect(rootCommit.authorEmail).toBe("alice@example.com");
    expect(rootCommit.subject).toBe("initial commit");

    const specialCommit = byHash.get(hashes.mainChange)!;
    expect(specialCommit.authorName).toBe('Alicé "Q" | dev');
    expect(specialCommit.subject).toBe('main | "quotes" `tick` & $dollar');
    expect(specialCommit.authorDate).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    expect(byHash.get(hashes.long)!.refs).toContain("HEAD -> main");
    expect(byHash.get(hashes.feature)!.refs).toContain("feat/alpha");
    expect(byHash.get(hashes.feature)!.refs).toContain(
      "origin/feat/alpha",
    );
    expect(byHash.get(hashes.wt)!.refs).toContain("wt/extra");
  });

  test("supports limit, skip and hasMore pagination", async () => {
    const firstPage = await getGitTreeOverview(
      { directory: repoDir, limit: 2, skip: 0 },
      { paseo },
    );
    expect(firstPage.commits).toHaveLength(2);
    expect(firstPage.hasMore).toBe(true);

    const secondPage = await getGitTreeOverview(
      { directory: repoDir, limit: 2, skip: 2 },
      { paseo },
    );
    expect(secondPage.commits).toHaveLength(2);
    expect(secondPage.hasMore).toBe(true);
    const firstHashes = new Set(firstPage.commits.map((commit) => commit.hash));
    expect(
      secondPage.commits.every((commit) => !firstHashes.has(commit.hash)),
    ).toBe(true);

    const all = await getGitTreeOverview(
      { directory: repoDir, limit: 100 },
      { paseo },
    );
    expect(all.commits).toHaveLength(12);
    expect(all.hasMore).toBe(false);
  });

  test("scopes to HEAD and specific refs", async () => {
    const head = await getGitTreeOverview(
      { directory: repoDir, scope: "head" },
      { paseo },
    );
    expect(head.error).toBeNull();
    expect(head.commits).toHaveLength(11);
    expect(head.commits.some((commit) => commit.hash === hashes.wt)).toBe(
      false,
    );
    expect(head.commits.some((commit) => commit.hash === hashes.long)).toBe(
      true,
    );

    const featureRef = await getGitTreeOverview(
      {
        directory: repoDir,
        scope: "ref",
        refFilter: "refs/heads/feat/alpha",
      },
      { paseo },
    );
    expect(featureRef.commits.map((commit) => commit.hash).sort()).toEqual(
      [hashes.root, hashes.feature].sort(),
    );

    const tagRef = await getGitTreeOverview(
      { directory: repoDir, scope: "ref", refFilter: "refs/tags/v1.0" },
      { paseo },
    );
    expect(tagRef.commits.map((commit) => commit.hash).sort()).toEqual(
      [hashes.root, hashes.feature, hashes.mainChange, hashes.merge].sort(),
    );

    const worktreeRef = await getGitTreeOverview(
      { directory: repoDir, scope: "ref", refFilter: "refs/heads/wt/extra" },
      { paseo },
    );
    expect(worktreeRef.commits).toHaveLength(12);

    const missingRef = await getGitTreeOverview(
      { directory: repoDir, scope: "ref", refFilter: "refs/heads/nope" },
      { paseo },
    );
    expect(missingRef.isGitRepo).toBe(true);
    expect(missingRef.commits).toEqual([]);
    expect(missingRef.error).toBeTruthy();
  });

  test("searches by hash prefix, author, subject, refs, and paginates filtered results", async () => {
    const byHash = await getGitTreeOverview(
      { directory: repoDir, search: hashes.root.slice(0, 8) },
      { paseo },
    );
    expect(byHash.commits.map((commit) => commit.hash)).toEqual([hashes.root]);

    const byAuthor = await getGitTreeOverview(
      { directory: repoDir, search: "alicé" },
      { paseo },
    );
    expect(byAuthor.commits.map((commit) => commit.hash)).toEqual([
      hashes.mainChange,
    ]);

    const bySubject = await getGitTreeOverview(
      { directory: repoDir, search: "FEATURE" },
      { paseo },
    );
    expect(bySubject.commits.map((commit) => commit.hash)).toEqual([
      hashes.feature,
    ]);

    const byRef = await getGitTreeOverview(
      { directory: repoDir, search: "origin/feat" },
      { paseo },
    );
    expect(byRef.commits.map((commit) => commit.hash)).toEqual([
      hashes.feature,
    ]);

    const none = await getGitTreeOverview(
      { directory: repoDir, search: "no-such-commit-anywhere" },
      { paseo },
    );
    expect(none.commits).toEqual([]);
    expect(none.hasMore).toBe(false);

    const pageOne = await getGitTreeOverview(
      { directory: repoDir, search: "add", limit: 2, skip: 0 },
      { paseo },
    );
    expect(pageOne.commits).toHaveLength(2);
    expect(pageOne.hasMore).toBe(true);
    const pageTwo = await getGitTreeOverview(
      { directory: repoDir, search: "add", limit: 2, skip: 2 },
      { paseo },
    );
    expect(pageTwo.commits).toHaveLength(2);
    expect(pageTwo.hasMore).toBe(true);
    const pageOneHashes = new Set(
      pageOne.commits.map((commit) => commit.hash),
    );
    expect(
      pageTwo.commits.every((commit) => !pageOneHashes.has(commit.hash)),
    ).toBe(true);
  });

  test("applies host settings and input overrides", async () => {
    const quietSettings: GitTreeSettingsValues = {
      ...DEFAULT_GIT_TREE_SETTINGS,
      defaultCommitLimit: 25,
      showRemoteBranches: false,
      showTags: false,
      showStashes: false,
    };
    const quiet = await getGitTreeOverview(
      { directory: repoDir },
      { paseo, settings: quietSettings },
    );
    expect(quiet.commits).toHaveLength(12);
    expect(quiet.branches.remote).toEqual([]);
    expect(quiet.tags).toEqual([]);
    expect(quiet.stashes).toEqual([]);
    const mergeCommit = quiet.commits.find(
      (commit) => commit.hash === hashes.merge,
    )!;
    expect(mergeCommit.refs).toEqual([]);

    const overridden = await getGitTreeOverview(
      { directory: repoDir, includeRemotes: true, includeStashes: true },
      { paseo, settings: quietSettings },
    );
    expect(overridden.branches.remote).toHaveLength(2);
    expect(overridden.stashes).toHaveLength(1);
    expect(overridden.tags).toEqual([]);
  });

  test("handles a detached HEAD", async () => {
    const detachedDir = await mkdtemp(
      path.join(tmpdir(), "git-tree-detached-"),
    );
    try {
      await git(detachedDir, ["init", "-q", "-b", "main"]);
      await writeFile(path.join(detachedDir, "a.txt"), "a\n");
      await git(detachedDir, ["add", "a.txt"]);
      await git(detachedDir, ["commit", "-q", "-m", "only commit"]);
      const head = (await git(detachedDir, ["rev-parse", "HEAD"])).trim();
      await git(detachedDir, ["checkout", "-q", "--detach", "HEAD"]);

      const overview = await getGitTreeOverview(
        { directory: detachedDir },
        { paseo },
      );
      expect(overview.isGitRepo).toBe(true);
      expect(overview.isDetachedHead).toBe(true);
      expect(overview.currentBranch).toBeNull();
      expect(overview.headHash).toBe(head);
      expect(overview.branches.local).toHaveLength(1);
      expect(overview.branches.local[0]!.name).toBe("main");
      expect(overview.branches.local[0]!.isCurrent).toBe(false);
      expect(overview.worktrees).toHaveLength(1);
      expect(overview.worktrees[0]!.isCurrent).toBe(true);
      expect(overview.worktrees[0]!.isDetached).toBe(true);
      expect(overview.worktrees[0]!.branch).toBeNull();
      expect(overview.commits.map((commit) => commit.hash)).toEqual([head]);

      const headScope = await getGitTreeOverview(
        { directory: detachedDir, scope: "head" },
        { paseo },
      );
      expect(headScope.commits.map((commit) => commit.hash)).toEqual([head]);
    } finally {
      await rm(detachedDir, { recursive: true, force: true });
    }
  }, 30_000);

  test("resolves a linked worktree target", async () => {
    const overview = await getGitTreeOverview(
      { workspaceId: "ws-worktree" },
      { paseo },
    );
    expect(overview.isGitRepo).toBe(true);
    expect(overview.repoRoot).toBe(await realpath(worktreeDir));
    expect(overview.currentBranch).toBe("wt/extra");
    expect(overview.headHash).toBe(hashes.wt);
    expect(overview.isDetachedHead).toBe(false);
    expect(overview.workingTree.clean).toBe(true);

    const realWorktreeDir = await realpath(worktreeDir);
    const realMainDir = await realpath(repoDir);
    const linked = overview.worktrees.find(
      (worktree) => worktree.path === realWorktreeDir,
    )!;
    const mainWorktree = overview.worktrees.find(
      (worktree) => worktree.path === realMainDir,
    )!;
    expect(linked.isCurrent).toBe(true);
    expect(linked.branch).toBe("wt/extra");
    expect(mainWorktree.isCurrent).toBe(false);

    const wtBranch = overview.branches.local.find(
      (branch) => branch.name === "wt/extra",
    )!;
    const mainBranch = overview.branches.local.find(
      (branch) => branch.name === "main",
    )!;
    expect(wtBranch.isCurrent).toBe(true);
    expect(mainBranch.isCurrent).toBe(false);
  });

  test("handles an unborn repository with zero commits", async () => {
    const overview = await getGitTreeOverview(
      { workspaceId: "ws-unborn" },
      { paseo },
    );
    expect(overview.isGitRepo).toBe(true);
    expect(overview.error).toBeNull();
    expect(overview.repoRoot).toBe(await realpath(unbornDir));
    expect(overview.repoName).toBe("unborn");
    expect(overview.currentBranch).toBe("main");
    expect(overview.headHash).toBeNull();
    expect(overview.isDetachedHead).toBe(false);
    expect(overview.commits).toEqual([]);
    expect(overview.hasMore).toBe(false);
    expect(overview.branches).toEqual({ local: [], remote: [] });
    expect(overview.tags).toEqual([]);
    expect(overview.stashes).toEqual([]);
    expect(overview.workingTree).toEqual({
      staged: 0,
      unstaged: 0,
      untracked: 1,
      conflicted: 0,
      clean: false,
    });
    expect(overview.worktrees).toHaveLength(1);
    expect(overview.worktrees[0]!.branch).toBe("main");
    expect(overview.worktrees[0]!.head).toBeNull();
    expect(overview.worktrees[0]!.isCurrent).toBe(true);

    const headScope = await getGitTreeOverview(
      { directory: unbornDir, scope: "head" },
      { paseo },
    );
    expect(headScope.isGitRepo).toBe(true);
    expect(headScope.commits).toEqual([]);
    expect(headScope.error).toBeNull();
  });

  test("handles non-git, missing and unknown directories gracefully", async () => {
    const nonGit = await getGitTreeOverview(
      { directory: nonGitDir },
      { paseo },
    );
    expect(nonGit.isGitRepo).toBe(false);
    expect(nonGit.repoRoot).toBeNull();
    expect(nonGit.commits).toEqual([]);
    expect(nonGit.worktrees).toEqual([]);
    expect(nonGit.discoveredRepos).toEqual([]);
    expect(nonGit.activeRepoRelativePath).toBeNull();
    expect(nonGit.error).toBe("Not a git repository.");

    const missing = await getGitTreeOverview(
      { directory: path.join(tempRoot, "does-not-exist") },
      { paseo },
    );
    expect(missing.isGitRepo).toBe(false);
    expect(missing.error).toBe("Workspace directory is unavailable.");

    const noWorkspace = await getGitTreeOverview(
      { workspaceId: "ws-missing" },
      { paseo },
    );
    expect(noWorkspace.isGitRepo).toBe(false);
    expect(noWorkspace.error).toBe("No workspace directory.");

    const noTarget = await getGitTreeOverview({}, { paseo });
    expect(noTarget.isGitRepo).toBe(false);
    expect(noTarget.error).toBe("No workspace directory.");
  });

  test("summarizes dirty working tree changes and merge conflicts", async () => {
    const dirtyDir = await mkdtemp(path.join(tmpdir(), "git-tree-dirty-"));
    try {
      await git(dirtyDir, ["init", "-q", "-b", "main"]);
      await writeFile(path.join(dirtyDir, "a.txt"), "original\n");
      await git(dirtyDir, ["add", "a.txt"]);
      await git(dirtyDir, ["commit", "-q", "-m", "base"]);
      await writeFile(path.join(dirtyDir, "a.txt"), "modified\n");
      await writeFile(path.join(dirtyDir, "staged.txt"), "staged\n");
      await git(dirtyDir, ["add", "staged.txt"]);
      await writeFile(path.join(dirtyDir, "untracked.txt"), "untracked\n");

      const dirty = await getGitTreeOverview(
        { directory: dirtyDir },
        { paseo },
      );
      expect(dirty.workingTree).toEqual({
        staged: 1,
        unstaged: 1,
        untracked: 1,
        conflicted: 0,
        clean: false,
      });

      // Create a real merge conflict.
      await git(dirtyDir, ["stash", "push", "-q", "--include-untracked"]);
      await git(dirtyDir, ["checkout", "-q", "-b", "feature"]);
      await writeFile(path.join(dirtyDir, "a.txt"), "feature side\n");
      await git(dirtyDir, ["commit", "-q", "-am", "feature edit"]);
      await git(dirtyDir, ["checkout", "-q", "main"]);
      await writeFile(path.join(dirtyDir, "a.txt"), "main side\n");
      await git(dirtyDir, ["commit", "-q", "-am", "main edit"]);
      let conflictFailed = false;
      try {
        await git(dirtyDir, ["merge", "-q", "--no-ff", "feature", "-m", "merge"]);
      } catch {
        conflictFailed = true;
      }
      expect(conflictFailed).toBe(true);
      expect(await git(dirtyDir, ["diff", "--name-only", "--diff-filter=U"])).toContain(
        "a.txt",
      );

      const conflicted = await getGitTreeOverview(
        { directory: dirtyDir },
        { paseo },
      );
      expect(conflicted.workingTree.conflicted).toBe(1);
      expect(conflicted.workingTree.clean).toBe(false);
    } finally {
      await rm(dirtyDir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("git.tree.commit_detail", () => {
  test("returns root commit metadata and added files", async () => {
    const detail = await getCommitDetail(
      { workspaceId: "ws-main", hash: hashes.root },
      { paseo },
    );
    expect(detail.hash).toBe(hashes.root);
    expect(detail.shortHash.length).toBeGreaterThanOrEqual(7);
    expect(detail.parents).toEqual([]);
    expect(detail.authorName).toBe("Alice");
    expect(detail.authorEmail).toBe("alice@example.com");
    expect(detail.authorDate).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(detail.committerName).toBe("Alice");
    expect(detail.committerDate).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(detail.subject).toBe("initial commit");
    expect(detail.body).toBe("");
    expect(detail.stats).toEqual({
      filesChanged: 1,
      insertions: 2,
      deletions: 0,
    });
    expect(detail.files).toEqual([
      {
        path: "a.txt",
        status: "A",
        additions: 2,
        deletions: 0,
        binary: false,
      },
    ]);
  });

  test("reports renames, binary files, merge diffs and multiline bodies", async () => {
    const rename = await getCommitDetail(
      { directory: repoDir, hash: hashes.rename },
      { paseo },
    );
    expect(rename.subject).toBe("rename a.txt to renamed.txt");
    expect(rename.files).toEqual([
      {
        path: "renamed.txt",
        oldPath: "a.txt",
        status: "R",
        additions: 0,
        deletions: 0,
        binary: false,
      },
    ]);
    expect(rename.stats).toEqual({
      filesChanged: 1,
      insertions: 0,
      deletions: 0,
    });

    const binary = await getCommitDetail(
      { directory: repoDir, hash: hashes.binary },
      { paseo },
    );
    expect(binary.files).toEqual([
      {
        path: "blob.bin",
        status: "A",
        additions: null,
        deletions: null,
        binary: true,
      },
    ]);
    expect(binary.stats).toEqual({
      filesChanged: 1,
      insertions: 0,
      deletions: 0,
    });

    const merge = await getCommitDetail(
      { directory: repoDir, hash: hashes.merge },
      { paseo },
    );
    expect(merge.parents).toEqual([hashes.mainChange, hashes.feature]);
    expect(merge.refs).toContain("tag: v1.0");
    expect(merge.files).toEqual([
      {
        path: "feature.txt",
        status: "A",
        additions: 1,
        deletions: 0,
        binary: false,
      },
    ]);
    expect(merge.stats).toEqual({
      filesChanged: 1,
      insertions: 1,
      deletions: 0,
    });

    const body = await getCommitDetail(
      { directory: repoDir, hash: hashes.body },
      { paseo },
    );
    expect(body.subject).toBe("multiline subject");
    expect(body.body).toBe("body line 1\nbody line 2");
  });

  test("accepts a stash selector and resolves its commit hash", async () => {
    const detail = await getCommitDetail(
      { directory: repoDir, hash: "stash@{0}" },
      { paseo },
    );
    expect(detail.hash).toBe(hashes.stash);
    expect(detail.shortHash).toMatch(/^[0-9a-f]{7,}$/);
    expect(detail.stats).toEqual({
      filesChanged: 1,
      insertions: 1,
      deletions: 0,
    });
    expect(detail.files).toEqual([
      {
        path: "notes.txt",
        status: "M",
        additions: 1,
        deletions: 0,
        binary: false,
      },
    ]);
  });

  test("rejects invalid hashes and non-repository directories", async () => {
    await expect(
      getCommitDetail(
        { directory: repoDir, hash: "--exec=touch pwned" },
        { paseo },
      ),
    ).rejects.toThrow("Invalid commit hash");
    await expect(
      getCommitDetail({ directory: repoDir, hash: "abc" }, { paseo }),
    ).rejects.toThrow("Invalid commit hash");
    await expect(
      getCommitDetail({ directory: repoDir, hash: "HEAD" }, { paseo }),
    ).rejects.toThrow("Invalid commit hash");
    await expect(
      getCommitDetail(
        { directory: nonGitDir, hash: hashes.root },
        { paseo },
      ),
    ).rejects.toThrow("Not a git repository");
    await expect(
      getCommitDetail(
        { workspaceId: "ws-missing", hash: hashes.root },
        { paseo },
      ),
    ).rejects.toThrow("No workspace directory");
    await expect(
      getCommitDetail(
        {
          directory: path.join(tempRoot, "does-not-exist"),
          hash: hashes.root,
        },
        { paseo },
      ),
    ).rejects.toThrow("Workspace directory is unavailable");
    await expect(
      getCommitDetail({ directory: repoDir, hash: "deadbeef" }, { paseo }),
    ).rejects.toThrow();
  });
});

describe("git.tree.commit_file_diff", () => {
  test("returns patch text for added, renamed, binary and dash-prefixed files", async () => {
    const added = await getCommitFileDiff(
      { directory: repoDir, hash: hashes.ahead, path: "main.txt" },
      { paseo },
    );
    expect(added.path).toBe("main.txt");
    expect(added.binary).toBe(false);
    expect(added.truncated).toBe(false);
    expect(added.diff).toContain("diff --git a/main.txt b/main.txt");
    expect(added.diff).toContain("@@ -0,0 +1 @@");
    expect(added.diff).toContain("+main only");

    const rootDiff = await getCommitFileDiff(
      { directory: repoDir, hash: hashes.root, path: "a.txt" },
      { paseo },
    );
    expect(rootDiff.diff).toContain("new file mode 100644");
    expect(rootDiff.diff).toContain("+line1");
    expect(rootDiff.diff).toContain("+line2");

    const renameDiff = await getCommitFileDiff(
      {
        directory: repoDir,
        hash: hashes.rename,
        path: "renamed.txt",
        oldPath: "a.txt",
      },
      { paseo },
    );
    expect(renameDiff.binary).toBe(false);
    expect(renameDiff.diff).toContain("rename from a.txt");
    expect(renameDiff.diff).toContain("rename to renamed.txt");

    const binaryDiff = await getCommitFileDiff(
      { directory: repoDir, hash: hashes.binary, path: "blob.bin" },
      { paseo },
    );
    expect(binaryDiff.binary).toBe(true);
    expect(binaryDiff.truncated).toBe(false);
    expect(binaryDiff.diff).toContain("Binary files");

    const dashDiff = await getCommitFileDiff(
      { directory: repoDir, hash: hashes.dash, path: "-weird.txt" },
      { paseo },
    );
    expect(dashDiff.binary).toBe(false);
    expect(dashDiff.diff).toContain("diff --git a/-weird.txt b/-weird.txt");
    expect(dashDiff.diff).toContain("+dash");
  });

  test("caps large diffs at 1,200 lines and 200 KB and truncates cleanly", async () => {
    const many = await getCommitFileDiff(
      { directory: repoDir, hash: hashes.many, path: "many.txt" },
      { paseo },
    );
    expect(many.truncated).toBe(true);
    expect(many.binary).toBe(false);
    expect(many.diff.split("\n").length).toBeLessThanOrEqual(DIFF_MAX_LINES);
    expect(Buffer.byteLength(many.diff, "utf8")).toBeLessThanOrEqual(
      DIFF_MAX_BYTES,
    );
    expect(many.diff).toContain("+line 1");

    const long = await getCommitFileDiff(
      { directory: repoDir, hash: hashes.long, path: "long.txt" },
      { paseo },
    );
    expect(long.truncated).toBe(true);
    expect(long.binary).toBe(false);
    expect(Buffer.byteLength(long.diff, "utf8")).toBeLessThanOrEqual(
      DIFF_MAX_BYTES,
    );
    expect(long.diff.length).toBeLessThanOrEqual(DIFF_MAX_BYTES);
  });

  test("capDiffOutput keeps UTF-8 code points intact when truncating bytes", () => {
    const raw = `header\n+${"가".repeat(80_000)}\n`;
    const capped = capDiffOutput(raw);
    expect(capped.truncated).toBe(true);
    expect(capped.diff).not.toContain("\uFFFD");
    expect(Buffer.byteLength(capped.diff, "utf8")).toBeLessThanOrEqual(
      DIFF_MAX_BYTES,
    );

    const small = capDiffOutput("diff --git a/a b/a\n+ok\n");
    expect(small.truncated).toBe(false);
    expect(small.diff).toBe("diff --git a/a b/a\n+ok\n");
  });

  test("rejects invalid hashes, paths and non-repository directories", async () => {
    await expect(
      getCommitFileDiff(
        { directory: repoDir, hash: "--exec=touch pwned", path: "a.txt" },
        { paseo },
      ),
    ).rejects.toThrow("Invalid commit hash");
    await expect(
      getCommitFileDiff(
        { directory: repoDir, hash: hashes.root, path: "" },
        { paseo },
      ),
    ).rejects.toThrow("Invalid file path");
    await expect(
      getCommitFileDiff(
        { directory: nonGitDir, hash: hashes.root, path: "a.txt" },
        { paseo },
      ),
    ).rejects.toThrow("Not a git repository");
    await expect(
      getCommitFileDiff(
        { workspaceId: "ws-missing", hash: hashes.root, path: "a.txt" },
        { paseo },
      ),
    ).rejects.toThrow("No workspace directory");
  });

  test("overview and detail reject option-like ref filters", async () => {
    await expect(
      getGitTreeOverview(
        { directory: repoDir, scope: "ref", refFilter: "--exec=echo hi" },
        { paseo },
      ),
    ).rejects.toThrow("Invalid ref filter");
    await expect(
      getGitTreeOverview(
        { directory: repoDir, refFilter: " --upload-pack=echo hi" },
        { paseo },
      ),
    ).rejects.toThrow("Invalid ref filter");
    await expect(
      getGitTreeOverview(
        { directory: repoDir, scope: "ref" },
        { paseo },
      ),
    ).rejects.toThrow("Invalid ref filter");
  });
});

describe("checkHasGitRepo", () => {
  test("detects a git repository root", async () => {
    const result = await checkHasGitRepo({ directory: repoDir }, { paseo });
    expect(result).toEqual({
      hasRepo: true,
      repoRoot: await realpath(repoDir),
    });
  });

  test("detects a nested repository inside a non-git workspace", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "git-tree-hasrepo-"));
    try {
      const subapp = path.join(root, "subapp");
      await createGitRepo(subapp);
      await commitFile(subapp, "readme.txt", "hello\n", "nested commit");
      const rootReal = await realpath(root);
      const expected = {
        hasRepo: true,
        repoRoot: path.join(rootReal, "subapp"),
      };
      expect(
        await checkHasGitRepo({ directory: root }, { paseo }),
      ).toEqual(expected);
      expect(
        await checkHasGitRepo(
          { workspaceId: "ws-root" },
          { paseo: createFakePaseo({ "ws-root": root }) },
        ),
      ).toEqual(expected);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  test("returns false for non-git directories without nested repositories", async () => {
    expect(
      await checkHasGitRepo({ directory: nonGitDir }, { paseo }),
    ).toEqual({ hasRepo: false, repoRoot: null });
    expect(await checkHasGitRepo({}, { paseo })).toEqual({
      hasRepo: false,
      repoRoot: null,
    });
  });
});

describe("nested Git repository discovery", () => {
  test("auto-discovers a single nested repo in a non-git workspace", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "git-tree-nested-one-"));
    try {
      const subapp = path.join(root, "subapp");
      await createGitRepo(subapp);
      const head = await commitFile(
        subapp,
        "readme.txt",
        "hello\n",
        "nested commit",
      );
      const rootReal = await realpath(root);
      const expectedRepo = {
        path: path.join(rootReal, "subapp"),
        relativePath: "subapp",
        name: "subapp",
      };

      const overview = await getGitTreeOverview(
        { directory: root },
        { paseo },
      );
      expect(overview.isGitRepo).toBe(true);
      expect(overview.error).toBeNull();
      expect(overview.discoveredRepos).toEqual([expectedRepo]);
      expect(overview.activeRepoRelativePath).toBe("subapp");
      expect(overview.repoRoot).toBe(expectedRepo.path);
      expect(overview.repoName).toBe("subapp");
      expect(overview.currentBranch).toBe("main");
      expect(overview.headHash).toBe(head);
      expect(overview.branches.local.map((branch) => branch.name)).toEqual([
        "main",
      ]);
      expect(overview.workingTree.clean).toBe(true);
      expect(overview.commits).toHaveLength(1);
      expect(overview.commits[0]!.subject).toBe("nested commit");

      // Workspace resolution goes through the same discovery path.
      const viaWorkspace = await getGitTreeOverview(
        { workspaceId: "ws-nested" },
        { paseo: createFakePaseo({ "ws-nested": root }) },
      );
      expect(viaWorkspace.isGitRepo).toBe(true);
      expect(viaWorkspace.discoveredRepos).toEqual([expectedRepo]);
      expect(viaWorkspace.activeRepoRelativePath).toBe("subapp");
      expect(viaWorkspace.repoRoot).toBe(expectedRepo.path);

      // Detail and file diff use the active nested repoRoot.
      const detail = await getCommitDetail(
        { directory: overview.repoRoot!, hash: head },
        { paseo },
      );
      expect(detail.hash).toBe(head);
      expect(detail.subject).toBe("nested commit");
      expect(detail.files).toEqual([
        {
          path: "readme.txt",
          status: "A",
          additions: 1,
          deletions: 0,
          binary: false,
        },
      ]);

      const diff = await getCommitFileDiff(
        {
          directory: overview.repoRoot!,
          hash: head,
          path: "readme.txt",
        },
        { paseo },
      );
      expect(diff.binary).toBe(false);
      expect(diff.truncated).toBe(false);
      expect(diff.diff).toContain("+hello");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  test("defaults to the first discovered repo and switches with selectedRepoPath", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "git-tree-nested-many-"));
    try {
      const repoB = path.join(root, "repo-b");
      const repoA = path.join(root, "repo-a");
      await createGitRepo(repoB);
      const headB = await commitFile(
        repoB,
        "b.txt",
        "b\n",
        "commit in repo-b",
      );
      await createGitRepo(repoA);
      const headA = await commitFile(
        repoA,
        "a.txt",
        "a\n",
        "commit in repo-a",
      );
      const rootReal = await realpath(root);
      const expectedRepos = [
        {
          path: path.join(rootReal, "repo-a"),
          relativePath: "repo-a",
          name: "repo-a",
        },
        {
          path: path.join(rootReal, "repo-b"),
          relativePath: "repo-b",
          name: "repo-b",
        },
      ];

      const defaultOverview = await getGitTreeOverview(
        { directory: root },
        { paseo },
      );
      expect(defaultOverview.isGitRepo).toBe(true);
      expect(defaultOverview.discoveredRepos).toEqual(expectedRepos);
      expect(defaultOverview.activeRepoRelativePath).toBe("repo-a");
      expect(defaultOverview.repoRoot).toBe(expectedRepos[0]!.path);
      expect(defaultOverview.repoName).toBe("repo-a");
      expect(defaultOverview.headHash).toBe(headA);
      expect(defaultOverview.commits.map((commit) => commit.subject)).toEqual([
        "commit in repo-a",
      ]);

      const switched = await getGitTreeOverview(
        {
          directory: root,
          selectedRepoPath: expectedRepos[1]!.path,
        },
        { paseo },
      );
      expect(switched.isGitRepo).toBe(true);
      expect(switched.discoveredRepos).toEqual(expectedRepos);
      expect(switched.activeRepoRelativePath).toBe("repo-b");
      expect(switched.repoRoot).toBe(expectedRepos[1]!.path);
      expect(switched.repoName).toBe("repo-b");
      expect(switched.currentBranch).toBe("main");
      expect(switched.headHash).toBe(headB);
      expect(switched.workingTree.clean).toBe(true);
      expect(switched.commits.map((commit) => commit.subject)).toEqual([
        "commit in repo-b",
      ]);

      const detail = await getCommitDetail(
        { directory: switched.repoRoot!, hash: headB },
        { paseo },
      );
      expect(detail.subject).toBe("commit in repo-b");
      expect(detail.files).toEqual([
        {
          path: "b.txt",
          status: "A",
          additions: 1,
          deletions: 0,
          binary: false,
        },
      ]);

      const diff = await getCommitFileDiff(
        {
          directory: switched.repoRoot!,
          hash: headB,
          path: "b.txt",
        },
        { paseo },
      );
      expect(diff.binary).toBe(false);
      expect(diff.diff).toContain("+b");

      const byRelativePath = await getGitTreeOverview(
        { directory: root, selectedRepoPath: "repo-b" },
        { paseo },
      );
      expect(byRelativePath.activeRepoRelativePath).toBe("repo-b");
      expect(byRelativePath.repoRoot).toBe(expectedRepos[1]!.path);

      const fallback = await getGitTreeOverview(
        { directory: root, selectedRepoPath: path.join(root, "missing") },
        { paseo },
      );
      expect(fallback.activeRepoRelativePath).toBe("repo-a");
      expect(fallback.repoRoot).toBe(expectedRepos[0]!.path);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  test("ignores .git inside node_modules and other ignored directories", async () => {
    const root = await mkdtemp(
      path.join(tmpdir(), "git-tree-nested-ignore-"),
    );
    const ignoredOnlyRoot = await mkdtemp(
      path.join(tmpdir(), "git-tree-nested-only-ignored-"),
    );
    try {
      const dependency = path.join(root, "node_modules", "pkg");
      await createGitRepo(dependency);
      await commitFile(
        dependency,
        "index.js",
        "module.exports = 1;\n",
        "ignored dependency",
      );

      const hiddenRepo = path.join(root, ".hidden", "repo");
      await createGitRepo(hiddenRepo);
      await commitFile(hiddenRepo, "hidden.txt", "hidden\n", "ignored hidden");

      const distRepo = path.join(root, "dist", "tool");
      await createGitRepo(distRepo);
      await commitFile(distRepo, "tool.txt", "tool\n", "ignored dist");

      const app = path.join(root, "app");
      await createGitRepo(app);
      const headApp = await commitFile(
        app,
        "app.txt",
        "app\n",
        "app commit",
      );
      const rootReal = await realpath(root);
      const expected = [
        {
          path: path.join(rootReal, "app"),
          relativePath: "app",
          name: "app",
        },
      ];

      expect(await discoverNestedGitRepos(root)).toEqual(expected);
      const overview = await getGitTreeOverview(
        { directory: root },
        { paseo },
      );
      expect(overview.isGitRepo).toBe(true);
      expect(overview.discoveredRepos).toEqual(expected);
      expect(overview.activeRepoRelativePath).toBe("app");
      expect(overview.repoRoot).toBe(expected[0]!.path);
      expect(overview.headHash).toBe(headApp);
      expect(overview.commits.map((commit) => commit.subject)).toEqual([
        "app commit",
      ]);

      // A root whose only Git repository lives under node_modules is not a repo.
      const ignoredDependency = path.join(
        ignoredOnlyRoot,
        "node_modules",
        "dep",
      );
      await createGitRepo(ignoredDependency);
      await commitFile(
        ignoredDependency,
        "dep.txt",
        "dep\n",
        "ignored only dependency",
      );
      const none = await getGitTreeOverview(
        { directory: ignoredOnlyRoot },
        { paseo },
      );
      expect(none.isGitRepo).toBe(false);
      expect(none.discoveredRepos).toEqual([]);
      expect(none.activeRepoRelativePath).toBeNull();
      expect(none.error).toBe("Not a git repository.");
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(ignoredOnlyRoot, { recursive: true, force: true });
    }
  }, 30_000);
});

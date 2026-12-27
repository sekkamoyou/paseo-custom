import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { isValidCommitHash, isValidRefFilter } from "./git-graph";

export const GitTreeSettingsSchema = z.object({
  /** Number of commits loaded initially before "Load more". */
  defaultCommitLimit: z.number().int().min(25).max(500).default(100),
  showRemoteBranches: z.boolean().default(true),
  showTags: z.boolean().default(true),
  showStashes: z.boolean().default(true),
  /** Automatically add the Git Tree tab to the background Explorer side panel. */
  autoPinInExplorer: z.boolean().default(false),
});

export type GitTreeSettingsValues = z.infer<typeof GitTreeSettingsSchema>;

export const DEFAULT_GIT_TREE_SETTINGS: GitTreeSettingsValues = {
  defaultCommitLimit: 100,
  showRemoteBranches: true,
  showTags: true,
  showStashes: true,
  autoPinInExplorer: false,
};

export const gitTreeSettings = defineSettings({
  id: "git-tree",
  scope: "host",
  version: 1,
  schema: GitTreeSettingsSchema,
});

export const GitTreeExplorerDeviceSettingsSchema = z.object({
  dismissedWorkspaceIds: z.array(z.string()).default([]),
});

export type GitTreeExplorerDeviceSettingsValues = z.infer<
  typeof GitTreeExplorerDeviceSettingsSchema
>;

export const DEFAULT_GIT_TREE_EXPLORER_DEVICE_SETTINGS: GitTreeExplorerDeviceSettingsValues =
  {
    dismissedWorkspaceIds: [],
  };

export const gitTreeExplorerDeviceSettings = defineSettings({
  id: "git-tree-explorer-device",
  scope: "device",
  version: 1,
  schema: GitTreeExplorerDeviceSettingsSchema,
});

export const GitTreeScopeSchema = z.enum(["all", "head", "ref"]);
export type GitTreeScope = z.infer<typeof GitTreeScopeSchema>;

export const GitWorkingTreeSchema = z.object({
  staged: z.number().int().nonnegative(),
  unstaged: z.number().int().nonnegative(),
  untracked: z.number().int().nonnegative(),
  conflicted: z.number().int().nonnegative(),
  clean: z.boolean(),
});
export type GitWorkingTree = z.infer<typeof GitWorkingTreeSchema>;

export const GitCommitSchema = z.object({
  hash: z.string(),
  shortHash: z.string(),
  parents: z.array(z.string()),
  authorName: z.string(),
  authorEmail: z.string(),
  authorDate: z.string(),
  committerName: z.string(),
  committerDate: z.string(),
  subject: z.string(),
  refs: z.array(z.string()),
});
export type GitCommit = z.infer<typeof GitCommitSchema>;

export const GitBranchSchema = z.object({
  name: z.string(),
  fullName: z.string(),
  hash: z.string(),
  shortHash: z.string(),
  isCurrent: z.boolean(),
  isRemote: z.boolean(),
  remoteName: z.string().nullable(),
  upstream: z.string().nullable(),
  ahead: z.number().int().nonnegative(),
  behind: z.number().int().nonnegative(),
  subject: z.string(),
});
export type GitBranch = z.infer<typeof GitBranchSchema>;

export const GitWorktreeSchema = z.object({
  path: z.string(),
  head: z.string().nullable(),
  branch: z.string().nullable(),
  isBare: z.boolean(),
  isDetached: z.boolean(),
  isCurrent: z.boolean(),
  isLocked: z.boolean(),
  isPrunable: z.boolean(),
});
export type GitWorktree = z.infer<typeof GitWorktreeSchema>;

export const GitTagSchema = z.object({
  name: z.string(),
  hash: z.string(),
  shortHash: z.string(),
  subject: z.string(),
});
export type GitTag = z.infer<typeof GitTagSchema>;

export const GitStashSchema = z.object({
  index: z.number().int().nonnegative(),
  selector: z.string(),
  hash: z.string(),
  shortHash: z.string(),
  message: z.string(),
  date: z.string(),
});
export type GitStash = z.infer<typeof GitStashSchema>;

export const DiscoveredRepoSchema = z.object({
  path: z.string(),
  relativePath: z.string(),
  name: z.string(),
});
export type DiscoveredRepo = z.infer<typeof DiscoveredRepoSchema>;

export const GitTreeOverviewSchema = z.object({
  isGitRepo: z.boolean(),
  repoRoot: z.string().nullable(),
  repoName: z.string().nullable(),
  currentBranch: z.string().nullable(),
  headHash: z.string().nullable(),
  isDetachedHead: z.boolean(),
  workingTree: GitWorkingTreeSchema,
  branches: z.object({
    local: z.array(GitBranchSchema),
    remote: z.array(GitBranchSchema),
  }),
  worktrees: z.array(GitWorktreeSchema),
  tags: z.array(GitTagSchema),
  stashes: z.array(GitStashSchema),
  commits: z.array(GitCommitSchema),
  hasMore: z.boolean(),
  error: z.string().nullable(),
  discoveredRepos: z.array(DiscoveredRepoSchema).default([]),
  activeRepoRelativePath: z.string().nullable().default(null),
});
export const GitTreeOverviewOutputSchema = GitTreeOverviewSchema;
export type GitTreeOverview = z.infer<typeof GitTreeOverviewSchema>;

export const GitCommitFileSchema = z.object({
  path: z.string(),
  oldPath: z.string().optional(),
  status: z.enum(["A", "M", "D", "R", "C", "T", "U"]),
  additions: z.number().int().nonnegative().nullable(),
  deletions: z.number().int().nonnegative().nullable(),
  binary: z.boolean(),
});
export type GitCommitFile = z.infer<typeof GitCommitFileSchema>;

export const GitCommitDetailSchema = z.object({
  hash: z.string(),
  shortHash: z.string(),
  parents: z.array(z.string()),
  authorName: z.string(),
  authorEmail: z.string(),
  authorDate: z.string(),
  committerName: z.string(),
  committerDate: z.string(),
  subject: z.string(),
  body: z.string(),
  refs: z.array(z.string()),
  stats: z.object({
    filesChanged: z.number().int().nonnegative(),
    insertions: z.number().int().nonnegative(),
    deletions: z.number().int().nonnegative(),
  }),
  files: z.array(GitCommitFileSchema),
});
export type GitCommitDetail = z.infer<typeof GitCommitDetailSchema>;

export const GitCommitFileDiffSchema = z.object({
  path: z.string(),
  binary: z.boolean(),
  truncated: z.boolean(),
  diff: z.string(),
});
export type GitCommitFileDiff = z.infer<typeof GitCommitFileDiffSchema>;

const CommitHashSchema = z
  .string()
  .refine(isValidCommitHash, "Invalid commit hash.");

const RefFilterSchema = z
  .string()
  .refine(isValidRefFilter, "Invalid ref filter.");

export const GitTreeOverviewInputSchema = z
  .object({
    workspaceId: z.string().min(1).optional(),
    directory: z.string().min(1).optional(),
    selectedRepoPath: z.string().optional(),
    refFilter: RefFilterSchema.optional(),
    scope: GitTreeScopeSchema.optional(),
    search: z.string().optional(),
    limit: z.number().int().min(1).max(5000).optional(),
    skip: z.number().int().min(0).max(100000).optional(),
    includeRemotes: z.boolean().optional(),
    includeStashes: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    if (
      value.scope === "ref" &&
      (value.refFilter === undefined || !isValidRefFilter(value.refFilter))
    ) {
      ctx.addIssue({
        code: "custom",
        message: "A valid refFilter is required for ref scope.",
        path: ["refFilter"],
      });
    }
  });
export type GitTreeOverviewInput = z.infer<typeof GitTreeOverviewInputSchema>;

export const GitCommitDetailInputSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  directory: z.string().min(1).optional(),
  hash: CommitHashSchema,
});
export type GitCommitDetailInput = z.infer<typeof GitCommitDetailInputSchema>;

export const GitCommitFileDiffInputSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  directory: z.string().min(1).optional(),
  hash: CommitHashSchema,
  path: z.string().min(1),
  oldPath: z.string().min(1).optional(),
});
export type GitCommitFileDiffInput = z.infer<typeof GitCommitFileDiffInputSchema>;

export const gitTreeOverviewRpc = defineRpc({
  name: "git.tree.overview",
  input: GitTreeOverviewInputSchema,
  output: GitTreeOverviewSchema,
});

export const gitTreeCommitDetailRpc = defineRpc({
  name: "git.tree.commit_detail",
  input: GitCommitDetailInputSchema,
  output: GitCommitDetailSchema,
});

export const gitTreeCommitFileDiffRpc = defineRpc({
  name: "git.tree.commit_file_diff",
  input: GitCommitFileDiffInputSchema,
  output: GitCommitFileDiffSchema,
});

export const GitTreeHasRepoResultSchema = z.object({
  hasRepo: z.boolean(),
  repoRoot: z.string().nullable(),
});
export type GitTreeHasRepoResult = z.infer<typeof GitTreeHasRepoResultSchema>;

export const gitTreeHasRepoRpc = defineRpc({
  name: "git.tree.has_repo",
  input: z.object({
    workspaceId: z.string().min(1).optional(),
    directory: z.string().min(1).optional(),
  }),
  output: GitTreeHasRepoResultSchema,
});

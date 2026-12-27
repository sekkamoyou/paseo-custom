import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  DEFAULT_GIT_TREE_SETTINGS,
  GitTreeSettingsSchema,
  gitTreeCommitDetailRpc,
  gitTreeCommitFileDiffRpc,
  gitTreeHasRepoRpc,
  gitTreeOverviewRpc,
  gitTreeSettings,
  type GitTreeSettingsValues,
} from "./shared/contracts";
import {
  checkHasGitRepo,
  getCommitDetail,
  getCommitFileDiff,
  getGitTreeOverview,
} from "./server/git-service";

export default function contribute(server: PluginServerContext) {
  const settingsHandle = server.registerSettings(gitTreeSettings);
  let disposed = false;
  let currentSettings: GitTreeSettingsValues = {
    ...DEFAULT_GIT_TREE_SETTINGS,
  };

  const applySettingsState = (
    state: Awaited<ReturnType<typeof settingsHandle.read>>,
  ) => {
    if (disposed || state.status !== "ready") return;
    const parsed = GitTreeSettingsSchema.safeParse(state.values);
    if (!parsed.success) return;
    currentSettings = parsed.data;
  };

  void settingsHandle
    .read()
    .then(applySettingsState)
    .catch(() => {});

  const unsubscribeSettings = settingsHandle.subscribe((state) => {
    applySettingsState(state);
  });

  server.handle(gitTreeOverviewRpc, (input, context) =>
    getGitTreeOverview(input, {
      paseo: context.paseo,
      settings: currentSettings,
    }),
  );

  server.handle(gitTreeCommitDetailRpc, (input, context) =>
    getCommitDetail(input, { paseo: context.paseo }),
  );

  server.handle(gitTreeCommitFileDiffRpc, (input, context) =>
    getCommitFileDiff(input, { paseo: context.paseo }),
  );

  server.handle(gitTreeHasRepoRpc, (input, context) =>
    checkHasGitRepo(input, { paseo: context.paseo }),
  );

  return async () => {
    disposed = true;
    try {
      await unsubscribeSettings();
    } catch {
      // Ignore settings unsubscribe errors during plugin teardown.
    }
  };
}

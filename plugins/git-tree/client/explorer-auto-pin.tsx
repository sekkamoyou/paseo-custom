import type { PluginComposerPillItemProps } from "@getpaseo/plugin/client";
import {
  useAgent,
  useRpc,
  useSettings,
  useWorkspace,
  useWorkspaceLayout,
} from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import {
  gitTreeExplorerDeviceSettings,
  gitTreeHasRepoRpc,
  gitTreeSettings,
} from "../shared/contracts";
import { shouldAutoPinGitTreeInExplorer } from "../shared/explorer-auto-pin";

export {
  shouldAutoPinGitTreeInExplorer,
  type ShouldAutoPinGitTreeInExplorerInput,
} from "../shared/explorer-auto-pin";

const MAX_DISMISSED_WORKSPACES = 200;
const HAS_REPO_STALE_MS = 5 * 60_000;

/**
 * Zero-UI composer pill item that adds the Git Tree tab to the background Explorer side panel
 * when the opt-in auto-pin setting is enabled on a workspace containing a Git repository.
 */
export function GitTreeExplorerAutoPin({
  workspaceId,
  agentId,
}: PluginComposerPillItemProps) {
  const settings = useSettings(gitTreeSettings);
  const agent = useAgent(agentId);
  const workspace = useWorkspace(workspaceId);

  if (!workspaceId || !agentId) return null;
  if (!agent || agent.background || agent.parentAgent != null) return null;
  if (settings.status !== "ready" || !settings.values.autoPinInExplorer) {
    return null;
  }

  return (
    <GitTreeExplorerAutoPinInner
      workspaceId={workspaceId}
      enabled={settings.values.autoPinInExplorer}
      isGitWorkspace={workspace?.projectKind === "git"}
    />
  );
}

function GitTreeExplorerAutoPinInner({
  workspaceId,
  enabled,
  isGitWorkspace,
}: {
  workspaceId: string;
  enabled: boolean;
  isGitWorkspace: boolean;
}) {
  const deviceSettings = useSettings(gitTreeExplorerDeviceSettings);
  const hasRepoRpc = useRpc(gitTreeHasRepoRpc);
  const layout = useWorkspaceLayout(workspaceId);
  const layoutState = useWorkspaceLayout(workspaceId, (state) => ({
    explorerVisible: state.explorer.visible,
    hasGitTreeTab: state.tabs.some(
      (tab) =>
        tab.panelId === "git-tree/git-tree" || tab.panelId === "git-tree",
    ),
  }));

  const previousHasTabRef = useRef(new Map<string, boolean>());
  const attemptedRef = useRef(new Set<string>());

  const deviceReady = deviceSettings.status === "ready";
  const dismissedWorkspaceIds = deviceReady
    ? deviceSettings.values.dismissedWorkspaceIds
    : [];
  const isDismissed = dismissedWorkspaceIds.includes(workspaceId);

  // Remember an explicit manual close (tab open -> closed while Explorer is visible) on this
  // device so auto-pinning never re-opens a tab the user closed.
  useEffect(() => {
    if (deviceSettings.status !== "ready") return;
    const previous = previousHasTabRef.current.get(workspaceId);
    previousHasTabRef.current.set(workspaceId, layoutState.hasGitTreeTab);
    if (
      previous !== true ||
      layoutState.hasGitTreeTab ||
      !layoutState.explorerVisible
    ) {
      return;
    }
    const current = deviceSettings.values.dismissedWorkspaceIds;
    if (current.includes(workspaceId)) return;
    const next = [...current, workspaceId].slice(-MAX_DISMISSED_WORKSPACES);
    void deviceSettings
      .save({ dismissedWorkspaceIds: next }, deviceSettings.revision)
      .then(async (saved) => {
        if (!saved) await deviceSettings.reload();
      })
      .catch(() => {});
  }, [
    workspaceId,
    layoutState.explorerVisible,
    layoutState.hasGitTreeTab,
    deviceSettings,
  ]);

  // Only probe nested repositories when everything else is eligible. Git workspaces are
  // detected immediately from the workspace snapshot without an RPC.
  const shouldCheckNestedRepo =
    deviceReady &&
    enabled &&
    !isGitWorkspace &&
    layoutState.explorerVisible &&
    !layoutState.hasGitTreeTab &&
    !isDismissed;

  const hasRepoQuery = useQuery({
    queryKey: ["git-tree", "has-repo", workspaceId],
    queryFn: () => hasRepoRpc({ workspaceId }),
    enabled: shouldCheckNestedRepo,
    staleTime: HAS_REPO_STALE_MS,
    retry: false,
  });

  const hasRepo = isGitWorkspace || hasRepoQuery.data?.hasRepo === true;
  const alreadyAttempted = attemptedRef.current.has(workspaceId);
  const shouldPin =
    deviceReady &&
    shouldAutoPinGitTreeInExplorer({
      enabled,
      explorerVisible: layoutState.explorerVisible,
      hasGitTreeTab: layoutState.hasGitTreeTab,
      hasRepo,
      workspaceId,
      dismissedWorkspaceIds,
      alreadyAttemptedInSession: alreadyAttempted,
    });

  useEffect(() => {
    if (!shouldPin) return;
    if (attemptedRef.current.has(workspaceId)) return;
    attemptedRef.current.add(workspaceId);
    try {
      layout.open(
        { panelId: "git-tree" },
        { placement: { type: "explorer" }, intent: "background" },
      );
    } catch {
      // The workspace may not be available on this client yet.
    }
  }, [shouldPin, workspaceId, layout]);

  return null;
}

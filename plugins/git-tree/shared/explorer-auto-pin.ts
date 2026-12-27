export interface ShouldAutoPinGitTreeInExplorerInput {
  enabled: boolean;
  explorerVisible: boolean;
  hasGitTreeTab: boolean;
  hasRepo: boolean;
  workspaceId: string;
  dismissedWorkspaceIds: readonly string[];
  alreadyAttemptedInSession: boolean;
}

/**
 * Decide whether the zero-UI watcher may add the Git Tree tab to the background Explorer side
 * panel. Pure and deterministic so it can be unit tested without a client runtime.
 */
export function shouldAutoPinGitTreeInExplorer(
  input: ShouldAutoPinGitTreeInExplorerInput,
): boolean {
  return (
    input.enabled &&
    input.explorerVisible &&
    !input.hasGitTreeTab &&
    input.hasRepo &&
    !input.dismissedWorkspaceIds.includes(input.workspaceId) &&
    !input.alreadyAttemptedInSession
  );
}

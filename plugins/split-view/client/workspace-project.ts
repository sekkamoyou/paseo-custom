export interface WorkspaceProjectGroupKeyInput {
  readonly project?: { readonly key?: string | null } | null;
  readonly projectId?: string | null;
  readonly hostId?: string | null;
  readonly id?: string | null;
}

export function getWorkspaceProjectGroupKey(
  workspace: WorkspaceProjectGroupKeyInput,
): string {
  return (
    workspace.project?.key ??
    workspace.projectId ??
    `__no_project__:${workspace.hostId ?? ""}`
  );
}

export interface WorkspaceProjectNameOrigin {
  readonly workspaceKey: string;
  readonly projectDisplayName: string | null;
  readonly parentWorkspaceKey: string | null;
}

export interface WorkspaceProjectDisplayNameInput {
  readonly key?: string | null;
  readonly projectDisplayName?: string | null;
  readonly parentWorkspace?: { readonly key?: string | null } | null;
}

export function resolveWorkspaceProjectDisplayName(
  workspace: WorkspaceProjectDisplayNameInput,
  originByWorkspaceKey?: ReadonlyMap<string, WorkspaceProjectNameOrigin>,
): string {
  if (workspace.projectDisplayName) {
    return workspace.projectDisplayName;
  }

  const visited = new Set<string>([workspace.key ?? ""]);
  let parentKey = workspace.parentWorkspace?.key ?? null;
  for (
    let depth = 0;
    parentKey && originByWorkspaceKey && depth < 16;
    depth += 1
  ) {
    if (visited.has(parentKey)) {
      break;
    }
    visited.add(parentKey);
    const origin = originByWorkspaceKey.get(parentKey);
    if (!origin) {
      break;
    }
    if (origin.projectDisplayName) {
      return origin.projectDisplayName;
    }
    parentKey = origin.parentWorkspaceKey;
  }

  return "";
}

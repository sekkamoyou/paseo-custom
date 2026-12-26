import type { PluginWorkspaceRowBadgeItemProps } from "@getpaseo/plugin/client";
import { useSettings, useWorkspace } from "@getpaseo/plugin/client";
import { WorkspaceRowBadge } from "@getpaseo/plugin/client/ui";
import {
  DEFAULT_CATEGORY_SETTINGS,
  categorySettings,
  getWorkspaceProjectRefKey,
  resolveProjectSection,
} from "../shared/categories";

export function WorkspaceCategoryBadge({ workspaceId }: PluginWorkspaceRowBadgeItemProps) {
  const workspace = useWorkspace(workspaceId);
  const parentWorkspace = useWorkspace(
    workspace?.parentWorkspace ?? workspaceId,
  );
  const settingsState = useSettings(categorySettings);

  const effectiveSource =
    workspace &&
    !workspace.project &&
    !workspace.projectId &&
    workspace.parentWorkspace &&
    parentWorkspace
      ? parentWorkspace
      : workspace;
  if (!effectiveSource || settingsState.status !== "ready") {
    return null;
  }

  const values = settingsState.values ?? DEFAULT_CATEGORY_SETTINGS;
  const resolved = resolveProjectSection(
    {
      refKey: getWorkspaceProjectRefKey(effectiveSource),
      id: effectiveSource.projectId ?? "",
      rootPath:
        effectiveSource.projectRootPath ?? effectiveSource.directory ?? "",
    },
    values,
  );

  if (!resolved.sectionId) {
    return null;
  }

  const section = values.sections.find((item) => item.id === resolved.sectionId);
  if (!section) {
    return null;
  }

  return <WorkspaceRowBadge icon={section.icon} label={section.name} tone="muted" />;
}

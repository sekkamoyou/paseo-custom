import type { PluginWorkspaceRowBadgeItemProps } from "@getpaseo/plugin/client";
import { useSettings, useWorkspace } from "@getpaseo/plugin/client";
import { WorkspaceRowBadge } from "@getpaseo/plugin/client/ui";
import {
  DEFAULT_CATEGORY_SETTINGS,
  categorySettings,
  resolveProjectSection,
} from "../shared/categories";

export function WorkspaceCategoryBadge({ workspaceId }: PluginWorkspaceRowBadgeItemProps) {
  const workspace = useWorkspace(workspaceId);
  const settingsState = useSettings(categorySettings);

  if (!workspace || settingsState.status !== "ready") {
    return null;
  }

  const values = settingsState.values ?? DEFAULT_CATEGORY_SETTINGS;
  const resolved = resolveProjectSection(
    {
      refKey: workspace.project.key,
      id: workspace.projectId,
      rootPath: workspace.projectRootPath,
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

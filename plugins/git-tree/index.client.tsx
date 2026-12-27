import type { PluginClientContext } from "@getpaseo/plugin/client";
import { GitTreeExplorerAutoPin } from "./client/explorer-auto-pin";
import { createGitTreePanel } from "./client/git-tree-panel";
import { messages } from "./client/i18n";
import { GitTreeSettingsScreen } from "./client/settings-screen";

const SETTINGS_SCREEN_ID = "settings";

export default function contribute(client: PluginClientContext) {
  const GitTreeWorkspacePanel = createGitTreePanel(() => {
    client.openSettings(SETTINGS_SCREEN_ID);
  });

  const cleanups = [
    client.addWorkspacePanel({
      id: "git-tree",
      title: messages.message("plugin.title"),
      icon: "GitGraph",
      locations: ["explorer", "workspace"],
      minWidth: 320,
      Component: GitTreeWorkspacePanel,
    }),
    client.addCommandCenterItem({
      id: "open-git-tree",
      title: messages.message("plugin.commandOpen"),
      icon: "GitGraph",
      context: "workspace",
      onSelect(ctx) {
        try {
          ctx.workspaceLayout.open(
            { panelId: "git-tree" },
            { placement: { type: "focused" } },
          );
        } catch {
          // The workspace may not be available on this client yet.
        }
      },
    }),
    client.addComposerPillItem({
      id: "git-tree-explorer-auto-pin",
      title: messages.message("plugin.title"),
      Component: GitTreeExplorerAutoPin,
    }),
    client.addSettingsScreen({
      id: SETTINGS_SCREEN_ID,
      title: messages.message("plugin.settingsTitle"),
      icon: "GitGraph",
      Component: GitTreeSettingsScreen,
    }),
  ];

  return () => {
    for (const cleanup of cleanups) {
      void cleanup();
    }
  };
}

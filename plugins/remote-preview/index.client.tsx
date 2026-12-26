import type { PluginClientContext } from "@getpaseo/plugin/client";
import { RemotePreviewComposerPill } from "./client/composer-pill";
import { messages } from "./client/i18n";
import { BundledHtmlFilePanel } from "./client/file-panel";
import { RemotePreviewSettingsScreen } from "./client/settings-screen";
import {
  RemotePreviewPanel,
  RemotePreviewPanelParamsSchema,
} from "./client/workspace-panel";

export { RemotePreviewPanelParamsSchema };
export type { RemotePreviewPanelParams } from "./shared/contracts";

export default function contribute(client: PluginClientContext) {
  const cleanups = [
    client.addFilePanel({
      id: "bundled-html-preview",
      title: messages.message("plugin.filePanelTitle"),
      icon: "Code",
      files: { extensions: ["html", "htm"] },
      Component: BundledHtmlFilePanel,
    }),
    client.addWorkspacePanel({
      id: "remote-preview",
      title: messages.message("plugin.title"),
      icon: "Globe",
      locations: ["workspace", "explorer"],
      params: RemotePreviewPanelParamsSchema,
      Component: RemotePreviewPanel,
    }),
    client.addComposerPillItem({
      id: "remote-preview-pill",
      title: messages.message("plugin.title"),
      Component: RemotePreviewComposerPill,
    }),
    client.addCommandCenterItem({
      id: "open-remote-preview",
      title: messages.message("plugin.commandOpen"),
      icon: "Globe",
      context: "workspace",
      onSelect(ctx) {
        try {
          ctx.workspaceLayout.open(
            { panelId: "remote-preview" },
            { placement: { type: "focused" } },
          );
        } catch {
          // The workspace may not be available on this client yet.
        }
      },
    }),
    client.addSettingsScreen({
      id: "settings",
      title: messages.message("plugin.settingsTitle"),
      icon: "Globe",
      Component: RemotePreviewSettingsScreen,
    }),
  ];

  return () => {
    for (const cleanup of cleanups) {
      void cleanup();
    }
  };
}

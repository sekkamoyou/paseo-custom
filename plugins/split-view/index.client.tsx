import type { PluginClientContext } from "@getpaseo/plugin/client";
import { messages } from "./client/i18n";
import { createSessionPicker, SESSION_PICKER_ID, SplitSidebarItem } from "./client/pickers";
import { SessionPanel, sessionParams } from "./client/session-panel";
import { createSplitViewBridge, registerSplitViewBridge } from "./client/split-bridge";

export default function contribute(client: PluginClientContext) {
  const bridge = createSplitViewBridge(client);
  const cleanups = [
    client.addWorkspacePanel({
      id: "session-chat",
      title: messages.message("name"),
      icon: "Columns2",
      locations: ["workspace"],
      params: sessionParams,
      identity: (params) => `${params.hostId ?? "local"}:${params.agentId}`,
      Component: SessionPanel,
    }),
    client.addScreen({
      id: SESSION_PICKER_ID,
      title: messages.message("chooseSession"),
      Component: createSessionPicker(bridge),
    }),
    client.addCommandCenterItem({
      id: "open-session-beside",
      title: messages.message("command"),
      icon: "Columns2",
      context: "workspace",
      onSelect(ctx) {
        ctx.openScreen({
          screenId: SESSION_PICKER_ID,
          params: { targetWorkspaceId: ctx.workspace.id, targetHostId: ctx.workspace.hostId },
        });
      },
    }),
    client.addSidebarHeaderItem({
      id: "split-view",
      title: messages.message("name"),
      Component: SplitSidebarItem,
    }),
  ];
  const unregister = registerSplitViewBridge(bridge);

  return () => {
    unregister();
    for (const cleanup of cleanups) void cleanup();
  };
}

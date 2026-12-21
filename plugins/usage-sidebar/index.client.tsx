import type { PluginClientContext } from "@getpaseo/plugin/client";
import { createUsageDashboardScreen } from "./client/dashboard-screen";
import { messages } from "./client/i18n";
import { UsageSettingsScreen } from "./client/settings-screen";
import { createUsageSidebarFooterItem } from "./client/sidebar-widget";

const DASHBOARD_SCREEN_ID = "usage-dashboard";
const SETTINGS_SCREEN_ID = "usage-settings";

export default function contribute(client: PluginClientContext) {
  const UsageSidebarFooterItem = createUsageSidebarFooterItem(() => {
    client.openSettings(SETTINGS_SCREEN_ID);
  });
  const UsageDashboardScreen = createUsageDashboardScreen(() => {
    client.openSettings(SETTINGS_SCREEN_ID);
  });

  const cleanups = [
    client.addSidebarFooterItem({
      id: "usage-sidebar",
      title: messages.message("plugin.title"),
      Component: UsageSidebarFooterItem,
    }),
    client.addScreen({
      id: DASHBOARD_SCREEN_ID,
      title: messages.message("plugin.title"),
      Component: UsageDashboardScreen,
    }),
    client.addSettingsScreen({
      id: SETTINGS_SCREEN_ID,
      title: messages.message("plugin.title"),
      icon: "Gauge",
      Component: UsageSettingsScreen,
    }),
    client.addCommandCenterItem({
      id: "open-usage-dashboard",
      title: messages.message("plugin.openCommand"),
      icon: "Gauge",
      context: "global",
      onSelect(ctx) {
        ctx.openScreen({ screenId: DASHBOARD_SCREEN_ID });
      },
    }),
  ];

  return () => {
    for (const cleanup of cleanups) {
      void cleanup();
    }
  };
}

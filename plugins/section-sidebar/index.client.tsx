import type { PluginClientContext } from "@getpaseo/plugin/client";
import { messages } from "./client/i18n";
import { CategoriesSettingsScreen } from "./client/settings-screen";
import { createSectionedSidebarView } from "./client/sidebar-view";
import { WorkspaceCategoryBadge } from "./client/workspace-badge";

const SETTINGS_SCREEN_ID = "categories";

export default function contribute(client: PluginClientContext) {
  const SectionedSidebarView = createSectionedSidebarView(() => {
    client.openSettings(SETTINGS_SCREEN_ID);
  });

  const cleanups = [
    client.addSidebarView({
      id: "sectioned-sidebar",
      title: messages.message("plugin.sidebarTitle"),
      description: messages.message("plugin.sidebarDescription"),
      Component: SectionedSidebarView,
    }),
    client.addSettingsScreen({
      id: SETTINGS_SCREEN_ID,
      title: messages.message("plugin.settingsTitle"),
      icon: "Layers",
      Component: CategoriesSettingsScreen,
    }),
    client.addWorkspaceRowBadgeItem({
      id: "category-badge",
      title: messages.message("plugin.badgeTitle"),
      icon: "Layers",
      Component: WorkspaceCategoryBadge,
    }),
    client.addCommandCenterItem({
      id: "open-category-settings",
      title: messages.message("plugin.openSettingsCommand"),
      icon: "Layers",
      keywords: [
        "section",
        "category",
        "sidebar",
        "workspace",
        "work",
        "personal",
        "카테고리",
        "섹션",
        "회사",
        "개인",
        "セクション",
        "サイドバー",
        "仕事",
        "個人",
      ],
      context: "global",
      onSelect(ctx) {
        ctx.openSettings(SETTINGS_SCREEN_ID);
      },
    }),
  ];

  return () => {
    for (const cleanup of cleanups) {
      void cleanup();
    }
  };
}

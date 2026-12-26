import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Linking } from "react-native";

export function openUrlExternally(
  url: string,
  navigation: PluginSurfaceProps["navigation"] | undefined,
  workspaceId: string,
  hostId: string,
): void {
  if (!url) return;
  if (navigation?.openBrowser) {
    navigation.openBrowser({ url, workspaceId, serverId: hostId });
    return;
  }
  void Linking.openURL(url).catch(() => {});
}

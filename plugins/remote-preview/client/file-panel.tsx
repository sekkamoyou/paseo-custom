import type { PluginFilePanelProps } from "@getpaseo/plugin/client";
import { useWorkspace } from "@getpaseo/plugin/client";
import { StyleSheet, View } from "react-native";
import { BundledHtmlPreview } from "./html-preview";

export function BundledHtmlFilePanel({
  file,
  theme,
  layout,
  workspaceId,
  host,
  navigation,
}: PluginFilePanelProps) {
  const workspace = useWorkspace(workspaceId);
  const workspacePath =
    workspace?.directory || workspace?.projectRootPath || null;
  return (
    <View style={[styles.root, { backgroundColor: theme.colors.surface0 }]}>
      <BundledHtmlPreview
        initialPath={file.path}
        workspacePath={workspacePath}
        workspaceId={workspaceId}
        hostId={host.id}
        navigation={navigation}
        theme={theme}
        compact={layout.compact}
        watchFile={file}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    minHeight: 0,
  },
});

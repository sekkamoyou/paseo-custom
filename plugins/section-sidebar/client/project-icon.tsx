import type { PluginProjectSnapshot } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Image, Platform, StyleSheet, Text, View } from "react-native";
import { projectIconRpc } from "../shared/rpc";

const AVATAR_PALETTE = [
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#06b6d4",
  "#f97316",
  "#6366f1",
] as const;

function hashString(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

function getInitial(displayName: string): string {
  const trimmed = displayName.trim();
  if (!trimmed) {
    return "?";
  }
  const first = Array.from(trimmed)[0];
  return first ? first.toUpperCase() : "?";
}

export interface ProjectIconProps {
  project: PluginProjectSnapshot;
  size?: number;
}

export function ProjectIcon({ project, size = 18 }: ProjectIconProps) {
  const fetchProjectIcon = useRpc(projectIconRpc);
  const [imageError, setImageError] = useState(false);

  const { data } = useQuery({
    queryKey: [
      "section-sidebar",
      "project-icon",
      project.hostId,
      project.ref.id,
      project.rootPath,
      project.iconRevision ?? "",
    ],
    queryFn: () =>
      fetchProjectIcon({
        projectId: project.ref.id,
        rootPath: project.rootPath,
        hostId: project.hostId,
      }),
    staleTime: 5 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
    retry: 2,
    retryDelay: (attempt) => Math.min(1000 * (attempt + 1), 3000),
  });

  const svg = data?.svg ?? null;
  const dataUri = data?.dataUri ?? null;
  const canRenderDataUri =
    Boolean(dataUri) &&
    (Platform.OS === "web" || !dataUri!.startsWith("data:image/svg+xml"));

  useEffect(() => {
    setImageError(false);
  }, [dataUri, svg]);

  if (svg) {
    return (
      <View
        style={[
          styles.imageWrap,
          { width: size, height: size, borderRadius: Math.max(4, Math.round(size * 0.24)) },
        ]}
      >
        <Icon icon={{ svg }} size={size} />
      </View>
    );
  }

  if (canRenderDataUri && dataUri && !imageError) {
    return (
      <View
        style={[
          styles.imageWrap,
          { width: size, height: size, borderRadius: Math.max(4, Math.round(size * 0.24)) },
        ]}
      >
        <Image
          source={{ uri: dataUri }}
          style={{ width: size, height: size }}
          resizeMode="contain"
          onError={() => setImageError(true)}
        />
      </View>
    );
  }

  const color =
    AVATAR_PALETTE[hashString(project.displayName || project.ref.id) % AVATAR_PALETTE.length];
  const initial = getInitial(project.displayName);

  return (
    <View
      style={[
        styles.avatar,
        {
          width: size,
          height: size,
          borderRadius: Math.max(4, Math.round(size * 0.24)),
          backgroundColor: `${color}28`,
          borderColor: `${color}55`,
        },
      ]}
    >
      <Text
        selectable={false}
        style={[
          styles.avatarText,
          {
            color,
            fontSize: Math.max(10, Math.round(size * 0.58)),
          },
        ]}
      >
        {initial}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  imageWrap: {
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  avatar: {
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    fontWeight: "700",
    lineHeight: 14,
  },
});

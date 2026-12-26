import type { PluginProjectSnapshot } from "@getpaseo/plugin";
import { useHosts, useRpc } from "@getpaseo/plugin/client";
import {
  Icon,
  ProjectIcon as PaseoProjectIcon,
} from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Image, Platform, StyleSheet, Text, View } from "react-native";
import { getOnlineHostIdSet, isHostOnline } from "../shared/active-sessions";
import {
  type ProjectCustomIcon,
  getSectionColorHex,
  isNoProjectRefKey,
} from "../shared/categories";
import { projectIconRpc, projectIconsBatchRpc } from "../shared/rpc";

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

export interface ProjectIconDescriptor {
  projectId: string;
  rootPath: string;
  hostId: string;
  iconRevision?: string | null;
  customIconRevision?: string | null;
}

export interface ProjectIconsProviderProps {
  projects: readonly ProjectIconDescriptor[];
  children: ReactNode;
}

interface ProjectIconEntry {
  dataUri: string | null;
  svg: string | null;
}

interface ProjectIconsContextValue {
  icons: Readonly<Record<string, ProjectIconEntry>>;
  projectIds: ReadonlySet<string>;
  settled: boolean;
}

const EMPTY_PROJECT_ICONS: Record<string, ProjectIconEntry> = {};
const ProjectIconsContext = createContext<ProjectIconsContextValue | null>(null);

export const HAS_NATIVE_PROJECT_ICON = typeof PaseoProjectIcon === "function";

export function ProjectIconsProvider({
  projects,
  children,
}: ProjectIconsProviderProps) {
  const fetchProjectIconsBatch = useRpc(projectIconsBatchRpc);
  const hosts = useHosts();
  const onlineHostIds = useMemo(() => getOnlineHostIdSet(hosts), [hosts]);
  const onlineKey = useMemo(
    () =>
      hosts
        .filter((host) => host.status === "online")
        .map((host) => host.serverId)
        .sort()
        .join("\u0000"),
    [hosts],
  );
  const hasOnlineHost =
    hosts.length === 0 ||
    hosts.some((host) =>
      isHostOnline(host.serverId, onlineHostIds, hosts.length),
    );

  const sortedProjects = useMemo(
    () =>
      [...projects].sort(
        (a, b) =>
          a.projectId.localeCompare(b.projectId) ||
          a.hostId.localeCompare(b.hostId) ||
          a.rootPath.localeCompare(b.rootPath),
      ),
    [projects],
  );
  const batchProjects = useMemo(
    () => sortedProjects.slice(0, 100),
    [sortedProjects],
  );
  const batchQueryKey = useMemo(
    () =>
      batchProjects.map((project) => [
        project.hostId,
        project.projectId,
        project.rootPath,
        project.iconRevision ?? "",
        project.customIconRevision ?? "",
      ]),
    [batchProjects],
  );
  const batchEnabled = hasOnlineHost && batchProjects.length > 0;

  const {
    data,
    isError,
    isPending,
    refetch,
  } = useQuery({
    queryKey: ["section-sidebar", "project-icons-batch", batchQueryKey],
    queryFn: () =>
      fetchProjectIconsBatch({
        projects: batchProjects.map((project) => ({
          projectId: project.projectId,
          rootPath: project.rootPath,
          hostId: project.hostId,
        })),
      }),
    enabled: batchEnabled,
    staleTime: 5 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
    retry: 4,
    retryDelay: (attempt) => Math.min(1000 * (attempt + 1), 5000),
    refetchOnReconnect: true,
  });

  const previousOnlineKeyRef = useRef(onlineKey);
  useEffect(() => {
    const previous = previousOnlineKeyRef.current;
    previousOnlineKeyRef.current = onlineKey;
    if (previous === onlineKey || !batchEnabled) {
      return;
    }
    const previousIds = new Set(
      previous ? previous.split("\u0000") : [],
    );
    const currentIds = onlineKey ? onlineKey.split("\u0000") : [];
    const hasNewlyOnlineHost = currentIds.some((id) => !previousIds.has(id));
    if (!hasNewlyOnlineHost) {
      return;
    }
    const batchIcons = data?.icons;
    const hasMissingIcons = batchProjects.some(
      (project) => !batchIcons?.[project.projectId],
    );
    if (isError || hasMissingIcons) {
      void refetch();
    }
  }, [
    onlineKey,
    batchEnabled,
    batchProjects,
    data?.icons,
    isError,
    refetch,
  ]);

  const projectIds = useMemo(
    () => new Set(batchProjects.map((project) => project.projectId)),
    [batchProjects],
  );
  const icons = data?.icons ?? EMPTY_PROJECT_ICONS;
  const contextValue = useMemo<ProjectIconsContextValue>(
    () => ({
      icons,
      projectIds,
      settled: !isPending,
    }),
    [icons, projectIds, isPending],
  );

  return (
    <ProjectIconsContext.Provider value={contextValue}>
      {children}
    </ProjectIconsContext.Provider>
  );
}

export interface ProjectIconProps {
  project: PluginProjectSnapshot;
  size?: number;
  customIcon?: ProjectCustomIcon | null;
}

export function ProjectIcon({
  project,
  size = 18,
  customIcon = null,
}: ProjectIconProps) {
  const fetchProjectIcon = useRpc(projectIconRpc);
  const hosts = useHosts();
  const context = useContext(ProjectIconsContext);
  const [imageError, setImageError] = useState(false);
  const onlineHostIds = useMemo(() => getOnlineHostIdSet(hosts), [hosts]);
  const hostOnline = isHostOnline(
    project.hostId,
    onlineHostIds,
    hosts.length,
  );
  const displayName = project.displayName ?? "";
  const rootPath = project.rootPath ?? "";
  const projectId = project.ref.id ?? "";
  const isNoProject = isNoProjectRefKey(projectId);
  const isStandaloneProject = !rootPath || isNoProject;
  const usesCustomGraphic =
    customIcon?.kind === "preset" || customIcon?.kind === "emoji";

  const providerEntry = context?.icons[projectId];
  const trackedByProvider = context?.projectIds.has(projectId) ?? false;
  const shouldFallbackToIndividual =
    isStandaloneProject || usesCustomGraphic
      ? false
      : context === null
        ? true
        : providerEntry === undefined &&
          (!trackedByProvider || context.settled);

  const customImageRevision =
    customIcon?.kind === "image" ? customIcon.revision : "";

  const { data, isError, refetch } = useQuery({
    queryKey: [
      "section-sidebar",
      "project-icon",
      project.hostId,
      projectId,
      rootPath,
      project.iconRevision ?? "",
      customImageRevision,
    ],
    queryFn: () =>
      fetchProjectIcon({
        projectId,
        rootPath,
        hostId: project.hostId,
      }),
    enabled: shouldFallbackToIndividual && hostOnline,
    staleTime: 5 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
    retry: 4,
    retryDelay: (attempt) => Math.min(1000 * (attempt + 1), 5000),
    refetchOnReconnect: true,
  });

  const previousHostOnlineRef = useRef(hostOnline);
  useEffect(() => {
    const wasHostOnline = previousHostOnlineRef.current;
    previousHostOnlineRef.current = hostOnline;
    if (
      hostOnline &&
      !wasHostOnline &&
      shouldFallbackToIndividual &&
      isError
    ) {
      void refetch();
    }
  }, [hostOnline, shouldFallbackToIndividual, isError, refetch]);

  const iconEntry =
    providerEntry ??
    (shouldFallbackToIndividual ? data : undefined);
  const svg = iconEntry?.svg ?? null;
  const dataUri = iconEntry?.dataUri ?? null;
  const imageSource = useMemo(
    () => (dataUri ? { uri: dataUri } : null),
    [dataUri],
  );
  const canRenderDataUri =
    Boolean(dataUri) &&
    (Platform.OS === "web" || !dataUri!.startsWith("data:image/svg+xml"));

  useEffect(() => {
    setImageError(false);
  }, [dataUri, svg]);

  const borderRadius = Math.max(4, Math.round(size * 0.24));
  const imageStyle = useMemo(
    () => ({ width: size, height: size, borderRadius, flexShrink: 0 }),
    [size, borderRadius],
  );

  if (customIcon?.kind === "preset") {
    const colorHex = getSectionColorHex(customIcon.color);
    return (
      <View
        style={[
          styles.imageWrap,
          {
            width: size,
            height: size,
            borderRadius,
            backgroundColor: `${colorHex}24`,
            borderWidth: 1,
            borderColor: `${colorHex}55`,
          },
        ]}
      >
        <Icon
          name={customIcon.icon}
          size={Math.max(11, Math.round(size * 0.64))}
          color={colorHex}
        />
      </View>
    );
  }

  if (customIcon?.kind === "emoji") {
    return (
      <View
        style={[
          styles.imageWrap,
          {
            width: size,
            height: size,
            borderRadius,
            backgroundColor: "rgba(148, 163, 184, 0.16)",
          },
        ]}
      >
        <Text
          selectable={false}
          style={{
            fontSize: Math.max(12, Math.round(size * 0.78)),
            lineHeight: size,
          }}
        >
          {customIcon.emoji}
        </Text>
      </View>
    );
  }

  if (isNoProject && !customIcon) {
    return (
      <View
        style={[
          styles.noProjectWrap,
          { width: size, height: size, borderRadius },
        ]}
      >
        <Icon
          name="Folder"
          size={Math.max(11, Math.round(size * 0.64))}
          color="#94a3b8"
        />
      </View>
    );
  }

  if (svg) {
    return (
      <View style={[styles.iconWrap, { width: size, height: size }]}>
        <Icon icon={{ svg }} size={size} />
      </View>
    );
  }

  if (canRenderDataUri && imageSource && !imageError) {
    return (
      <Image
        source={imageSource}
        style={imageStyle}
        onError={() => setImageError(true)}
      />
    );
  }

  if (HAS_NATIVE_PROJECT_ICON && !isStandaloneProject) {
    return (
      <View style={[styles.iconWrap, { width: size, height: size }]}>
        <PaseoProjectIcon
          project={project.ref}
          size={size}
          displayName={displayName}
        />
      </View>
    );
  }

  const color =
    AVATAR_PALETTE[hashString(displayName || projectId) % AVATAR_PALETTE.length];
  const initial = getInitial(displayName);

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
    flexShrink: 0,
  },
  iconWrap: {
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  noProjectWrap: {
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    backgroundColor: "rgba(148, 163, 184, 0.16)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(148, 163, 184, 0.35)",
  },
  avatar: {
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  avatarText: {
    fontWeight: "700",
    lineHeight: 14,
  },
});

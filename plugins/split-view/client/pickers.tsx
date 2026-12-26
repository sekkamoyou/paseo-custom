import type { PluginTheme } from "@getpaseo/plugin";
import {
  useAgent,
  useAgents,
  useHosts,
  useTranslation,
  useWorkspace,
  useWorkspaces,
  type AgentRef,
  type PluginPopoverProps,
  type PluginScreenProps,
  type PluginSidebarItemProps,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { FlatList, Icon, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { messages } from "./i18n";
import { useIsCustomSidebarActive, type SplitViewBridgeApi } from "./split-bridge";
import {
  getWorkspaceProjectGroupKey,
  resolveWorkspaceProjectDisplayName,
  type WorkspaceProjectNameOrigin,
} from "./workspace-project";

export const SESSION_PICKER_ID = "pick-session";

function PickerRow({ theme, title, detail, onPress }: {
  theme: PluginTheme;
  title: string;
  detail?: string;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? theme.colors.surface2 : theme.colors.surface1 },
      ]}
    >
      <Text selectable={false} numberOfLines={1} style={{ color: theme.colors.foreground }}>{title}</Text>
      {detail ? (
        <Text selectable={false} numberOfLines={1} style={{ color: theme.colors.foregroundMuted }}>
          {detail}
        </Text>
      ) : null}
    </Pressable>
  );
}

function TargetRow({ workspaceRef, theme, onSelect }: {
  workspaceRef: WorkspaceRef;
  theme: PluginTheme;
  onSelect(ref: WorkspaceRef): void;
}) {
  const workspace = useWorkspace(workspaceRef);
  if (!workspace) return null;

  return (
    <PickerRow
      theme={theme}
      title={workspace.title?.trim() || workspace.name}
      detail={workspace.projectDisplayName ?? ""}
      onPress={() => onSelect(workspaceRef)}
    />
  );
}

function TargetPicker({ close, host, openScreen, theme }: PluginPopoverProps) {
  const { t } = useTranslation(messages);
  const workspaceRefs = useWorkspaces({
    hosts: [host.id],
    where: (workspace) => !workspace.background && !workspace.archivingAt,
    orderBy: (a, b) => (b.lastPromptAt ?? b.createdAt ?? "").localeCompare(a.lastPromptAt ?? a.createdAt ?? ""),
  });

  return (
    <View style={styles.popover}>
      <Text selectable={false} accessibilityRole="header" style={{ color: theme.colors.foreground }}>
        {t("chooseWorkspace")}
      </Text>
      <FlatList
        data={workspaceRefs}
        keyExtractor={(ref) => ref.key}
        ListEmptyComponent={<Text selectable={false} style={{ color: theme.colors.foregroundMuted }}>{t("noWorkspaces")}</Text>}
        renderItem={({ item }) => (
          <TargetRow
            workspaceRef={item}
            theme={theme}
            onSelect={(ref) => {
              close();
              openScreen({ screenId: SESSION_PICKER_ID, params: { targetWorkspaceId: ref.id } });
            }}
          />
        )}
      />
    </View>
  );
}

export function SplitSidebarItem({
  currentScreen,
  openPopover,
  theme,
}: PluginSidebarItemProps) {
  const { t } = useTranslation(messages);
  const [hovered, setHovered] = useState(false);
  const customSidebarActive = useIsCustomSidebarActive();
  const active = currentScreen?.screenId === SESSION_PICKER_ID;

  if (customSidebarActive) {
    return null;
  }

  return (
    <View style={styles.sidebarItemWrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("name")}
        onPress={() => openPopover(TargetPicker)}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        style={({ pressed }) => [
          styles.sidebarItem,
          {
            backgroundColor: active
              ? theme.colors.surface2
              : hovered || pressed
                ? theme.colors.surface1
                : "transparent",
          },
        ]}
      >
        <Icon
          name="Columns2"
          size={14}
          color={active ? theme.colors.foreground : theme.colors.foregroundMuted}
        />
        <Text
          selectable={false}
          numberOfLines={1}
          style={[
            styles.sidebarItemText,
            {
              color: active ? theme.colors.foreground : theme.colors.foregroundMuted,
            },
          ]}
        >
          {t("name")}
        </Text>
      </Pressable>
    </View>
  );
}

function SessionRow({ agentRef, hostLabel, projectNames, theme, onSelect }: {
  agentRef: AgentRef;
  hostLabel: string;
  projectNames: ReadonlyMap<string, string>;
  theme: PluginTheme;
  onSelect(params: Omit<Parameters<SplitViewBridgeApi["openAgentBeside"]>[0], "targetWorkspaceId">): void;
}) {
  const { t } = useTranslation(messages);
  const agent = useAgent(agentRef);
  if (!agent) return null;

  const title = agent.title?.trim() || undefined;
  const projectName = agent.workspace?.key
    ? projectNames.get(agent.workspace.key)
    : undefined;
  return (
    <PickerRow
      theme={theme}
      title={title ?? t("untitledSession")}
      detail={projectName ? [projectName, hostLabel].join(" · ") : hostLabel}
      onPress={() => onSelect({ agentId: agent.id, hostId: agent.hostId, title, projectName })}
    />
  );
}

export function createSessionPicker(bridge: SplitViewBridgeApi) {
  return function SessionPicker({ host, navigation, params, theme }: PluginScreenProps) {
    const { t } = useTranslation(messages);
    const toast = useToast();
    const [search, setSearch] = useState("");
    const query = search.trim().toLowerCase();
    const hosts = useHosts();
    const hostLabels = useMemo(() => new Map(hosts.map((entry) => [entry.serverId, entry.label])), [hosts]);
    const projectGroups = useWorkspaces({
      groupBy: (workspace) => ({
        key: getWorkspaceProjectGroupKey(workspace),
        title: workspace.projectDisplayName ?? "",
      }),
    });
    const workspaceOriginGroups = useWorkspaces({
      groupBy: (workspace) =>
        JSON.stringify([
          workspace.ref.key,
          workspace.projectDisplayName ?? null,
          workspace.parentWorkspace?.key ?? null,
        ]),
    });
    const workspaceOriginByKey = useMemo(() => {
      const origins = new Map<string, WorkspaceProjectNameOrigin>();
      for (const group of workspaceOriginGroups) {
        try {
          const parsed: unknown = JSON.parse(group.key);
          if (!Array.isArray(parsed) || parsed.length < 3) continue;
          const [workspaceKey, projectDisplayName, parentWorkspaceKey] = parsed;
          if (typeof workspaceKey !== "string" || workspaceKey.length === 0) {
            continue;
          }
          origins.set(workspaceKey, {
            workspaceKey,
            projectDisplayName:
              typeof projectDisplayName === "string"
                ? projectDisplayName
                : null,
            parentWorkspaceKey:
              typeof parentWorkspaceKey === "string"
                ? parentWorkspaceKey
                : null,
          });
        } catch {
          // Ignore malformed group keys.
        }
      }
      return origins;
    }, [workspaceOriginGroups]);
    const projectNames = useMemo(() => {
      const names = new Map<string, string>();
      for (const { title, items } of projectGroups) {
        if (!title) continue;
        for (const workspace of items) names.set(workspace.key, title);
      }
      for (const [workspaceKey, origin] of workspaceOriginByKey) {
        if (names.has(workspaceKey)) continue;
        const resolved = resolveWorkspaceProjectDisplayName(
          {
            key: workspaceKey,
            projectDisplayName: origin.projectDisplayName,
            parentWorkspace: origin.parentWorkspaceKey
              ? { key: origin.parentWorkspaceKey }
              : null,
          },
          workspaceOriginByKey,
        );
        if (resolved) names.set(workspaceKey, resolved);
      }
      return names;
    }, [projectGroups, workspaceOriginByKey]);
    const sessionRefs = useAgents({
      where: (agent) => !agent.background && [
        agent.title || t("untitledSession"),
        agent.cwd,
        agent.workspace?.key
          ? projectNames.get(agent.workspace.key)
          : undefined,
        hostLabels.get(agent.hostId) ?? agent.hostId,
      ].some((value) => value?.toLowerCase().includes(query)),
      orderBy: ["lastActivityAt", "desc"],
    });

    return (
      <View style={styles.screen}>
        <TextInput
          accessibilityLabel={t("search")}
          placeholder={t("search")}
          placeholderTextColor={theme.colors.foregroundMuted}
          value={search}
          onChangeText={setSearch}
          style={[styles.search, { color: theme.colors.foreground, borderColor: theme.colors.border }]}
        />
        <FlatList
          data={sessionRefs}
          keyExtractor={(ref) => ref.key}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<Text selectable={false} style={{ color: theme.colors.foregroundMuted }}>{t("noSessions")}</Text>}
          renderItem={({ item }) => (
            <SessionRow
              agentRef={item}
              hostLabel={hostLabels.get(item.hostId) ?? item.hostId}
              projectNames={projectNames}
              theme={theme}
              onSelect={(session) => {
                const { targetWorkspaceId, targetHostId } = params;
                if (!targetWorkspaceId || !navigation || (targetHostId && targetHostId !== host.id)) {
                  toast.error(t("workspaceUnavailable"));
                  return;
                }
                const result = bridge.openAgentBeside({ targetWorkspaceId, ...session });
                if (result.ok) {
                  navigation.openWorkspace({ workspaceId: targetWorkspaceId, serverId: host.id });
                } else {
                  toast.error(t(result.errorCode === "WORKSPACE_UNAVAILABLE" ? "workspaceUnavailable" : "openFailed"));
                }
              }}
            />
          )}
        />
      </View>
    );
  };
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: 16, gap: 12 },
  popover: { maxHeight: 360, minWidth: 220, padding: 12, gap: 8 },
  search: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, padding: 10 },
  row: { padding: 10, gap: 3, borderRadius: 8, marginBottom: 4 },
  sidebarItemWrap: {
    paddingHorizontal: 8,
    paddingTop: 6,
  },
  sidebarItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
    width: "100%",
  },
  sidebarItemText: {
    fontSize: 12,
    fontWeight: "500",
    flexShrink: 1,
  },
});

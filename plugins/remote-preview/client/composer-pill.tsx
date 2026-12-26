import type { PluginComposerPillItemProps } from "@getpaseo/plugin/client";
import {
  useRpc,
  useTranslation,
  useWorkspaceLayout,
} from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { detectAgentLinksRpc } from "../shared/contracts";
import { shouldShowComposerPillOnDevice } from "../shared/preview-logic";
import {
  setHostMarkedLocal,
  useLocalHostIds,
} from "./device-local-hosts";
import { messages } from "./i18n";

const dismissedTargets = new Set<string>();

type PillTarget =
  | { kind: "html"; key: string; label: string; path: string }
  | { kind: "tunnels"; key: string; label: string };

type HoveredAction = "hideLocal" | "dismiss" | null;

function baseName(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

export function RemotePreviewComposerPill({
  agentId,
  workspaceId,
  theme,
  host,
  layout,
}: PluginComposerPillItemProps) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const detectAgentLinks = useRpc(detectAgentLinksRpc);
  const workspaceLayout = useWorkspaceLayout(workspaceId);
  const [, setDismissTick] = useState(0);
  const [mainHovered, setMainHovered] = useState(false);
  const [hoveredAction, setHoveredAction] = useState<HoveredAction>(null);
  const localHostIds = useLocalHostIds();
  const allowOnDevice = shouldShowComposerPillOnDevice({
    platform: layout.platform,
    hostId: host.id,
    localHostIds,
  });

  const query = useQuery({
    queryKey: ["remote-preview", "agent-links", workspaceId, agentId],
    queryFn: () => detectAgentLinks({ agentId, workspaceId }),
    staleTime: 15_000,
    refetchOnMount: "always",
    enabled: allowOnDevice && Boolean(agentId && workspaceId),
  });

  if (!allowOnDevice) return null;

  const htmlTarget = query.data?.htmlFiles[0];
  const localhostTarget = query.data?.localhostLinks[0];
  const target: PillTarget | null = htmlTarget
    ? {
        kind: "html",
        key: `html:${htmlTarget.path}`,
        label: baseName(htmlTarget.path) || htmlTarget.name,
        path: htmlTarget.path,
      }
    : localhostTarget
      ? {
          kind: "tunnels",
          key: `tunnels:${localhostTarget.host}:${localhostTarget.port}`,
          label: `${localhostTarget.host}:${localhostTarget.port}`,
        }
      : null;

  if (!target) return null;
  const activeTarget = target;
  const dismissKey = `${workspaceId}:${agentId}:${activeTarget.key}`;
  if (dismissedTargets.has(dismissKey)) return null;

  const title =
    activeTarget.kind === "html"
      ? t("pill.previewHtml", { name: activeTarget.label })
      : t("pill.previewTunnels", { name: activeTarget.label });

  function handleOpen() {
    try {
      workspaceLayout.open(
        {
          panelId: "remote-preview",
          params:
            activeTarget.kind === "html"
              ? { path: activeTarget.path, tab: "html" as const }
              : { tab: "tunnels" as const },
        },
        { placement: { type: "focused" } },
      );
    } catch {
      // The workspace may not be available on this client yet.
    }
  }

  const actionHoverBackground = mainHovered
    ? theme.colors.surface0
    : theme.colors.surface2;

  return (
    <View
      style={[
        styles.pill,
        {
          backgroundColor: mainHovered
            ? theme.colors.surface2
            : theme.colors.surface1,
          borderColor: mainHovered
            ? theme.colors.accent
            : theme.colors.border,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        onPress={handleOpen}
        onHoverIn={() => setMainHovered(true)}
        onHoverOut={() => setMainHovered(false)}
        style={styles.main}
      >
        <View style={styles.mainIcon}>
          <Icon
            name="Globe"
            size={12}
            color={
              mainHovered
                ? theme.colors.accent
                : theme.colors.foregroundMuted
            }
          />
        </View>
        <Text
          selectable={false}
          numberOfLines={1}
          style={[
            styles.label,
            {
              maxWidth: layout.compact ? 140 : 180,
              color: mainHovered
                ? theme.colors.foreground
                : theme.colors.foregroundMuted,
            },
          ]}
        >
          {activeTarget.label}
        </Text>
      </Pressable>

      <View
        style={[styles.divider, { backgroundColor: theme.colors.border }]}
      />

      <View style={styles.actions}>
        {layout.platform === "web" ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("pill.hideOnDeviceLabel", {
              host: host.label,
            })}
            hitSlop={4}
            onHoverIn={() => setHoveredAction("hideLocal")}
            onHoverOut={() =>
              setHoveredAction((current) =>
                current === "hideLocal" ? null : current,
              )
            }
            onPress={() => {
              setHostMarkedLocal(host.id, true);
              toast.show(
                t("pill.hiddenOnDeviceToast", { host: host.label }),
                {
                  variant: "success",
                  durationMs: 2400,
                },
              );
            }}
            style={[
              styles.actionButton,
              {
                backgroundColor:
                  hoveredAction === "hideLocal"
                    ? actionHoverBackground
                    : "transparent",
              },
            ]}
          >
            <Icon
              name="MonitorOff"
              size={12}
              color={
                hoveredAction === "hideLocal"
                  ? theme.colors.foreground
                  : theme.colors.foregroundMuted
              }
            />
            {hoveredAction === "hideLocal" ? (
              <Text
                selectable={false}
                numberOfLines={1}
                style={[
                  styles.actionHoverLabel,
                  { color: theme.colors.foreground },
                ]}
              >
                {t("pill.hideLocalShort")}
              </Text>
            ) : null}
          </Pressable>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("pill.dismissLabel")}
          hitSlop={4}
          onHoverIn={() => setHoveredAction("dismiss")}
          onHoverOut={() =>
            setHoveredAction((current) =>
              current === "dismiss" ? null : current,
            )
          }
          onPress={() => {
            dismissedTargets.add(dismissKey);
            setDismissTick((value) => value + 1);
          }}
          style={[
            styles.actionButton,
            {
              backgroundColor:
                hoveredAction === "dismiss"
                  ? actionHoverBackground
                  : "transparent",
            },
          ]}
        >
          <Icon
            name="X"
            size={11}
            color={
              hoveredAction === "dismiss"
                ? theme.colors.foreground
                : theme.colors.foregroundMuted
            }
          />
          {hoveredAction === "dismiss" ? (
            <Text
              selectable={false}
              numberOfLines={1}
              style={[
                styles.actionHoverLabel,
                { color: theme.colors.foreground },
              ]}
            >
              {t("pill.dismissShort")}
            </Text>
          ) : null}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    height: 28,
    paddingLeft: 10,
    paddingRight: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  main: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  mainIcon: {
    flexShrink: 0,
  },
  label: {
    fontSize: 12,
    flexShrink: 1,
    minWidth: 0,
  },
  divider: {
    width: StyleSheet.hairlineWidth,
    height: 12,
    flexShrink: 0,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    flexShrink: 0,
  },
  actionButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    height: 22,
    borderRadius: 999,
    paddingHorizontal: 5,
  },
  actionHoverLabel: {
    fontSize: 10.5,
    fontWeight: "500",
    paddingRight: 2,
  },
});

import type { PluginComposerPillItemProps } from "@getpaseo/plugin/client";
import {
  useRpc,
  useTranslation,
  useWorkspaceLayout,
} from "@getpaseo/plugin/client";
import { ComposerPill, Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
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

  return (
    <View style={styles.row}>
      <ComposerPill
        icon="Globe"
        label={activeTarget.label}
        title={title}
        onPress={handleOpen}
      />
      {layout.platform === "web" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("pill.hideOnDeviceLabel", {
            host: host.label,
          })}
          hitSlop={6}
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
            styles.dismiss,
            {
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.border,
            },
          ]}
        >
          <Icon name="EyeOff" size={11} color={theme.colors.foregroundMuted} />
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("pill.dismissLabel")}
        hitSlop={6}
        onPress={() => {
          dismissedTargets.add(dismissKey);
          setDismissTick((value) => value + 1);
        }}
        style={[
          styles.dismiss,
          {
            backgroundColor: theme.colors.surface1,
            borderColor: theme.colors.border,
          },
        ]}
      >
        <Icon name="X" size={11} color={theme.colors.foregroundMuted} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  dismiss: {
    alignItems: "center",
    justifyContent: "center",
    width: 18,
    height: 18,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
});

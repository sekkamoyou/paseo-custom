import type { PluginTheme } from "@getpaseo/plugin";
import type {
  PluginSurfaceProps,
  PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import {
  useRpc,
  useTranslation,
  useWorkspace,
} from "@getpaseo/plugin/client";
import {
  Icon,
  ScrollView,
  TextInput,
  copyText,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { TextInput as NativeTextInput } from "react-native";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  detectWorkspaceLinksRpc,
  tunnelStartRpc,
  tunnelStatusRpc,
  tunnelStopRpc,
  type DetectedHtmlFile,
  type DetectedLocalhostLink,
  type RemotePreviewPanelParams,
  type TunnelInfo,
} from "../shared/contracts";
import { BundledHtmlPreview } from "./html-preview";
import { messages } from "./i18n";
import { openUrlExternally } from "./url-utils";

export { RemotePreviewPanelParamsSchema } from "../shared/contracts";
export type { RemotePreviewPanelParams } from "../shared/contracts";

type Navigation = PluginSurfaceProps["navigation"];

function displayDetectedPath(filePath: string, workspacePath: string | null): string {
  if (!workspacePath) return filePath;
  const trimmed =
    workspacePath.endsWith("/") || workspacePath.endsWith("\\")
      ? workspacePath.slice(0, -1)
      : workspacePath;
  if (filePath.startsWith(`${trimmed}/`)) return filePath.slice(trimmed.length + 1);
  if (filePath.startsWith(`${trimmed}\\`)) return filePath.slice(trimmed.length + 1);
  return filePath;
}

function TabButton({
  active,
  theme,
  icon,
  label,
  onPress,
}: {
  active: boolean;
  theme: PluginTheme;
  icon: string;
  label: string;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.tabButton,
        {
          backgroundColor: active
            ? theme.colors.surface0
            : pressed
              ? theme.colors.surface2
              : "transparent",
          borderColor: active ? theme.colors.border : "transparent",
        },
      ]}
    >
      <Icon
        name={icon}
        size={13}
        color={active ? theme.colors.accent : theme.colors.foregroundMuted}
      />
      <Text
        selectable={false}
        numberOfLines={1}
        style={[
          styles.tabButtonText,
          {
            color: active
              ? theme.colors.foreground
              : theme.colors.foregroundMuted,
          },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function IconButton({
  theme,
  icon,
  label,
  busy,
  onPress,
}: {
  theme: PluginTheme;
  icon: string;
  label: string;
  busy?: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={busy}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [
        styles.smallIconButton,
        {
          backgroundColor: pressed
            ? theme.colors.surface2
            : theme.colors.surface1,
          borderColor: theme.colors.border,
          opacity: busy ? 0.5 : 1,
        },
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={theme.colors.foregroundMuted} />
      ) : (
        <Icon name={icon} size={13} color={theme.colors.foregroundMuted} />
      )}
    </Pressable>
  );
}

function HtmlPreviewTab({
  workspaceId,
  workspacePath,
  theme,
  compact,
  hostId,
  navigation,
  requestedPath,
  requestRevision,
}: {
  workspaceId: string;
  workspacePath: string | null;
  theme: PluginTheme;
  compact: boolean;
  hostId: string;
  navigation: Navigation;
  requestedPath: string;
  requestRevision: number;
}) {
  const { t } = useTranslation(messages);
  const detectLinks = useRpc(detectWorkspaceLinksRpc);
  const linksQuery = useQuery({
    queryKey: ["remote-preview", "links", workspaceId],
    queryFn: () => detectLinks({ workspaceId }),
    staleTime: 10_000,
  });

  const normalizedRequestedPath = requestedPath.trim();
  const pathInputRef = useRef<NativeTextInput | null>(null);
  const pathValueRef = useRef("");
  const nonceRef = useRef(0);
  const [hasPath, setHasPath] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<{
    path: string;
    nonce: number;
  } | null>(() =>
    normalizedRequestedPath
      ? { path: normalizedRequestedPath, nonce: 0 }
      : null,
  );
  const requestKey = `${normalizedRequestedPath}\u0000${requestRevision}`;
  const lastRequestKeyRef = useRef(requestKey);

  useEffect(() => {
    if (lastRequestKeyRef.current === requestKey) return;
    lastRequestKeyRef.current = requestKey;
    if (!normalizedRequestedPath) return;
    nonceRef.current += 1;
    setPreviewTarget({
      path: normalizedRequestedPath,
      nonce: nonceRef.current,
    });
  }, [normalizedRequestedPath, requestKey]);

  const detectedFiles = linksQuery.data?.htmlFiles ?? [];
  const effectiveWorkspacePath =
    workspacePath ?? linksQuery.data?.workspacePath ?? null;

  function openPath(rawPath: string) {
    const trimmed = rawPath.trim();
    if (!trimmed) return;
    nonceRef.current += 1;
    setPreviewTarget({ path: trimmed, nonce: nonceRef.current });
  }

  function openDetectedFile(file: DetectedHtmlFile) {
    nonceRef.current += 1;
    setPreviewTarget({ path: file.path, nonce: nonceRef.current });
  }

  return (
    <View style={styles.tabRoot}>
      <View
        style={[
          styles.controlsBlock,
          {
            borderBottomColor: theme.colors.border,
            paddingHorizontal: compact ? 10 : 14,
            paddingTop: compact ? 10 : 14,
          },
        ]}
      >
        <View style={styles.openRow}>
          <TextInput
            ref={pathInputRef}
            defaultValue=""
            onChangeText={(next) => {
              pathValueRef.current = next;
              setHasPath(next.trim().length > 0);
            }}
            placeholder={t("preview.pathPlaceholder")}
            placeholderTextColor={theme.colors.foregroundMuted}
            accessibilityLabel={t("preview.pathLabel")}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="go"
            onSubmitEditing={() => openPath(pathValueRef.current)}
            style={[
              styles.input,
              {
                flex: 1,
                color: theme.colors.foreground,
                backgroundColor: theme.colors.surface1,
                borderColor: theme.colors.border,
              },
            ]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("preview.openA11y")}
            disabled={!hasPath}
            onPress={() => openPath(pathValueRef.current)}
            style={({ pressed }) => [
              styles.primaryButton,
              {
                backgroundColor: theme.colors.accent,
                opacity: !hasPath ? 0.45 : pressed ? 0.8 : 1,
              },
            ]}
          >
            <Icon
              name="Play"
              size={13}
              color={theme.colors.accentForeground}
            />
            <Text
              selectable={false}
              style={[
                styles.primaryButtonText,
                { color: theme.colors.accentForeground },
              ]}
            >
              {t("preview.open")}
            </Text>
          </Pressable>
        </View>

        <View style={styles.sectionHeaderRow}>
          <Text
            selectable={false}
            style={[styles.sectionLabel, { color: theme.colors.foregroundMuted }]}
          >
            {t("preview.detectedTitle")}
          </Text>
          <IconButton
            theme={theme}
            icon="RefreshCw"
            label={t("preview.refresh")}
            busy={linksQuery.isFetching}
            onPress={() => void linksQuery.refetch()}
          />
        </View>

        {linksQuery.isLoading && detectedFiles.length === 0 ? (
          <View style={styles.inlineLoading}>
            <ActivityIndicator size="small" color={theme.colors.foregroundMuted} />
          </View>
        ) : detectedFiles.length === 0 ? (
          <Text
            selectable={false}
            style={[styles.hintText, { color: theme.colors.foregroundMuted }]}
          >
            {t("preview.detectedEmpty")}
          </Text>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.chipRow}
          >
            {detectedFiles.map((file) => {
              const selected = previewTarget?.path === file.path;
              const sourceLabel =
                file.source === "chat"
                  ? t("preview.sourceChat")
                  : t("preview.sourceWorkspace");
              return (
                <Pressable
                  key={file.path}
                  accessibilityRole="button"
                  accessibilityLabel={`${sourceLabel}: ${file.name}`}
                  onPress={() => openDetectedFile(file)}
                  style={({ pressed }) => [
                    styles.chip,
                    {
                      backgroundColor:
                        selected || pressed
                          ? theme.colors.surface2
                          : theme.colors.surface1,
                      borderColor: selected
                        ? theme.colors.accent
                        : theme.colors.border,
                    },
                  ]}
                >
                  <Icon
                    name={file.source === "chat" ? "MessageSquare" : "Folder"}
                    size={12}
                    color={theme.colors.foregroundMuted}
                  />
                  <Text
                    selectable={false}
                    numberOfLines={1}
                    style={[styles.chipText, { color: theme.colors.foreground }]}
                  >
                    {displayDetectedPath(file.path, effectiveWorkspacePath)}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}
      </View>

      {previewTarget ? (
        <View style={styles.previewWrap}>
          <BundledHtmlPreview
            key={`${previewTarget.path}:${previewTarget.nonce}`}
            initialPath={previewTarget.path}
            workspacePath={effectiveWorkspacePath}
            workspaceId={workspaceId}
            hostId={hostId}
            navigation={navigation}
            theme={theme}
            compact={compact}
          />
        </View>
      ) : (
        <View style={styles.emptyState}>
          <View
            style={[
              styles.emptyIcon,
              {
                backgroundColor: theme.colors.surface1,
                borderColor: theme.colors.border,
              },
            ]}
          >
            <Icon name="Code" size={22} color={theme.colors.foregroundMuted} />
          </View>
          <Text
            selectable={false}
            style={[styles.emptyTitle, { color: theme.colors.foreground }]}
          >
            {t("preview.emptyTitle")}
          </Text>
          <Text
            selectable={false}
            style={[styles.emptyHint, { color: theme.colors.foregroundMuted }]}
          >
            {t("preview.emptyHint")}
          </Text>
        </View>
      )}
    </View>
  );
}

function ManualExposeRow({
  theme,
  label,
  placeholder,
  buttonLabel,
  busy,
  disabled,
  onSubmit,
}: {
  theme: PluginTheme;
  label: string;
  placeholder: string;
  buttonLabel: string;
  busy: boolean;
  disabled: boolean;
  onSubmit(value: string): Promise<boolean>;
}) {
  const { t } = useTranslation(messages);
  const inputRef = useRef<NativeTextInput | null>(null);
  const valueRef = useRef("");
  const [hasValue, setHasValue] = useState(false);
  const [inputKey, setInputKey] = useState(0);

  function handleSubmit() {
    const value = valueRef.current.trim();
    if (!value || busy || disabled) return;
    void onSubmit(value).then((ok) => {
      if (!ok) return;
      valueRef.current = "";
      setHasValue(false);
      setInputKey((key) => key + 1);
    });
  }

  const blocked = busy || disabled || !hasValue;

  return (
    <View style={styles.manualField}>
      <Text
        selectable={false}
        style={[styles.fieldLabel, { color: theme.colors.foregroundMuted }]}
      >
        {label}
      </Text>
      <View style={styles.openRow}>
        <TextInput
          key={inputKey}
          ref={inputRef}
          defaultValue=""
          onChangeText={(next) => {
            valueRef.current = next;
            setHasValue(next.trim().length > 0);
          }}
          placeholder={placeholder}
          placeholderTextColor={theme.colors.foregroundMuted}
          accessibilityLabel={label}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          onSubmitEditing={handleSubmit}
          style={[
            styles.input,
            {
              flex: 1,
              color: theme.colors.foreground,
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.border,
            },
          ]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${buttonLabel}: ${label}`}
          disabled={blocked}
          onPress={handleSubmit}
          style={({ pressed }) => [
            styles.primaryButton,
            {
              backgroundColor: theme.colors.accent,
              opacity: blocked ? 0.45 : pressed ? 0.8 : 1,
            },
          ]}
        >
          {busy ? (
            <ActivityIndicator
              size="small"
              color={theme.colors.accentForeground}
            />
          ) : (
            <Icon
              name="ExternalLink"
              size={13}
              color={theme.colors.accentForeground}
            />
          )}
          <Text
            selectable={false}
            style={[
              styles.primaryButtonText,
              { color: theme.colors.accentForeground },
            ]}
          >
            {busy ? t("tunnels.starting") : buttonLabel}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

function DetectedServerRow({
  link,
  theme,
  busy,
  disabled,
  onExpose,
}: {
  link: DetectedLocalhostLink;
  theme: PluginTheme;
  busy: boolean;
  disabled: boolean;
  onExpose(): void;
}) {
  const { t } = useTranslation(messages);
  return (
    <View
      style={[
        styles.rowCard,
        { backgroundColor: theme.colors.surface0, borderColor: theme.colors.border },
      ]}
    >
      <Text
        selectable
        numberOfLines={1}
        style={[styles.rowUrlText, { color: theme.colors.foreground }]}
      >
        {link.url}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t("tunnels.expose")} ${link.url}`}
        disabled={busy || disabled}
        onPress={onExpose}
        style={({ pressed }) => [
          styles.secondaryButton,
          {
            backgroundColor: pressed
              ? theme.colors.surface2
              : theme.colors.surface1,
            borderColor: theme.colors.border,
            opacity: disabled && !busy ? 0.5 : 1,
          },
        ]}
      >
        {busy ? (
          <ActivityIndicator size="small" color={theme.colors.foregroundMuted} />
        ) : (
          <Icon name="ExternalLink" size={12} color={theme.colors.foreground} />
        )}
        <Text
          selectable={false}
          style={[styles.secondaryButtonText, { color: theme.colors.foreground }]}
        >
          {busy ? t("tunnels.starting") : t("tunnels.expose")}
        </Text>
      </Pressable>
    </View>
  );
}

function TunnelCard({
  tunnel,
  theme,
  workspaceId,
  hostId,
  navigation,
  busy,
  stopping,
  onStop,
}: {
  tunnel: TunnelInfo;
  theme: PluginTheme;
  workspaceId: string;
  hostId: string;
  navigation: Navigation;
  busy: boolean;
  stopping: boolean;
  onStop(): void;
}) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const badgeColor = tunnel.isPrivate
    ? theme.colors.statusSuccess
    : theme.colors.statusWarning;
  const providerLabel =
    tunnel.provider === "tailscale-serve"
      ? t("tunnels.providerTailscale")
      : t("tunnels.providerCloudflare");

  function handleCopy() {
    void copyText(tunnel.url)
      .then(() => {
        toast.show(t("toast.urlCopied"), {
          variant: "success",
          durationMs: 1600,
        });
      })
      .catch(() => {
        toast.error(t("toast.copyFailed"));
      });
  }

  return (
    <View
      style={[
        styles.tunnelCard,
        {
          backgroundColor: theme.colors.surface1,
          borderColor: theme.colors.border,
        },
      ]}
    >
      <View style={styles.tunnelTopRow}>
        <View
          style={[
            styles.badge,
            {
              borderColor: badgeColor,
              backgroundColor: theme.colors.surface0,
            },
          ]}
        >
          <Icon
            name={tunnel.isPrivate ? "Lock" : "Globe"}
            size={11}
            color={badgeColor}
          />
          <Text
            selectable={false}
            style={[styles.badgeText, { color: badgeColor }]}
          >
            {tunnel.isPrivate
              ? t("tunnels.privateBadge")
              : t("tunnels.publicBadge")}
          </Text>
        </View>
        <Text
          selectable={false}
          numberOfLines={1}
          style={[styles.providerText, { color: theme.colors.foregroundMuted }]}
        >
          {providerLabel}
        </Text>
      </View>

      <Pressable
        accessibilityRole="link"
        accessibilityLabel={t("tunnels.openUrlA11y", { url: tunnel.url })}
        onPress={() =>
          openUrlExternally(tunnel.url, navigation, workspaceId, hostId)
        }
        style={styles.urlRow}
      >
        <Text
          selectable
          numberOfLines={1}
          style={[styles.tunnelUrl, { color: theme.colors.accent }]}
        >
          {tunnel.url}
        </Text>
        <Icon name="ExternalLink" size={13} color={theme.colors.accent} />
      </Pressable>

      <Text
        selectable={false}
        numberOfLines={1}
        style={[styles.metaText, { color: theme.colors.foregroundMuted }]}
      >
        {tunnel.isPrivate ? t("tunnels.privateHint") : t("tunnels.publicHint")}
      </Text>
      <Text
        selectable={false}
        numberOfLines={1}
        style={[styles.metaText, { color: theme.colors.foregroundMuted }]}
      >
        {t("tunnels.targetLabel")}: {tunnel.targetLabel}
      </Text>

      <View style={styles.tunnelActions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("tunnels.copyUrlA11y", { url: tunnel.url })}
          onPress={handleCopy}
          style={({ pressed }) => [
            styles.actionButton,
            {
              backgroundColor: pressed
                ? theme.colors.surface2
                : theme.colors.surface0,
              borderColor: theme.colors.border,
            },
          ]}
        >
          <Icon name="Copy" size={12} color={theme.colors.foreground} />
          <Text
            selectable={false}
            style={[styles.actionButtonText, { color: theme.colors.foreground }]}
          >
            {t("tunnels.copyUrl")}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("tunnels.stopA11y", {
            target: tunnel.targetLabel,
          })}
          disabled={busy}
          onPress={onStop}
          style={({ pressed }) => [
            styles.actionButton,
            {
              backgroundColor: pressed
                ? theme.colors.surface2
                : theme.colors.surface0,
              borderColor: theme.colors.border,
              opacity: busy && !stopping ? 0.5 : 1,
            },
          ]}
        >
          {stopping ? (
            <ActivityIndicator size="small" color={theme.colors.statusDanger} />
          ) : (
            <Icon name="Square" size={11} color={theme.colors.statusDanger} />
          )}
          <Text
            selectable={false}
            style={[
              styles.actionButtonText,
              { color: theme.colors.statusDanger },
            ]}
          >
            {stopping ? t("tunnels.stopping") : t("tunnels.stop")}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

function TunnelsTab({
  workspaceId,
  workspacePath,
  theme,
  compact,
  hostId,
  navigation,
}: {
  workspaceId: string;
  workspacePath: string | null;
  theme: PluginTheme;
  compact: boolean;
  hostId: string;
  navigation: Navigation;
}) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const detectLinks = useRpc(detectWorkspaceLinksRpc);
  const statusRpc = useRpc(tunnelStatusRpc);
  const startTunnel = useRpc(tunnelStartRpc);
  const stopTunnel = useRpc(tunnelStopRpc);

  const linksQuery = useQuery({
    queryKey: ["remote-preview", "links", workspaceId],
    queryFn: () => detectLinks({ workspaceId }),
    staleTime: 10_000,
  });
  const statusQuery = useQuery({
    queryKey: ["remote-preview", "tunnels"],
    queryFn: () => statusRpc({}),
    refetchInterval: 3000,
    staleTime: 0,
  });

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const detectedLinks = linksQuery.data?.localhostLinks ?? [];
  const tunnels = statusQuery.data?.tunnels ?? [];
  const effectiveWorkspacePath =
    workspacePath ?? linksQuery.data?.workspacePath ?? null;

  async function startExposure(
    key: string,
    input: { kind: "port" | "folder"; target: string },
  ): Promise<boolean> {
    if (busyKey) return false;
    setBusyKey(key);
    try {
      const response = await startTunnel({
        ...input,
        workspacePath:
          input.kind === "folder"
            ? effectiveWorkspacePath ?? undefined
            : undefined,
      });
      if (!response.ok) {
        toast.error(response.error || t("toast.exposeFailed"));
        return false;
      }
      toast.show(t("toast.tunnelStarted"), {
        variant: "success",
        durationMs: 1800,
      });
      await statusQuery.refetch();
      return true;
    } catch (caught) {
      toast.error(
        caught instanceof Error && caught.message
          ? caught.message
          : t("toast.exposeFailed"),
      );
      return false;
    } finally {
      setBusyKey(null);
    }
  }

  async function stopTunnelById(tunnel: TunnelInfo): Promise<void> {
    if (busyKey) return;
    const key = `stop:${tunnel.id}`;
    setBusyKey(key);
    try {
      const response = await stopTunnel({ id: tunnel.id });
      if (!response.ok) {
        toast.error(response.error || t("toast.stopFailed"));
      } else {
        toast.show(t("toast.tunnelStopped"), {
          variant: "success",
          durationMs: 1600,
        });
      }
      await statusQuery.refetch();
    } catch (caught) {
      toast.error(
        caught instanceof Error && caught.message
          ? caught.message
          : t("toast.stopFailed"),
      );
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <ScrollView
      style={[styles.tunnelsScroll, { backgroundColor: theme.colors.surface0 }]}
      contentContainerStyle={[
        styles.tunnelsContent,
        { padding: compact ? 12 : 16 },
      ]}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.section}>
        <View style={styles.sectionHeaderRow}>
          <View style={styles.sectionTitleBlock}>
            <Text
              selectable={false}
              style={[styles.sectionTitle, { color: theme.colors.foreground }]}
            >
              {t("tunnels.detectedTitle")}
            </Text>
            <Text
              selectable={false}
              style={[styles.hintText, { color: theme.colors.foregroundMuted }]}
            >
              {t("tunnels.detectedHint")}
            </Text>
          </View>
          <IconButton
            theme={theme}
            icon="RefreshCw"
            label={t("tunnels.refreshDetected")}
            busy={linksQuery.isFetching}
            onPress={() => void linksQuery.refetch()}
          />
        </View>
        <View
          style={[
            styles.card,
            {
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.border,
            },
          ]}
        >
          {linksQuery.isLoading && detectedLinks.length === 0 ? (
            <View style={styles.inlineLoading}>
              <ActivityIndicator
                size="small"
                color={theme.colors.foregroundMuted}
              />
            </View>
          ) : detectedLinks.length === 0 ? (
            <Text
              selectable={false}
              style={[styles.hintText, { color: theme.colors.foregroundMuted }]}
            >
              {t("tunnels.detectedEmpty")}
            </Text>
          ) : (
            detectedLinks.map((link) => {
              const key = `link:${link.url}`;
              return (
                <DetectedServerRow
                  key={link.url}
                  link={link}
                  theme={theme}
                  busy={busyKey === key}
                  disabled={busyKey !== null && busyKey !== key}
                  onExpose={() => {
                    void startExposure(key, { kind: "port", target: link.url });
                  }}
                />
              );
            })
          )}
        </View>
      </View>

      <View style={styles.section}>
        <Text
          selectable={false}
          style={[styles.sectionTitle, { color: theme.colors.foreground }]}
        >
          {t("tunnels.manualTitle")}
        </Text>
        <View
          style={[
            styles.card,
            {
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.border,
            },
          ]}
        >
          <ManualExposeRow
            theme={theme}
            label={t("tunnels.portLabel")}
            placeholder={t("tunnels.portPlaceholder")}
            buttonLabel={t("tunnels.expose")}
            busy={busyKey === "manual-port"}
            disabled={busyKey !== null && busyKey !== "manual-port"}
            onSubmit={(value) =>
              startExposure("manual-port", { kind: "port", target: value })
            }
          />
          <View
            style={[styles.divider, { backgroundColor: theme.colors.border }]}
          />
          <ManualExposeRow
            theme={theme}
            label={t("tunnels.folderLabel")}
            placeholder={t("tunnels.folderPlaceholder")}
            buttonLabel={t("tunnels.expose")}
            busy={busyKey === "manual-folder"}
            disabled={busyKey !== null && busyKey !== "manual-folder"}
            onSubmit={(value) =>
              startExposure("manual-folder", { kind: "folder", target: value })
            }
          />
        </View>
      </View>

      <View style={styles.section}>
        <Text
          selectable={false}
          style={[styles.sectionTitle, { color: theme.colors.foreground }]}
        >
          {t("tunnels.activeTitle")}
        </Text>
        {statusQuery.isLoading && tunnels.length === 0 ? (
          <View style={styles.inlineLoading}>
            <ActivityIndicator
              size="small"
              color={theme.colors.foregroundMuted}
            />
          </View>
        ) : tunnels.length === 0 ? (
          <View
            style={[
              styles.card,
              {
                backgroundColor: theme.colors.surface1,
                borderColor: theme.colors.border,
              },
            ]}
          >
            <Text
              selectable={false}
              style={[styles.hintText, { color: theme.colors.foregroundMuted }]}
            >
              {t("tunnels.activeEmpty")}
            </Text>
          </View>
        ) : (
          tunnels.map((tunnel) => {
            const stopKey = `stop:${tunnel.id}`;
            return (
              <TunnelCard
                key={tunnel.id}
                tunnel={tunnel}
                theme={theme}
                workspaceId={workspaceId}
                hostId={hostId}
                navigation={navigation}
                stopping={busyKey === stopKey}
                busy={busyKey !== null}
                onStop={() => {
                  void stopTunnelById(tunnel);
                }}
              />
            );
          })
        )}
      </View>
    </ScrollView>
  );
}

export function RemotePreviewPanel({
  workspaceId,
  theme,
  host,
  layout,
  navigation,
  params,
  revision,
}: PluginWorkspacePanelProps<RemotePreviewPanelParams>) {
  const { t } = useTranslation(messages);
  const workspace = useWorkspace(workspaceId);
  const workspacePath =
    workspace?.directory || workspace?.projectRootPath || null;
  const [activeTab, setActiveTab] = useState<"html" | "tunnels">(() => {
    if (params.path?.trim()) return "html";
    if (params.tab === "tunnels") return "tunnels";
    return "html";
  });

  useEffect(() => {
    const requestedPath = params.path?.trim();
    if (requestedPath) {
      setActiveTab("html");
      return;
    }
    if (params.tab === "tunnels") {
      setActiveTab("tunnels");
    } else if (params.tab === "html") {
      setActiveTab("html");
    }
  }, [params.path, params.tab, revision]);

  return (
    <View
      style={[styles.panelRoot, { backgroundColor: theme.colors.surface0 }]}
    >
      <View
        style={[
          styles.tabBar,
          {
            backgroundColor: theme.colors.surface1,
            borderBottomColor: theme.colors.border,
            paddingHorizontal: layout.compact ? 8 : 12,
          },
        ]}
      >
        <TabButton
          active={activeTab === "html"}
          theme={theme}
          icon="Code"
          label={t("tabs.html")}
          onPress={() => setActiveTab("html")}
        />
        <TabButton
          active={activeTab === "tunnels"}
          theme={theme}
          icon="Globe"
          label={t("tabs.tunnels")}
          onPress={() => setActiveTab("tunnels")}
        />
      </View>
      <View style={styles.tabContent}>
        {activeTab === "html" ? (
          <HtmlPreviewTab
            workspaceId={workspaceId}
            workspacePath={workspacePath}
            theme={theme}
            compact={layout.compact}
            hostId={host.id}
            navigation={navigation}
            requestedPath={params.path ?? ""}
            requestRevision={revision}
          />
        ) : (
          <TunnelsTab
            workspaceId={workspaceId}
            workspacePath={workspacePath}
            theme={theme}
            compact={layout.compact}
            hostId={host.id}
            navigation={navigation}
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panelRoot: {
    flex: 1,
    minHeight: 0,
  },
  tabBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    flexShrink: 1,
  },
  tabButtonText: {
    fontSize: 12,
    fontWeight: "600",
    flexShrink: 1,
  },
  tabContent: {
    flex: 1,
    minHeight: 0,
  },
  tabRoot: {
    flex: 1,
    minHeight: 0,
  },
  controlsBlock: {
    gap: 8,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  openRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
  },
  primaryButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  primaryButtonText: {
    fontSize: 12,
    fontWeight: "600",
  },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.3,
    textTransform: "uppercase",
  },
  sectionTitleBlock: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: "600",
  },
  smallIconButton: {
    width: 26,
    height: 26,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  inlineLoading: {
    paddingVertical: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  hintText: {
    fontSize: 12,
    lineHeight: 17,
  },
  chipRow: {
    gap: 6,
    paddingRight: 8,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 5,
    maxWidth: 240,
  },
  chipText: {
    fontSize: 12,
    flexShrink: 1,
  },
  previewWrap: {
    flex: 1,
    minHeight: 0,
  },
  emptyState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 8,
  },
  emptyIcon: {
    width: 48,
    height: 48,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: "600",
    textAlign: "center",
  },
  emptyHint: {
    fontSize: 12,
    lineHeight: 18,
    textAlign: "center",
    maxWidth: 460,
  },
  tunnelsScroll: {
    flex: 1,
  },
  tunnelsContent: {
    gap: 18,
    paddingBottom: 24,
  },
  section: {
    gap: 8,
  },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    padding: 12,
    gap: 10,
  },
  rowCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  rowUrlText: {
    flex: 1,
    fontSize: 12,
    fontFamily: "Menlo",
  },
  secondaryButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 7,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  secondaryButtonText: {
    fontSize: 12,
    fontWeight: "500",
  },
  manualField: {
    gap: 6,
  },
  fieldLabel: {
    fontSize: 11,
    fontWeight: "600",
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    width: "100%",
  },
  tunnelCard: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    padding: 12,
    gap: 6,
    marginBottom: 8,
  },
  tunnelTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: "600",
  },
  providerText: {
    fontSize: 11,
    flexShrink: 1,
  },
  urlRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 2,
  },
  tunnelUrl: {
    flex: 1,
    fontSize: 13,
    fontWeight: "500",
  },
  metaText: {
    fontSize: 11,
  },
  tunnelActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
    marginTop: 4,
  },
  actionButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 7,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  actionButtonText: {
    fontSize: 12,
    fontWeight: "500",
  },
});

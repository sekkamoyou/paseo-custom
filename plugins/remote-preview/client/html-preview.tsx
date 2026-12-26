import type { PluginTheme } from "@getpaseo/plugin";
import type {
  PluginFile,
  PluginSurfaceProps,
} from "@getpaseo/plugin/client";
import { useRpc, useSettings, useTranslation } from "@getpaseo/plugin/client";
import {
  HtmlFrame,
  Icon,
  Loading,
  ScrollView,
} from "@getpaseo/plugin/client/ui";
import type {
  HtmlFrameErrorEvent,
  HtmlFrameHandle,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  DEFAULT_REMOTE_PREVIEW_SETTINGS,
  htmlAssetRpc,
  htmlBundleRpc,
  remotePreviewSettings,
  type HtmlAssetResult,
  type HtmlBundleResult,
} from "../shared/contracts";
import { resolveRelativeHref } from "../shared/preview-logic";
import { messages } from "./i18n";
import { openUrlExternally } from "./url-utils";

export interface BundledHtmlPreviewProps {
  initialPath: string;
  workspacePath?: string | null;
  workspaceId: string;
  hostId: string;
  navigation?: PluginSurfaceProps["navigation"];
  theme: PluginTheme;
  compact: boolean;
  watchFile?: PluginFile;
}

interface PreviewHistory {
  entries: string[];
  index: number;
}

interface AssetErrorEntry {
  ref: string;
  error: string;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function baseName(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

function ToolbarButton({
  theme,
  icon,
  label,
  disabled,
  onPress,
}: {
  theme: PluginTheme;
  icon: string;
  label: string;
  disabled?: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [
        styles.toolbarButton,
        {
          backgroundColor: pressed ? theme.colors.surface2 : "transparent",
          opacity: disabled ? 0.35 : 1,
        },
      ]}
    >
      <Icon name={icon} size={15} color={theme.colors.foreground} />
    </Pressable>
  );
}

export function BundledHtmlPreview({
  initialPath,
  workspacePath,
  workspaceId,
  hostId,
  navigation,
  theme,
  compact,
  watchFile,
}: BundledHtmlPreviewProps) {
  const { t } = useTranslation(messages);
  const bundleHtml = useRpc(htmlBundleRpc);
  const loadAsset = useRpc(htmlAssetRpc);
  const settings = useSettings(remotePreviewSettings);
  const allowExternalResources =
    settings.status === "ready"
      ? settings.values.allowExternalResources
      : DEFAULT_REMOTE_PREVIEW_SETTINGS.allowExternalResources;

  const [history, setHistory] = useState<PreviewHistory>(() => ({
    entries: [initialPath],
    index: 0,
  }));
  const [result, setResult] = useState<HtmlBundleResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [bundleGeneration, setBundleGeneration] = useState(0);
  const [showSkipped, setShowSkipped] = useState(false);
  const [pendingAssetCount, setPendingAssetCount] = useState(0);
  const [assetErrors, setAssetErrors] = useState<AssetErrorEntry[]>([]);
  const [showAssetErrors, setShowAssetErrors] = useState(false);

  const requestIdRef = useRef(0);
  const initialPathRef = useRef(initialPath);
  const frameRef = useRef<HtmlFrameHandle | null>(null);
  const bundleGenRef = useRef(0);
  const assetCacheRef = useRef<Map<string, Promise<HtmlAssetResult>>>(
    new Map(),
  );
  const currentPath = history.entries[history.index] ?? initialPath;

  useEffect(() => {
    if (initialPathRef.current === initialPath) return;
    initialPathRef.current = initialPath;
    setHistory({ entries: [initialPath], index: 0 });
    setResult(null);
    setError(null);
    setRuntimeError(null);
    setShowSkipped(false);
  }, [initialPath]);

  useEffect(() => {
    if (!watchFile) return;
    return watchFile.watch(() => {
      setReloadNonce((value) => value + 1);
    });
  }, [watchFile]);

  useEffect(() => {
    assetCacheRef.current.clear();
    bundleGenRef.current += 1;
    setPendingAssetCount(0);
    setAssetErrors([]);
    setShowAssetErrors(false);
  }, [currentPath, reloadNonce]);

  useEffect(() => {
    let cancelled = false;
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError(null);
    setRuntimeError(null);
    void bundleHtml({
      path: currentPath,
      workspacePath: workspacePath ?? undefined,
      workspaceId: workspaceId || undefined,
    })
      .then((response) => {
        if (cancelled || requestId !== requestIdRef.current) return;
        if (!response.ok) {
          setResult(null);
          setError(response.error || t("preview.loadFailed"));
          setPendingAssetCount(0);
          setAssetErrors([]);
          setShowAssetErrors(false);
          setLoading(false);
          return;
        }
        setResult(response);
        bundleGenRef.current += 1;
        setBundleGeneration((value) => value + 1);
        setPendingAssetCount(0);
        setAssetErrors([]);
        setShowAssetErrors(false);
        setShowSkipped(false);
        setLoading(false);
      })
      .catch((caught: unknown) => {
        if (cancelled || requestId !== requestIdRef.current) return;
        setResult(null);
        setError(
          caught instanceof Error && caught.message
            ? caught.message
            : t("preview.loadFailed"),
        );
        setPendingAssetCount(0);
        setAssetErrors([]);
        setShowAssetErrors(false);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [bundleHtml, currentPath, reloadNonce, t, workspaceId, workspacePath]);

  const csp = useMemo(() => {
    if (!allowExternalResources || !result) return undefined;
    const origins = result.externalResourceOrigins;
    if (origins.length === 0) return undefined;
    return { resourceDomains: origins };
  }, [allowExternalResources, result]);

  function reload() {
    setReloadNonce((value) => value + 1);
  }

  function goBack() {
    if (history.index <= 0) return;
    setResult(null);
    setHistory((previous) => ({ ...previous, index: previous.index - 1 }));
  }

  function goForward() {
    if (history.index >= history.entries.length - 1) return;
    setResult(null);
    setHistory((previous) => ({ ...previous, index: previous.index + 1 }));
  }

  function handleMessage(message: unknown) {
    if (!message || typeof message !== "object") return;
    const record = message as Record<string, unknown>;
    if (
      record.type === "remote-preview:asset-request" &&
      typeof record.id === "string" &&
      typeof record.ref === "string"
    ) {
      const id = record.id;
      const ref = record.ref;
      const generation = bundleGenRef.current;
      setPendingAssetCount((value) => value + 1);
      const baseFilePath = result?.filePath ?? currentPath;
      const cacheKey = `${baseFilePath}\u0000${workspacePath ?? ""}\u0000${ref}`;
      let pending = assetCacheRef.current.get(cacheKey);
      if (!pending) {
        pending = loadAsset({
          baseFilePath,
          ref,
          workspacePath: workspacePath ?? undefined,
        }).catch(
          (caught: unknown): HtmlAssetResult => ({
            ok: false,
            mimeType: "",
            base64: "",
            byteLength: 0,
            error:
              caught instanceof Error && caught.message
                ? caught.message
                : t("preview.assetLoadFailed"),
          }),
        );
        assetCacheRef.current.set(cacheKey, pending);
      }
      void pending.then(
        (asset) => {
          if (bundleGenRef.current !== generation) return;
          setPendingAssetCount((value) => Math.max(0, value - 1));
          if (!asset.ok) {
            const errorMessage = asset.error || t("preview.assetLoadFailed");
            setAssetErrors((previous) =>
              previous.some((entry) => entry.ref === ref)
                ? previous
                : [...previous, { ref, error: errorMessage }],
            );
          }
          const frame = frameRef.current;
          if (!frame) return;
          if (!asset.ok || asset.base64.length <= 2_400_000) {
            frame.postMessage({
              type: "remote-preview:asset-response",
              id,
              ok: asset.ok,
              mimeType: asset.mimeType,
              base64: asset.base64,
              error: asset.error,
            });
            return;
          }
          const chunkSize = 2_000_000;
          const total = Math.ceil(asset.base64.length / chunkSize);
          for (let index = 0; index < total; index += 1) {
            frame.postMessage({
              type: "remote-preview:asset-chunk",
              id,
              index,
              total,
              chunk: asset.base64.slice(
                index * chunkSize,
                (index + 1) * chunkSize,
              ),
              mimeType: asset.mimeType,
            });
          }
        },
        () => {
          if (bundleGenRef.current !== generation) return;
          setPendingAssetCount((value) => Math.max(0, value - 1));
          setAssetErrors((previous) =>
            previous.some((entry) => entry.ref === ref)
              ? previous
              : [
                  ...previous,
                  { ref, error: t("preview.assetLoadFailed") },
                ],
          );
        },
      );
      return;
    }
    if (
      record.type === "remote-preview:external" &&
      typeof record.url === "string"
    ) {
      openUrlExternally(record.url, navigation, workspaceId, hostId);
      return;
    }
    if (
      record.type === "remote-preview:navigate" &&
      typeof record.href === "string"
    ) {
      const nextPath = resolveRelativeHref(
        result?.filePath ?? currentPath,
        record.href,
      );
      if (!nextPath) return;
      setResult(null);
      setHistory((previous) => {
        const entries = [
          ...previous.entries.slice(0, previous.index + 1),
          nextPath,
        ];
        return { entries, index: entries.length - 1 };
      });
      return;
    }
  }

  function handleFrameError(event: HtmlFrameErrorEvent) {
    setRuntimeError(event.message || t("preview.runtimeErrorTitle"));
  }

  const skipped = result?.skipped ?? [];
  const title =
    result?.title?.trim() || baseName(result?.filePath ?? currentPath);
  const pathLabel = result?.filePath ?? currentPath;

  return (
    <View
      style={[
        styles.root,
        { backgroundColor: theme.colors.surface0 },
      ]}
    >
      <View
        style={[
          styles.toolbar,
          {
            backgroundColor: theme.colors.surface1,
            borderBottomColor: theme.colors.border,
            paddingHorizontal: compact ? 6 : 10,
          },
        ]}
      >
        <ToolbarButton
          theme={theme}
          icon="ArrowLeft"
          label={t("preview.back")}
          disabled={history.index <= 0}
          onPress={goBack}
        />
        <ToolbarButton
          theme={theme}
          icon="ArrowRight"
          label={t("preview.forward")}
          disabled={history.index >= history.entries.length - 1}
          onPress={goForward}
        />
        <ToolbarButton
          theme={theme}
          icon="RotateCw"
          label={t("preview.reload")}
          onPress={reload}
        />
        <View style={styles.titleBlock}>
          <Text
            selectable={false}
            numberOfLines={1}
            style={[styles.title, { color: theme.colors.foreground }]}
          >
            {title}
          </Text>
          <Text
            selectable={false}
            numberOfLines={1}
            style={[styles.path, { color: theme.colors.foregroundMuted }]}
          >
            {pathLabel}
          </Text>
        </View>
        {loading || pendingAssetCount > 0 ? (
          <ActivityIndicator size="small" color={theme.colors.accent} />
        ) : null}
      </View>

      {skipped.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("preview.skippedButton", {
            count: skipped.length,
          })}
          onPress={() => setShowSkipped((value) => !value)}
          style={[
            styles.noticeBar,
            {
              backgroundColor: theme.colors.surface1,
              borderBottomColor: theme.colors.border,
            },
          ]}
        >
          <Icon
            name="CircleAlert"
            size={13}
            color={theme.colors.statusWarning}
          />
          <Text
            selectable={false}
            style={[styles.noticeText, { color: theme.colors.foreground }]}
          >
            {t("preview.skippedButton", { count: skipped.length })}
          </Text>
          <Icon
            name={showSkipped ? "ChevronUp" : "ChevronDown"}
            size={13}
            color={theme.colors.foregroundMuted}
          />
        </Pressable>
      ) : null}

      {showSkipped && skipped.length > 0 ? (
        <View
          style={[
            styles.skippedPanel,
            {
              backgroundColor: theme.colors.surface1,
              borderBottomColor: theme.colors.border,
            },
          ]}
        >
          <Text
            selectable={false}
            style={[
              styles.skippedHint,
              { color: theme.colors.foregroundMuted },
            ]}
          >
            {t("preview.skippedTitle")} · {t("preview.skippedHint")}
          </Text>
          <ScrollView
            style={styles.skippedScroll}
            contentContainerStyle={styles.skippedContent}
          >
            {skipped.map((asset, index) => (
              <Text
                key={`${asset.ref}-${asset.reason}-${index}`}
                selectable
                style={[
                  styles.skippedRow,
                  { color: theme.colors.foreground },
                ]}
              >
                {asset.ref} — {asset.reason}
              </Text>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {assetErrors.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("preview.assetErrorsButton", {
            count: assetErrors.length,
          })}
          onPress={() => setShowAssetErrors((value) => !value)}
          style={[
            styles.noticeBar,
            {
              backgroundColor: theme.colors.surface1,
              borderBottomColor: theme.colors.border,
            },
          ]}
        >
          <Icon
            name="CircleAlert"
            size={13}
            color={theme.colors.statusDanger}
          />
          <Text
            selectable={false}
            style={[styles.noticeText, { color: theme.colors.foreground }]}
          >
            {t("preview.assetErrorsButton", {
              count: assetErrors.length,
            })}
          </Text>
          <Icon
            name={showAssetErrors ? "ChevronUp" : "ChevronDown"}
            size={13}
            color={theme.colors.foregroundMuted}
          />
        </Pressable>
      ) : null}

      {showAssetErrors && assetErrors.length > 0 ? (
        <View
          style={[
            styles.skippedPanel,
            {
              backgroundColor: theme.colors.surface1,
              borderBottomColor: theme.colors.border,
            },
          ]}
        >
          <ScrollView
            style={styles.skippedScroll}
            contentContainerStyle={styles.skippedContent}
          >
            {assetErrors.map((assetError, index) => (
              <Text
                key={`${assetError.ref}-${index}`}
                selectable
                style={[
                  styles.skippedRow,
                  { color: theme.colors.statusDanger },
                ]}
              >
                {assetError.ref} — {assetError.error}
              </Text>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {runtimeError ? (
        <View
          style={[
            styles.runtimeBar,
            {
              backgroundColor: theme.colors.surface1,
              borderBottomColor: theme.colors.border,
            },
          ]}
        >
          <Icon
            name="CircleAlert"
            size={13}
            color={theme.colors.statusDanger}
          />
          <Text
            selectable
            numberOfLines={2}
            style={[styles.runtimeText, { color: theme.colors.foregroundMuted }]}
          >
            {t("preview.runtimeErrorTitle")}: {runtimeError}
          </Text>
        </View>
      ) : null}

      <View style={styles.frameWrap}>
        {result ? (
          <>
            <HtmlFrame
              key={`${result.filePath}:${bundleGeneration}:${allowExternalResources ? "external" : "local"}`}
              ref={frameRef}
              html={result.html}
              csp={csp}
              fill
              scrollEnabled
              onMessage={handleMessage}
              onError={handleFrameError}
            />
            {loading ? (
              <View
                pointerEvents="none"
                style={[
                  styles.reloadingBadge,
                  { backgroundColor: theme.colors.surface1 },
                ]}
              >
                <Text
                  selectable={false}
                  style={[
                    styles.reloadingText,
                    { color: theme.colors.foregroundMuted },
                  ]}
                >
                  {t("preview.reloading")}
                </Text>
              </View>
            ) : null}
            {!loading && pendingAssetCount > 0 ? (
              <View
                pointerEvents="none"
                style={[
                  styles.reloadingBadge,
                  { backgroundColor: theme.colors.surface1 },
                ]}
              >
                <ActivityIndicator
                  size="small"
                  color={theme.colors.accent}
                />
                <Text
                  selectable={false}
                  style={[
                    styles.reloadingText,
                    { color: theme.colors.foregroundMuted },
                  ]}
                >
                  {t("preview.loadingAssets", {
                    count: pendingAssetCount,
                  })}
                </Text>
              </View>
            ) : null}
          </>
        ) : loading ? (
          <View style={styles.center}>
            <Loading />
          </View>
        ) : (
          <View style={styles.center}>
            <Icon
              name="CircleAlert"
              size={24}
              color={theme.colors.statusDanger}
            />
            <Text
              selectable={false}
              style={[styles.errorTitle, { color: theme.colors.foreground }]}
            >
              {t("preview.errorTitle")}
            </Text>
            <Text
              selectable
              style={[styles.errorText, { color: theme.colors.foregroundMuted }]}
            >
              {error || t("preview.loadFailed")}
            </Text>
            <Text
              selectable={false}
              numberOfLines={2}
              style={[styles.errorPath, { color: theme.colors.foregroundMuted }]}
            >
              {pathLabel}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("preview.retry")}
              onPress={reload}
              style={({ pressed }) => [
                styles.retryButton,
                {
                  backgroundColor: pressed
                    ? theme.colors.surface2
                    : theme.colors.surface1,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <Icon name="RotateCw" size={13} color={theme.colors.foreground} />
              <Text
                selectable={false}
                style={[styles.retryText, { color: theme.colors.foreground }]}
              >
                {t("preview.retry")}
              </Text>
            </Pressable>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    minHeight: 0,
  },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  toolbarButton: {
    width: 28,
    height: 28,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  titleBlock: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 8,
    gap: 1,
  },
  title: {
    fontSize: 13,
    fontWeight: "600",
  },
  path: {
    fontSize: 11,
  },
  noticeBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  noticeText: {
    flex: 1,
    fontSize: 12,
    fontWeight: "500",
  },
  skippedPanel: {
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 10,
    gap: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  skippedHint: {
    fontSize: 11,
  },
  skippedScroll: {
    maxHeight: 120,
  },
  skippedContent: {
    gap: 4,
  },
  skippedRow: {
    fontSize: 11,
    fontFamily: "Menlo",
  },
  runtimeBar: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  runtimeText: {
    flex: 1,
    fontSize: 11,
  },
  frameWrap: {
    flex: 1,
    minHeight: 0,
    position: "relative",
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 8,
  },
  errorTitle: {
    fontSize: 15,
    fontWeight: "600",
    marginTop: 4,
  },
  errorText: {
    fontSize: 12,
    textAlign: "center",
    maxWidth: 420,
  },
  errorPath: {
    fontSize: 11,
    textAlign: "center",
    maxWidth: 420,
  },
  retryButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
    marginTop: 6,
  },
  retryText: {
    fontSize: 12,
    fontWeight: "500",
  },
  reloadingBadge: {
    position: "absolute",
    top: 8,
    right: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  reloadingText: {
    fontSize: 11,
  },
});

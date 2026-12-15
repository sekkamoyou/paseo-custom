import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { useComposers, useSettings, useTranslation } from "@getpaseo/plugin/client";
import {
  HtmlFrame,
  Icon,
  Markdown,
  ScrollView,
  copyText,
  useToast,
} from "@getpaseo/plugin/client/ui";
import type { HtmlFrameErrorEvent } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import {
  DEFAULT_WIDGET_MAX_HEIGHT,
  generativeUiSettings,
  type MessageTimelineData,
  type WidgetSegment,
} from "../shared/contracts";
import { wrapWidgetHtml } from "../shared/html-shell";
import { messages } from "./i18n";

function SpinningLoader({ color }: { color: string }) {
  const rotation = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const animation = Animated.loop(
      Animated.timing(rotation, {
        toValue: 1,
        duration: 900,
        useNativeDriver: Platform.OS !== "web",
      }),
    );
    animation.start();
    return () => {
      animation.stop();
    };
  }, [rotation]);

  const rotate = rotation.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "360deg"],
  });

  return (
    <Animated.View style={{ transform: [{ rotate }] }}>
      <Icon name="Loader" size={18} color={color} />
    </Animated.View>
  );
}

function HeaderIconButton({
  theme,
  label,
  icon,
  active,
  onPress,
}: {
  theme: PluginTheme;
  label: string;
  icon: string;
  active?: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [
        styles.iconButton,
        {
          backgroundColor: active
            ? theme.colors.surface2
            : pressed
              ? theme.colors.surface2
              : "transparent",
          borderColor: theme.colors.border,
        },
      ]}
    >
      <Icon
        name={icon}
        size={14}
        color={active ? theme.colors.accent : theme.colors.foregroundMuted}
      />
    </Pressable>
  );
}

function WidgetCard({
  agentId,
  segment,
  theme,
  defaultMaxHeight,
}: {
  agentId: string;
  segment: WidgetSegment;
  theme: PluginTheme;
  defaultMaxHeight: number;
}) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const composers = useComposers({ agentId });

  const [reloadKey, setReloadKey] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);

  const html = segment.html ?? "";
  const wrappedHtml = useMemo(
    () => (html ? wrapWidgetHtml(html, theme) : ""),
    [html, theme],
  );
  const resolvedMaxHeight = segment.maxHeight ?? defaultMaxHeight;

  useEffect(() => {
    setRuntimeError(null);
  }, [html, reloadKey]);

  function insertIntoComposer(text: string) {
    const composer = composers[0];
    if (!composer) {
      toast.error(t("widget.composerUnavailable"));
      return;
    }
    composer.insertText(text);
    void composer.focus().catch(() => {});
    toast.show(t("widget.insertedToast"), {
      variant: "success",
      durationMs: 1800,
    });
  }

  function handleMessage(message: unknown) {
    if (typeof message !== "object" || message === null) return;
    const record = message as Record<string, unknown>;
    const type = record.type;
    const text =
      typeof record.text === "string"
        ? record.text
        : record.text == null
          ? ""
          : String(record.text);

    if (type === "paseo-gen-ui:copy") {
      if (!text) return;
      void copyText(text)
        .then(() => {
          toast.show(t("widget.copiedToast"), {
            variant: "success",
            durationMs: 1600,
          });
        })
        .catch(() => {
          toast.error(t("widget.copyFailedToast"));
        });
      return;
    }

    if (type === "paseo-gen-ui:insert" || type === "paseo-gen-ui:prompt") {
      if (!text) return;
      insertIntoComposer(text);
    }
  }

  function handleError(event: HtmlFrameErrorEvent) {
    setRuntimeError(event.message || t("widget.runtimeErrorFallback"));
  }

  function handleReset() {
    setRuntimeError(null);
    setReloadKey((value) => value + 1);
  }

  function handleCopyHtml() {
    if (!html) return;
    void copyText(html)
      .then(() => {
        toast.show(t("widget.copiedHtmlToast"), {
          variant: "success",
          durationMs: 1600,
        });
      })
      .catch(() => {
        toast.error(t("widget.copyHtmlFailedToast"));
      });
  }

  if (segment.status === "building") {
    return (
      <View
        style={[
          styles.card,
          {
            backgroundColor: theme.colors.surface0,
            borderColor: theme.colors.border,
          },
        ]}
      >
        <View style={styles.stateRow}>
          <SpinningLoader color={theme.colors.foregroundMuted} />
          <View style={styles.stateText}>
            <Text
              selectable={false}
              numberOfLines={1}
              style={[styles.title, { color: theme.colors.foreground }]}
            >
              {segment.title}
            </Text>
            {segment.subtitle ? (
              <Text
                selectable={false}
                numberOfLines={1}
                style={[styles.subtitle, { color: theme.colors.foregroundMuted }]}
              >
                {segment.subtitle}
              </Text>
            ) : null}
            <Text
              selectable={false}
              style={[styles.statusText, { color: theme.colors.foregroundMuted }]}
            >
              {t("widget.building")}
            </Text>
          </View>
        </View>
      </View>
    );
  }

  if (segment.status === "error" || !html) {
    return (
      <View
        style={[
          styles.card,
          {
            backgroundColor: theme.colors.surface0,
            borderColor: theme.colors.border,
          },
        ]}
      >
        <View style={styles.stateRow}>
          <Icon name="CircleAlert" size={18} color={theme.colors.statusDanger} />
          <View style={styles.stateText}>
            <Text
              selectable={false}
              numberOfLines={2}
              style={[styles.title, { color: theme.colors.foreground }]}
            >
              {segment.title}
            </Text>
            {segment.subtitle ? (
              <Text
                selectable={false}
                numberOfLines={1}
                style={[styles.subtitle, { color: theme.colors.foregroundMuted }]}
              >
                {segment.subtitle}
              </Text>
            ) : null}
            <Text
              selectable
              style={[styles.errorText, { color: theme.colors.statusDanger }]}
            >
              {segment.errorMessage || t("widget.errorFallback")}
            </Text>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.colors.surface0,
          borderColor: theme.colors.border,
        },
      ]}
    >
      <View
        style={[
          styles.header,
          {
            backgroundColor: theme.colors.surface1,
            borderBottomColor: theme.colors.border,
            borderBottomWidth: collapsed ? 0 : StyleSheet.hairlineWidth,
          },
        ]}
      >
        <Icon name="Sparkles" size={16} color={theme.colors.accent} />
        <View style={styles.headerText}>
          <Text
            selectable={false}
            numberOfLines={1}
            style={[styles.title, { color: theme.colors.foreground }]}
          >
            {segment.title}
          </Text>
          {segment.subtitle ? (
            <Text
              selectable={false}
              numberOfLines={1}
              style={[styles.subtitle, { color: theme.colors.foregroundMuted }]}
            >
              {segment.subtitle}
            </Text>
          ) : null}
        </View>
        <View style={styles.headerActions}>
          <HeaderIconButton
            theme={theme}
            label={t("widget.resetLabel")}
            icon="RotateCw"
            onPress={handleReset}
          />
          <HeaderIconButton
            theme={theme}
            label={t(showSource ? "widget.hideSourceLabel" : "widget.viewSourceLabel")}
            icon="Code"
            active={showSource}
            onPress={() => setShowSource((value) => !value)}
          />
          <HeaderIconButton
            theme={theme}
            label={t(collapsed ? "widget.expandLabel" : "widget.collapseLabel")}
            icon={collapsed ? "ChevronDown" : "ChevronUp"}
            onPress={() => setCollapsed((value) => !value)}
          />
        </View>
      </View>

      {!collapsed ? (
        <View>
          {showSource ? (
            <View style={styles.sourceContainer}>
              <View style={styles.sourceHeader}>
                <Text
                  selectable={false}
                  style={[styles.sourceTitle, { color: theme.colors.foregroundMuted }]}
                >
                  {t("widget.sourceTitle")}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("widget.copyHtmlLabel")}
                  onPress={handleCopyHtml}
                  style={({ pressed }) => [
                    styles.copyButton,
                    {
                      backgroundColor: pressed
                        ? theme.colors.surface2
                        : theme.colors.surface1,
                      borderColor: theme.colors.border,
                    },
                  ]}
                >
                  <Icon name="Copy" size={13} color={theme.colors.foreground} />
                  <Text
                    selectable={false}
                    style={[styles.copyButtonText, { color: theme.colors.foreground }]}
                  >
                    {t("widget.copyHtmlLabel")}
                  </Text>
                </Pressable>
              </View>
              <ScrollView
                style={[
                  styles.sourceScroll,
                  {
                    backgroundColor: theme.colors.surface1,
                    borderColor: theme.colors.border,
                  },
                ]}
                contentContainerStyle={styles.sourceContent}
              >
                <Text
                  selectable
                  style={[styles.sourceCode, { color: theme.colors.foreground }]}
                >
                  {html}
                </Text>
              </ScrollView>
            </View>
          ) : (
            <HtmlFrame
              key={reloadKey}
              html={wrappedHtml}
              autoHeight={{ min: 100, max: resolvedMaxHeight }}
              height={segment.height ?? undefined}
              onMessage={handleMessage}
              onError={handleError}
            />
          )}

          {runtimeError && !showSource ? (
            <View
              style={[
                styles.runtimeNotice,
                {
                  backgroundColor: theme.colors.surface1,
                  borderTopColor: theme.colors.border,
                },
              ]}
            >
              <Icon
                name="CircleAlert"
                size={14}
                color={theme.colors.statusDanger}
              />
              <Text
                selectable
                style={[styles.runtimeText, { color: theme.colors.foregroundMuted }]}
              >
                {runtimeError}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export function GenerativeUiMessage({
  agentId,
  item,
  theme,
}: PluginTimelineItemProps<MessageTimelineData>) {
  const settings = useSettings(generativeUiSettings);
  const defaultMaxHeight =
    settings.status === "ready"
      ? settings.values.defaultMaxHeight
      : DEFAULT_WIDGET_MAX_HEIGHT;

  return (
    <View style={styles.messageStack}>
      {item.data.segments.map((segment, index) =>
        segment.type === "markdown" ? (
          <Markdown key={`markdown-${index}`}>{segment.text}</Markdown>
        ) : (
          <WidgetCard
            key={segment.id}
            agentId={agentId}
            segment={segment}
            theme={theme}
            defaultMaxHeight={defaultMaxHeight}
          />
        ),
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  messageStack: {
    gap: 10,
  },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  headerText: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  iconButton: {
    width: 26,
    height: 26,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    fontSize: 13,
    fontWeight: "600",
  },
  subtitle: {
    fontSize: 11,
  },
  statusText: {
    fontSize: 12,
  },
  stateRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 14,
  },
  stateText: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  errorText: {
    fontSize: 12,
  },
  sourceContainer: {
    padding: 12,
    gap: 8,
  },
  sourceHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  sourceTitle: {
    fontSize: 12,
    fontWeight: "600",
  },
  copyButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  copyButtonText: {
    fontSize: 11,
    fontWeight: "500",
  },
  sourceScroll: {
    maxHeight: 360,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
  },
  sourceContent: {
    padding: 10,
  },
  sourceCode: {
    fontSize: 11,
    fontFamily: "Menlo",
  },
  runtimeNotice: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  runtimeText: {
    flex: 1,
    fontSize: 11,
  },
});

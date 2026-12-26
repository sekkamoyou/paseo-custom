import type { PluginComposerPillItemProps } from "@getpaseo/plugin/client";
import {
  useActionHandler,
  useAgent,
  useComposers,
  useRpc,
  useSettings,
  useSubscription,
  useTranslation,
} from "@getpaseo/plugin/client";
import { Icon, Shortcut, useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  DEFAULT_PROMPT_SUGGESTIONS_SETTINGS,
  promptSuggestionsSettings,
  suggestionDismissRpc,
  suggestionGetRpc,
  suggestionRegenerateRpc,
  suggestionWatchSubscription,
  type SuggestionState,
} from "../shared/contracts";
import { isSubagentAgent } from "../shared/suggestion-logic";
import { messages } from "./i18n";

function createIdleState(agentId: string): SuggestionState {
  return {
    agentId,
    status: "idle",
    suggestion: null,
    updatedAt: null,
    modelUsed: null,
    error: null,
    provider: null,
    providerLabel: null,
  };
}

export interface CreateSuggestionPillOptions {
  onOpenSettings: () => void;
}

export function createSuggestionPill({
  onOpenSettings,
}: CreateSuggestionPillOptions) {
  return function PromptSuggestionPill(props: PluginComposerPillItemProps) {
    const agent = useAgent(props.agentId);
    if (isSubagentAgent(agent)) {
      return null;
    }
    return (
      <PromptSuggestionPillContent
        {...props}
        onOpenSettings={onOpenSettings}
      />
    );
  };
}

function PromptSuggestionPillContent({
  agentId,
  theme,
  layout,
  onOpenSettings,
}: PluginComposerPillItemProps & { onOpenSettings: () => void }) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const settingsState = useSettings(promptSuggestionsSettings);
  const settings =
    settingsState.status === "ready"
      ? settingsState.values
      : DEFAULT_PROMPT_SUGGESTIONS_SETTINGS;

  const composers = useComposers({ agentId });
  const composer = composers[0] ?? null;

  const getSuggestion = useRpc(suggestionGetRpc);
  const dismissSuggestion = useRpc(suggestionDismissRpc);
  const regenerateSuggestionRpc = useRpc(suggestionRegenerateRpc);

  const [state, setState] = useState<SuggestionState>(() =>
    createIdleState(agentId),
  );
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setState(createIdleState(agentId));
    void getSuggestion({ agentId })
      .then((next) => {
        if (cancelled) {
          return;
        }
        setState((current) =>
          current.agentId === agentId &&
          current.status === "idle" &&
          current.updatedAt === null
            ? next
            : current,
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [agentId, getSuggestion]);

  useSubscription(suggestionWatchSubscription, { agentId }, (next) => {
    setState(next);
  });

  const activeState =
    state.agentId === agentId ? state : createIdleState(agentId);

  const acceptSuggestion = useCallback(() => {
    if (
      !settings.enabled ||
      !composer ||
      composer.prompt.trim().length > 0 ||
      activeState.status !== "ready" ||
      !activeState.suggestion
    ) {
      return false;
    }
    const suggestion = activeState.suggestion;
    composer.setPrompt(suggestion);
    void composer.focus().catch(() => {});
    setHovered(false);
    return true;
  }, [
    activeState.status,
    activeState.suggestion,
    composer,
    settings.enabled,
    setHovered,
  ]);

  useActionHandler("accept", () => {
    if (!acceptSuggestion()) {
      return { handled: false };
    }
    return;
  });

  const regenerateSuggestion = useCallback(async () => {
    try {
      const next = await regenerateSuggestionRpc({ agentId });
      if (next.agentId === agentId) {
        setState(next);
      }
      if (next.status === "ready" && next.suggestion) {
        toast.show(t("toast.regenerated"), {
          variant: "success",
          durationMs: 1600,
        });
      } else {
        toast.error(t("toast.noSuggestion"));
      }
    } catch {
      toast.error(t("toast.noSuggestion"));
    }
  }, [agentId, regenerateSuggestionRpc, t, toast]);

  useActionHandler("regenerate", regenerateSuggestion);

  if (!settings.enabled) {
    return null;
  }
  if (composer && composer.prompt.trim().length > 0) {
    return null;
  }
  if (activeState.status === "idle" || activeState.status === "error") {
    return null;
  }
  if (activeState.status === "loading" && !settings.showLoading) {
    return null;
  }

  const pillMaxWidth: "100%" | number = layout.compact ? "100%" : 420;

  if (activeState.status === "unconfigured") {
    const providerName =
      activeState.providerLabel?.trim() ||
      activeState.provider?.trim() ||
      "provider";
    const label = t("pill.configureProvider", { provider: providerName });
    return (
      <View
        style={[
          styles.pill,
          {
            maxWidth: pillMaxWidth,
            backgroundColor: hovered
              ? theme.colors.surface2
              : theme.colors.surface1,
            borderColor: hovered ? theme.colors.accent : theme.colors.border,
          },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={onOpenSettings}
          onHoverIn={() => setHovered(true)}
          onHoverOut={() => setHovered(false)}
          style={styles.main}
        >
          <Icon
            name="SlidersHorizontal"
            size={12}
            color={
              hovered ? theme.colors.accent : theme.colors.foregroundMuted
            }
          />
          <Text
            selectable={false}
            numberOfLines={1}
            style={[
              styles.text,
              {
                color: hovered
                  ? theme.colors.foreground
                  : theme.colors.foregroundMuted,
              },
            ]}
          >
            {label}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("pill.dismissLabel")}
          hitSlop={6}
          onPress={() => void dismissSuggestion({ agentId }).catch(() => {})}
          style={styles.dismiss}
        >
          <Icon name="X" size={11} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
    );
  }

  if (activeState.status === "loading") {
    return (
      <View
        style={[
          styles.pill,
          {
            maxWidth: pillMaxWidth,
            backgroundColor: theme.colors.surface1,
            borderColor: theme.colors.border,
          },
        ]}
      >
        <Icon name="Sparkles" size={12} color={theme.colors.foregroundMuted} />
        <Text
          selectable={false}
          numberOfLines={1}
          style={[styles.text, { color: theme.colors.foregroundMuted }]}
        >
          {t("pill.loading")}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("pill.cancelLabel")}
          hitSlop={6}
          onPress={() =>
            void dismissSuggestion({ agentId }).catch(() => {})
          }
          style={styles.dismiss}
        >
          <Icon name="X" size={11} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
    );
  }

  const suggestion = activeState.suggestion;
  if (!suggestion) {
    return null;
  }

  return (
    <View
      style={[
        styles.pill,
        {
          maxWidth: pillMaxWidth,
          backgroundColor: hovered
            ? theme.colors.surface2
            : theme.colors.surface1,
          borderColor: hovered ? theme.colors.accent : theme.colors.border,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("pill.acceptLabel")}
        onPress={() => {
          acceptSuggestion();
        }}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        style={styles.main}
      >
        <Icon
          name="CornerDownRight"
          size={12}
          color={hovered ? theme.colors.accent : theme.colors.foregroundMuted}
        />
        <Text
          selectable={false}
          numberOfLines={1}
          style={[
            styles.text,
            {
              color: hovered
                ? theme.colors.foreground
                : theme.colors.foregroundMuted,
            },
          ]}
        >
          {suggestion}
        </Text>
        <Shortcut action="accept" />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("pill.dismissLabel")}
        hitSlop={6}
        onPress={() => void dismissSuggestion({ agentId }).catch(() => {})}
        style={styles.dismiss}
      >
        <Icon name="X" size={11} color={theme.colors.foregroundMuted} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 28,
    paddingLeft: 10,
    paddingRight: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  main: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  text: {
    fontSize: 12,
    flexShrink: 1,
    minWidth: 0,
  },
  dismiss: {
    alignItems: "center",
    justifyContent: "center",
    width: 18,
    height: 18,
    borderRadius: 999,
  },
});

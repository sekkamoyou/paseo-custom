import type {
  PluginComposerItemProps,
  PluginComposerPillItemProps,
  PluginIconProps,
} from "@getpaseo/plugin/client";
import {
  useAgent,
  useComposer,
  useComposers,
  usePaseo,
  useRpc,
  useSettings,
  useTranslation,
} from "@getpaseo/plugin/client";
import { ComposerPill, Icon, Toggle, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import {
  generativeUiSettings,
  getSessionStateRpc,
  setSessionStateRpc,
} from "../shared/contracts";
import { isLightTheme } from "../shared/html-shell";
import { messages } from "./i18n";

function readMetadataEnabled(
  metadata: Readonly<Record<string, unknown>> | undefined,
): boolean | null {
  const value = metadata?.generativeUi;
  return typeof value === "boolean" ? value : null;
}

export function GenerativeUiStatusPill({
  agentId,
  theme,
}: PluginComposerPillItemProps) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const paseo = usePaseo();
  const agent = useAgent(agentId);
  const settings = useSettings(generativeUiSettings);
  const composers = useComposers({ agentId });
  const metadataEnabled = readMetadataEnabled(agent?.metadata);
  const getSessionState = useRpc(getSessionStateRpc);
  const setSessionState = useRpc(setSessionStateRpc);
  const [pending, setPending] = useState(false);
  const prevAgentIdRef = useRef<string | null>(null);
  const prevEnabledRef = useRef<boolean | null>(null);
  const pendingReloadRef = useRef(false);

  const query = useQuery({
    queryKey: ["generative-ui", "session-state", agentId, metadataEnabled],
    queryFn: () => getSessionState({ agentId, metadataEnabled }),
    staleTime: 5000,
    enabled: metadataEnabled === null,
  });

  const defaultEnabled =
    settings.status === "ready"
      ? settings.values.defaultEnabled
      : (query.data?.defaultEnabled ?? false);
  const enabled = metadataEnabled ?? query.data?.enabled ?? defaultEnabled;
  const isStateResolved =
    settings.status !== "loading" &&
    (metadataEnabled !== null || !query.isLoading);
  const chromaticColor = isLightTheme(theme) ? "#0284c7" : "#38bdf8";

  useEffect(() => {
    if (prevAgentIdRef.current !== agentId) {
      prevAgentIdRef.current = agentId;
      prevEnabledRef.current = isStateResolved ? enabled : null;
      pendingReloadRef.current = false;
      return;
    }
    if (!isStateResolved) {
      return;
    }
    if (prevEnabledRef.current === null) {
      prevEnabledRef.current = enabled;
      return;
    }
    if (prevEnabledRef.current !== null && prevEnabledRef.current !== enabled) {
      prevEnabledRef.current = enabled;
      pendingReloadRef.current = true;
    }
    if (
      pendingReloadRef.current &&
      agent &&
      agent.status !== "running" &&
      agent.status !== "initializing"
    ) {
      pendingReloadRef.current = false;
      void paseo.agents.ref(agentId).reload().catch(() => {});
    }
  }, [agentId, enabled, isStateResolved, agent, paseo]);

  const pillIcon = useCallback(
    ({ size }: PluginIconProps) => (
      <View style={{ opacity: enabled ? 1 : 0.45 }}>
        <Icon
          name="Sparkles"
          size={size}
          color={enabled ? chromaticColor : theme.colors.foregroundMuted}
        />
      </View>
    ),
    [enabled, chromaticColor, theme.colors.foregroundMuted],
  );

  const handleToggle = useCallback(async () => {
    if (pending) return;
    const next = !enabled;
    const composer = composers[0];
    setPending(true);
    try {
      if (composer) {
        await composer.setMetadata({ generativeUi: next });
      } else {
        await setSessionState({ agentId, enabled: next });
        await query.refetch();
      }
    } catch {
      toast.error(t("composer.toggleFailed"));
    } finally {
      setPending(false);
    }
  }, [pending, enabled, composers, agentId, setSessionState, query, toast, t]);

  return (
    <ComposerPill
      label={t("composer.pillLabel")}
      title={t(enabled ? "composer.statusOnA11y" : "composer.statusOffA11y")}
      icon={pillIcon}
      disabled={pending}
      onPress={handleToggle}
    />
  );
}

export function GenerativeUiComposerToggle({ theme }: PluginComposerItemProps) {
  const { t } = useTranslation(messages);
  const composer = useComposer();
  const settings = useSettings(generativeUiSettings);

  const defaultEnabled =
    settings.status === "ready" ? settings.values.defaultEnabled : false;
  const metadataEnabled = readMetadataEnabled(composer.agent.metadata);
  const enabled = metadataEnabled ?? defaultEnabled;
  const chromaticColor = isLightTheme(theme) ? "#0284c7" : "#38bdf8";

  const toggleIcon = useCallback(
    ({ size, color }: PluginIconProps) => (
      <Icon
        name="Sparkles"
        size={size}
        color={enabled ? chromaticColor : theme.colors.foregroundMuted || color}
      />
    ),
    [enabled, chromaticColor, theme.colors.foregroundMuted],
  );

  return (
    <Toggle
      title={t("composer.toggleTitle")}
      icon={toggleIcon}
      value={enabled}
      onValueChange={({ value }) => composer.setMetadata({ generativeUi: value })}
    />
  );
}

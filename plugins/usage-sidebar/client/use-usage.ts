import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useSettings, useTranslation } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import {
  DEFAULT_USAGE_SIDEBAR_SETTINGS,
  type UsageDisplayMode,
  type UsageReportsOutput,
  type UsageSidebarSettingsValues,
  type UsageTone,
  usageReportsRpc,
  usageSidebarSettings,
} from "../shared/contracts";
import {
  movePinnedKey,
  removePinnedLabelFromMap,
  setPinnedLabelInMap,
  togglePinKey,
} from "../shared/usage-logic";
import { messages } from "./i18n";

export const USAGE_REPORTS_QUERY_KEY = ["usage-sidebar", "reports"] as const;

function isLightHexOrRgb(color: string): boolean {
  const trimmed = color.trim();
  const hexMatch = trimmed.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  let r: number | null = null;
  let g: number | null = null;
  let b: number | null = null;
  if (hexMatch?.[1]) {
    const hex = hexMatch[1];
    if (hex.length === 3) {
      r = Number.parseInt(hex[0]! + hex[0]!, 16);
      g = Number.parseInt(hex[1]! + hex[1]!, 16);
      b = Number.parseInt(hex[2]! + hex[2]!, 16);
    } else {
      r = Number.parseInt(hex.slice(0, 2), 16);
      g = Number.parseInt(hex.slice(2, 4), 16);
      b = Number.parseInt(hex.slice(4, 6), 16);
    }
  } else {
    const rgbMatch = trimmed.match(
      /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i,
    );
    if (rgbMatch) {
      r = Number(rgbMatch[1]);
      g = Number(rgbMatch[2]);
      b = Number(rgbMatch[3]);
    }
  }
  if (r === null || g === null || b === null) {
    return false;
  }
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance >= 0.55;
}

export function resolveMeterColor(
  tone: UsageTone,
  theme: PluginTheme,
  displayMode: UsageDisplayMode,
): string {
  if (tone === "danger") {
    return theme.colors.statusDanger;
  }
  if (tone === "warning") {
    return theme.colors.statusWarning;
  }
  if (displayMode === "remaining") {
    return theme.colors.statusSuccess;
  }
  return isLightHexOrRgb(theme.colors.surface0) ? "#0284c7" : "#38bdf8";
}

export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export function useUsageSidebarSettings() {
  const state = useSettings(usageSidebarSettings);
  const toast = useToast();
  const { t } = useTranslation(messages);

  const values: UsageSidebarSettingsValues =
    state.status === "ready" ? state.values : DEFAULT_USAGE_SIDEBAR_SETTINGS;

  const update = useCallback(
    async (
      updater: (current: UsageSidebarSettingsValues) => UsageSidebarSettingsValues,
    ): Promise<boolean> => {
      if (state.status !== "ready") {
        toast.error(t("toast.loadingSettings"));
        return false;
      }
      const next = updater(state.values);
      const saved = await state.save(next, state.revision);
      if (!saved) {
        await state.reload();
        toast.error(t("toast.saveFailed"));
        return false;
      }
      return true;
    },
    [state, t, toast],
  );

  const togglePin = useCallback(
    (key: string) =>
      update((current) => {
        const wasPinned = current.pinnedKeys.includes(key);
        const pinnedKeys = togglePinKey(current.pinnedKeys, key);
        return {
          ...current,
          pinnedKeys,
          pinnedLabels: wasPinned
            ? removePinnedLabelFromMap(current.pinnedLabels, key)
            : current.pinnedLabels,
        };
      }),
    [update],
  );

  const setPinnedLabel = useCallback(
    (key: string, nextLabel: string | null, defaultLabel?: string) =>
      update((current) => ({
        ...current,
        pinnedLabels: setPinnedLabelInMap(
          current.pinnedLabels,
          key,
          nextLabel,
          defaultLabel,
        ),
      })),
    [update],
  );

  const movePin = useCallback(
    (key: string, direction: "up" | "down") =>
      update((current) => ({
        ...current,
        pinnedKeys: movePinnedKey(current.pinnedKeys, key, direction),
      })),
    [update],
  );

  const toggleHideEntry = useCallback(
    (entryId: string) =>
      update((current) => ({
        ...current,
        hiddenEntryIds: current.hiddenEntryIds.includes(entryId)
          ? current.hiddenEntryIds.filter((id) => id !== entryId)
          : [...current.hiddenEntryIds, entryId],
      })),
    [update],
  );

  const setDisplayMode = useCallback(
    (displayMode: UsageDisplayMode) =>
      update((current) => ({ ...current, displayMode })),
    [update],
  );

  const setShowPaceMarker = useCallback(
    (showPaceMarker: boolean) =>
      update((current) => ({ ...current, showPaceMarker })),
    [update],
  );

  const setShowResetCountdown = useCallback(
    (showResetCountdown: boolean) =>
      update((current) => ({ ...current, showResetCountdown })),
    [update],
  );

  const setShowCompanionWeekly = useCallback(
    (showCompanionWeekly: boolean) =>
      update((current) => ({ ...current, showCompanionWeekly })),
    [update],
  );

  const setCompactCollapsed = useCallback(
    (compactCollapsed: boolean) =>
      update((current) => ({ ...current, compactCollapsed })),
    [update],
  );

  const setRefreshIntervalSec = useCallback(
    (refreshIntervalSec: number) =>
      update((current) => ({
        ...current,
        refreshIntervalSec: Math.max(
          30,
          Math.min(600, Math.round(refreshIntervalSec)),
        ),
      })),
    [update],
  );

  const clearPins = useCallback(
    () =>
      update((current) => ({
        ...current,
        pinnedKeys: [],
        pinnedLabels: {},
      })),
    [update],
  );

  const unhideAll = useCallback(
    () => update((current) => ({ ...current, hiddenEntryIds: [] })),
    [update],
  );

  return {
    state,
    values,
    isReady: state.status === "ready",
    isSaving: state.saving,
    togglePin,
    setPinnedLabel,
    movePin,
    toggleHideEntry,
    setDisplayMode,
    setShowPaceMarker,
    setShowResetCountdown,
    setShowCompanionWeekly,
    setCompactCollapsed,
    setRefreshIntervalSec,
    clearPins,
    unhideAll,
  };
}

export function useUsageReports(refreshIntervalSec: number) {
  const fetchUsageReports = useRpc(usageReportsRpc);
  const queryClient = useQueryClient();
  const [isRefreshing, setIsRefreshing] = useState(false);

  const query = useQuery({
    queryKey: USAGE_REPORTS_QUERY_KEY,
    queryFn: () => fetchUsageReports({}),
    refetchInterval: refreshIntervalSec * 1000,
    staleTime: 15_000,
    retry: 2,
    refetchOnReconnect: true,
  });

  const manualRefresh = useCallback(async (): Promise<boolean> => {
    if (isRefreshing) {
      return false;
    }
    setIsRefreshing(true);
    try {
      const result = await fetchUsageReports({ forceRefresh: true });
      queryClient.setQueryData<UsageReportsOutput>(
        USAGE_REPORTS_QUERY_KEY,
        result,
      );
      return true;
    } catch {
      return false;
    } finally {
      setIsRefreshing(false);
    }
  }, [fetchUsageReports, isRefreshing, queryClient]);

  return {
    data: query.data,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
    isRefreshing,
    manualRefresh,
  };
}

import type { PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { useTranslation } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useMemo, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  buildProviderDisplayLabel,
  computeDisplayPct,
  computePaceMarkerPct,
  countEntriesBySource,
  expandCollapsedGroupMeters,
  findCompanionWeeklyWindow,
  formatLocalizedWindowShortLabel,
  formatResetCountdown,
  groupSidebarMetersByEntry,
  resolveEffectiveTone,
  resolvePinnedMeterLabel,
  selectSidebarMeters,
} from "../shared/usage-logic";
import { UsageModal } from "./dashboard-screen";
import { messages } from "./i18n";
import {
  resolveMeterColor,
  useNow,
  useUsageReports,
  useUsageSidebarSettings,
} from "./use-usage";

export function UsageSidebarFooterItem({
  theme,
  layout,
  openScreen,
  currentScreen,
  onOpenSettings,
}: PluginSidebarItemProps & { onOpenSettings?: () => void }) {
  const { t } = useTranslation(messages);
  const { values: settings, setCompactCollapsed } = useUsageSidebarSettings();
  const { data, isLoading, isError, isRefreshing, manualRefresh } =
    useUsageReports(settings.refreshIntervalSec);
  const nowMs = useNow(30_000);

  const [headerHovered, setHeaderHovered] = useState(false);
  const [collapseHovered, setCollapseHovered] = useState(false);
  const [refreshHovered, setRefreshHovered] = useState(false);
  const [hoveredMeterKey, setHoveredMeterKey] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const entries = data?.entries ?? [];
  const duplicateSourceCounts = useMemo(
    () => countEntriesBySource(entries),
    [entries],
  );
  const meters = useMemo(
    () => selectSidebarMeters(entries, settings),
    [entries, settings],
  );

  const isActive = currentScreen?.screenId === "usage-dashboard";
  const openUsageModal = () => setModalOpen(true);
  const isCollapsedSummary = settings.compactCollapsed && meters.length > 0;
  const collapsedGroups = isCollapsedSummary
    ? groupSidebarMetersByEntry(meters)
    : [];
  const windowPeriodLabels = {
    fiveHour: t("window.fiveHour"),
    weekly: t("window.weekly"),
    monthly: t("window.monthly"),
  };

  let body: ReactNode = null;
  if (!settings.compactCollapsed) {
    if (isLoading && !data) {
      body = (
        <Text
          selectable={false}
          style={[styles.fallbackLine, { color: theme.colors.foregroundMuted }]}
        >
          {t("sidebar.loading")}
        </Text>
      );
    } else if (isError && !data) {
      body = (
        <Text
          selectable={false}
          style={[styles.fallbackLine, { color: theme.colors.foregroundMuted }]}
        >
          {t("sidebar.error")}
        </Text>
      );
    } else if (meters.length === 0) {
      body = (
        <Text
          selectable={false}
          style={[styles.fallbackLine, { color: theme.colors.foregroundMuted }]}
        >
          {data?.error ? t("sidebar.error") : t("sidebar.empty")}
        </Text>
      );
    } else {
      body = (
        <View style={styles.meterList}>
          {meters.map((meter) => {
            const { key, entry, window: usageWindow } = meter;
            const pct = computeDisplayPct(usageWindow, settings.displayMode);
            const usedPct = computeDisplayPct(usageWindow, "used");
            const paceUsedPct = computePaceMarkerPct(
              usageWindow,
              "used",
              nowMs,
            );
            const tone = resolveEffectiveTone(usageWindow, usedPct, paceUsedPct);
            const color = resolveMeterColor(tone, theme, settings.displayMode);
            const companionWeekly = settings.showCompanionWeekly
              ? findCompanionWeeklyWindow(meter, meters)
              : null;
            const weeklyPct = companionWeekly
              ? computeDisplayPct(companionWeekly, settings.displayMode)
              : null;
            const weeklyUsedPct = companionWeekly
              ? computeDisplayPct(companionWeekly, "used")
              : null;
            const weeklyPaceUsedPct = companionWeekly
              ? computePaceMarkerPct(companionWeekly, "used", nowMs)
              : null;
            const weeklyTone = companionWeekly
              ? resolveEffectiveTone(
                  companionWeekly,
                  weeklyUsedPct,
                  weeklyPaceUsedPct,
                )
              : null;
            const weeklyColor = weeklyTone
              ? resolveMeterColor(weeklyTone, theme, settings.displayMode)
              : null;
            const weeklyPctText = companionWeekly
              ? weeklyPct === null
                ? "—"
                : `${Math.round(weeklyPct)}%`
              : null;
            const pacePct = settings.showPaceMarker
              ? computePaceMarkerPct(usageWindow, settings.displayMode, nowMs)
              : null;
            const countdown = settings.showResetCountdown
              ? formatResetCountdown(usageWindow.resetsAt, nowMs, {
                  d: t("reset.days"),
                  h: t("reset.hours"),
                  m: t("reset.minutes"),
                  soon: t("reset.soon"),
                })
              : null;
            const providerLabel = buildProviderDisplayLabel(
              entry,
              duplicateSourceCounts,
              entries
                .filter(
                  (candidate) =>
                    candidate.sourceId === entry.sourceId &&
                    candidate.id !== entry.id,
                )
                .map((candidate) => candidate.planLabel),
            );
            const defaultLabel = `${providerLabel} · ${formatLocalizedWindowShortLabel(
              usageWindow,
              windowPeriodLabels,
            )}`;
            const label = resolvePinnedMeterLabel(
              key,
              defaultLabel,
              settings.pinnedLabels,
            );
            const pctText = pct === null ? "—" : `${Math.round(pct)}%`;
            const fillWidth = `${pct ?? 0}%` as `${number}%`;
            const hovered = hoveredMeterKey === key;

            return (
              <Pressable
                key={key}
                accessibilityRole="button"
                accessibilityLabel={label}
                onPress={openUsageModal}
                onHoverIn={() => setHoveredMeterKey(key)}
                onHoverOut={() =>
                  setHoveredMeterKey((previous) =>
                    previous === key ? null : previous,
                  )
                }
                style={({ pressed }) => [
                  styles.meterRow,
                  {
                    backgroundColor:
                      hovered || pressed
                        ? theme.colors.surface1
                        : "transparent",
                  },
                ]}
              >
                <View style={styles.meterTop}>
                  <View style={styles.meterLabelRow}>
                    {entry.iconSvg ? (
                      <Icon
                        icon={{ svg: entry.iconSvg }}
                        size={12}
                        color={theme.colors.foregroundMuted}
                      />
                    ) : (
                      <Icon
                        name="Cpu"
                        size={12}
                        color={theme.colors.foregroundMuted}
                      />
                    )}
                    <Text
                      selectable={false}
                      numberOfLines={1}
                      style={[
                        styles.meterLabel,
                        { color: theme.colors.foreground },
                      ]}
                    >
                      {label}
                    </Text>
                    {countdown ? (
                      <Text
                        selectable={false}
                        numberOfLines={1}
                        style={[
                          styles.meterCountdown,
                          { color: theme.colors.foregroundMuted },
                        ]}
                      >
                        {countdown}
                      </Text>
                    ) : null}
                  </View>
                  <View style={styles.meterRight}>
                    <Text
                      selectable={false}
                      numberOfLines={1}
                      style={[styles.meterPct, { color }]}
                    >
                      {pctText}
                    </Text>
                    {companionWeekly && weeklyColor && weeklyPctText ? (
                      <Text
                        selectable={false}
                        numberOfLines={1}
                        style={[
                          styles.meterCompanion,
                          { color: theme.colors.foregroundMuted },
                        ]}
                      >
                        · {t("window.weeklyShort")}{" "}
                        <Text
                          style={[
                            styles.meterCompanionPct,
                            { color: weeklyColor },
                          ]}
                        >
                          {weeklyPctText}
                        </Text>
                      </Text>
                    ) : null}
                  </View>
                </View>
                <View
                  style={[
                    styles.barTrack,
                    { backgroundColor: theme.colors.surface2 },
                  ]}
                >
                  <View
                    style={[
                      styles.barFill,
                      { width: fillWidth, backgroundColor: color },
                    ]}
                  />
                  {pacePct !== null ? (
                    <View
                      pointerEvents="none"
                      style={[
                        styles.paceMarker,
                        {
                          left: `${pacePct}%` as `${number}%`,
                          backgroundColor: theme.colors.foreground,
                        },
                      ]}
                    />
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      );
    }
  }

  return (
    <View style={styles.root}>
      <View style={styles.headerRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("sidebar.openLabel")}
          onPress={openUsageModal}
          onHoverIn={() => setHeaderHovered(true)}
          onHoverOut={() => setHeaderHovered(false)}
          style={({ pressed }) => [
            styles.headerButton,
            {
              backgroundColor:
                headerHovered || pressed
                  ? theme.colors.surface1
                  : "transparent",
            },
          ]}
        >
          {isCollapsedSummary ? (
            <View style={styles.collapsedSummary}>
              {collapsedGroups.map((group) => {
                const groupMeters = expandCollapsedGroupMeters(
                  group,
                  meters,
                  settings.showCompanionWeekly,
                );
                return (
                  <View key={group.entry.id} style={styles.collapsedGroup}>
                    {group.entry.iconSvg ? (
                      <Icon
                        icon={{ svg: group.entry.iconSvg }}
                        size={12}
                        color={theme.colors.foregroundMuted}
                      />
                    ) : (
                      <Icon
                        name="Cpu"
                        size={12}
                        color={theme.colors.foregroundMuted}
                      />
                    )}
                    <Text
                      selectable={false}
                      numberOfLines={1}
                      style={[
                        styles.collapsedSummaryText,
                        { color: theme.colors.foregroundMuted },
                      ]}
                    >
                      {groupMeters.map((meter, index) => {
                        const usageWindow = meter.window;
                        const pct = computeDisplayPct(
                          usageWindow,
                          settings.displayMode,
                        );
                        const usedPct = computeDisplayPct(usageWindow, "used");
                        const paceUsedPct = computePaceMarkerPct(
                          usageWindow,
                          "used",
                          nowMs,
                        );
                        const tone = resolveEffectiveTone(
                          usageWindow,
                          usedPct,
                          paceUsedPct,
                        );
                        const color = resolveMeterColor(
                          tone,
                          theme,
                          settings.displayMode,
                        );
                        const pctText =
                          pct === null ? "—" : `${Math.round(pct)}%`;
                        return (
                          <Text key={meter.key}>
                            {index > 0 ? "·" : ""}
                            <Text style={[styles.collapsedPct, { color }]}>
                              {pctText}
                            </Text>
                          </Text>
                        );
                      })}
                    </Text>
                  </View>
                );
              })}
            </View>
          ) : (
            <>
              <Icon
                name="Gauge"
                size={14}
                color={
                  isActive
                    ? theme.colors.foreground
                    : theme.colors.foregroundMuted
                }
              />
              <Text
                selectable={false}
                style={[styles.headerTitle, { color: theme.colors.foreground }]}
              >
                {t("sidebar.title")}
              </Text>
            </>
          )}
        </Pressable>

        <View style={styles.headerActions}>
          {meters.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                settings.compactCollapsed
                  ? t("sidebar.expandLabel")
                  : t("sidebar.collapseLabel")
              }
              hitSlop={4}
              onPress={() =>
                void setCompactCollapsed(!settings.compactCollapsed)
              }
              onHoverIn={() => setCollapseHovered(true)}
              onHoverOut={() => setCollapseHovered(false)}
              style={({ pressed }) => [
                styles.iconButton,
                {
                  backgroundColor:
                    collapseHovered || pressed
                      ? theme.colors.surface2
                      : "transparent",
                },
              ]}
            >
              <Icon
                name={settings.compactCollapsed ? "ChevronDown" : "ChevronUp"}
                size={12}
                color={theme.colors.foregroundMuted}
              />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("sidebar.refreshLabel")}
            hitSlop={4}
            disabled={isRefreshing}
            onPress={() => void manualRefresh()}
            onHoverIn={() => setRefreshHovered(true)}
            onHoverOut={() => setRefreshHovered(false)}
            style={({ pressed }) => [
              styles.iconButton,
              {
                backgroundColor:
                  refreshHovered || pressed
                    ? theme.colors.surface2
                    : "transparent",
                opacity: isRefreshing ? 0.4 : 1,
              },
            ]}
          >
            <Icon
              name="RefreshCw"
              size={12}
              color={theme.colors.foregroundMuted}
            />
          </Pressable>
        </View>
      </View>

      {body}

      <UsageModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        theme={theme}
        layout={layout}
        openScreen={openScreen}
        onOpenSettings={onOpenSettings}
      />
    </View>
  );
}

export function createUsageSidebarFooterItem(openSettings: () => void) {
  return function UsageSidebarFooterItemWithSettings(
    props: PluginSidebarItemProps,
  ) {
    return (
      <UsageSidebarFooterItem {...props} onOpenSettings={openSettings} />
    );
  };
}

const styles = StyleSheet.create({
  root: {
    paddingHorizontal: 0,
    paddingVertical: 4,
    gap: 4,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  headerButton: {
    flex: 1,
    minWidth: 0,
    minHeight: 26,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  headerTitle: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "500",
    flexShrink: 1,
  },
  collapsedSummary: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    overflow: "hidden",
  },
  collapsedGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexShrink: 0,
  },
  collapsedSummaryText: {
    fontSize: 11.5,
    lineHeight: 16,
    fontVariant: ["tabular-nums"],
    flexShrink: 0,
  },
  collapsedPct: {
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  iconButton: {
    width: 22,
    height: 22,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  meterList: {
    gap: 2,
  },
  meterRow: {
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
    gap: 4,
  },
  meterTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  meterLabelRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  meterLabel: {
    fontSize: 11.5,
    flexShrink: 1,
    minWidth: 0,
  },
  meterRight: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  meterCountdown: {
    fontSize: 10,
    flexShrink: 0,
    fontVariant: ["tabular-nums"],
  },
  meterPct: {
    fontSize: 11,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  meterCompanion: {
    fontSize: 10,
    flexShrink: 0,
    fontVariant: ["tabular-nums"],
  },
  meterCompanionPct: {
    fontSize: 10.5,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  barTrack: {
    height: 4,
    borderRadius: 999,
    position: "relative",
    overflow: "visible",
  },
  barFill: {
    height: "100%",
    borderRadius: 999,
  },
  paceMarker: {
    position: "absolute",
    top: -1,
    bottom: -1,
    width: 2,
    borderRadius: 1,
    opacity: 0.7,
  },
  fallbackLine: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    fontSize: 11,
  },
});

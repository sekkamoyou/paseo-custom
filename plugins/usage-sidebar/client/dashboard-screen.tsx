import type { PluginTheme } from "@getpaseo/plugin";
import type {
  PluginHostProps,
  PluginOpenScreenInput,
  PluginScreenProps,
} from "@getpaseo/plugin/client";
import { useTranslation } from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type {
  UsageDisplayMode,
  UsageEntry,
  UsageSidebarSettingsValues,
} from "../shared/contracts";
import {
  buildProviderDisplayLabel,
  computeDisplayPct,
  computePaceMarkerPct,
  countEntriesBySource,
  formatLocalizedWindowShortLabel,
  formatPlanLabel,
  formatResetCountdown,
  resolveEffectiveTone,
  resolvePinnedMeterLabel,
  selectSidebarMeters,
} from "../shared/usage-logic";
import { messages } from "./i18n";
import {
  resolveMeterColor,
  useNow,
  useUsageReports,
  useUsageSidebarSettings,
} from "./use-usage";

type TranslateFn = ReturnType<
  typeof useTranslation<typeof messages.resources.en>
>["t"];

type PluginLayout = PluginHostProps["layout"];

function formatRelativeTime(iso: string | null, t: TranslateFn): string | null {
  if (!iso) {
    return null;
  }
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) {
    return null;
  }
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) {
    return t("time.justNow");
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return t("time.minutes", { count: diffMin });
  }
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) {
    return t("time.hours", { count: diffHour });
  }
  const diffDay = Math.floor(diffHour / 24);
  return t("time.days", { count: diffDay });
}

function formatResetClock(resetsAt: string | null): string | null {
  if (!resetsAt) {
    return null;
  }
  const date = new Date(resetsAt);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

function ActionButton({
  theme,
  icon,
  label,
  onPress,
  disabled,
}: {
  theme: PluginTheme;
  icon: string;
  label: string;
  onPress(): void;
  disabled?: boolean;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [
        styles.actionButton,
        {
          backgroundColor:
            hovered || pressed
              ? theme.colors.surface2
              : theme.colors.surface1,
          borderColor: theme.colors.border,
          opacity: disabled ? 0.45 : 1,
        },
      ]}
    >
      <Icon name={icon} size={13} color={theme.colors.foreground} />
      <Text
        selectable={false}
        style={[styles.actionButtonText, { color: theme.colors.foreground }]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function SmallIconButton({
  theme,
  icon,
  label,
  onPress,
  disabled,
  color,
}: {
  theme: PluginTheme;
  icon: string;
  label: string;
  onPress(): void;
  disabled?: boolean;
  color?: string;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [
        styles.smallIconButton,
        {
          backgroundColor:
            hovered || pressed ? theme.colors.surface2 : "transparent",
          opacity: disabled ? 0.3 : 1,
        },
      ]}
    >
      <Icon
        name={icon}
        size={13}
        color={color ?? theme.colors.foregroundMuted}
      />
    </Pressable>
  );
}

function DisplayModeToggle({
  theme,
  value,
  disabled,
  onChange,
  t,
}: {
  theme: PluginTheme;
  value: UsageDisplayMode;
  disabled: boolean;
  onChange(mode: UsageDisplayMode): void;
  t: TranslateFn;
}) {
  return (
    <View
      style={[
        styles.segmented,
        {
          backgroundColor: theme.colors.surface1,
          borderColor: theme.colors.border,
        },
      ]}
    >
      {(["used", "remaining"] as const).map((mode) => {
        const selected = value === mode;
        const label =
          mode === "used"
            ? t("dashboard.usedMode")
            : t("dashboard.remainingMode");
        return (
          <Pressable
            key={mode}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            disabled={disabled}
            onPress={() => {
              if (!selected) {
                onChange(mode);
              }
            }}
            style={({ pressed }) => [
              styles.segmentButton,
              {
                backgroundColor: selected
                  ? theme.colors.surface2
                  : pressed
                    ? theme.colors.surface1
                    : "transparent",
              },
            ]}
          >
            <Text
              selectable={false}
              style={[
                styles.segmentText,
                {
                  color: selected
                    ? theme.colors.foreground
                    : theme.colors.foregroundMuted,
                  fontWeight: selected ? "600" : "500",
                },
              ]}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function ProviderCard({
  entry,
  displayLabel,
  settings,
  theme,
  nowMs,
  isSaving,
  onTogglePin,
  onHide,
  t,
}: {
  entry: UsageEntry;
  displayLabel: string;
  settings: UsageSidebarSettingsValues;
  theme: PluginTheme;
  nowMs: number;
  isSaving: boolean;
  onTogglePin(key: string): void;
  onHide(): void;
  t: TranslateFn;
}) {
  const resetLabels = {
    d: t("reset.days"),
    h: t("reset.hours"),
    m: t("reset.minutes"),
    soon: t("reset.soon"),
  };
  const windowPeriodLabels = {
    fiveHour: t("window.fiveHour"),
    weekly: t("window.weekly"),
    monthly: t("window.monthly"),
  };
  const planLabel = formatPlanLabel(entry.planLabel);

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border },
      ]}
    >
      <View style={styles.providerHeader}>
        <View style={styles.providerHeaderMain}>
          {entry.iconSvg ? (
            <Icon
              icon={{ svg: entry.iconSvg }}
              size={18}
              color={theme.colors.foreground}
            />
          ) : (
            <Icon name="Cpu" size={18} color={theme.colors.foregroundMuted} />
          )}
          <Text
            selectable={false}
            numberOfLines={1}
            style={[styles.providerName, { color: theme.colors.foreground }]}
          >
            {entry.sourceLabel}
          </Text>
          {planLabel ? (
            <View
              style={[
                styles.planPill,
                { backgroundColor: theme.colors.surface2 },
              ]}
            >
              <Text
                selectable={false}
                numberOfLines={1}
                style={[
                  styles.planPillText,
                  { color: theme.colors.foregroundMuted },
                ]}
              >
                {planLabel}
              </Text>
            </View>
          ) : null}
          {entry.accountLabel ? (
            <Text
              selectable={false}
              numberOfLines={1}
              style={[
                styles.accountLabel,
                { color: theme.colors.foregroundMuted },
              ]}
            >
              {entry.accountLabel}
            </Text>
          ) : null}
        </View>
        <SmallIconButton
          theme={theme}
          icon="EyeOff"
          label={t("dashboard.hideLabel", { label: displayLabel })}
          disabled={isSaving}
          onPress={onHide}
        />
      </View>

      {entry.windows.map((usageWindow) => {
        const pct = computeDisplayPct(usageWindow, settings.displayMode);
        const usedPct = computeDisplayPct(usageWindow, "used");
        const paceUsedPct = computePaceMarkerPct(usageWindow, "used", nowMs);
        const tone = resolveEffectiveTone(usageWindow, usedPct, paceUsedPct);
        const color = resolveMeterColor(tone, theme, settings.displayMode);
        const pacePct = settings.showPaceMarker
          ? computePaceMarkerPct(usageWindow, settings.displayMode, nowMs)
          : null;
        const countdown = formatResetCountdown(
          usageWindow.resetsAt,
          nowMs,
          resetLabels,
        );
        const clock = formatResetClock(usageWindow.resetsAt);
        const resetText =
          countdown && clock
            ? t("dashboard.resetWithCountdown", {
                countdown,
                time: clock,
              })
            : clock
              ? t("dashboard.resetsAt", { time: clock })
              : countdown;
        const pinned = settings.pinnedKeys.includes(usageWindow.key);
        const localizedWindowLabel = formatLocalizedWindowShortLabel(
          usageWindow,
          windowPeriodLabels,
        );
        const windowLabel = `${displayLabel} · ${localizedWindowLabel}`;

        return (
          <View key={usageWindow.key} style={styles.windowBlock}>
            <View style={styles.windowTopRow}>
              <View style={styles.windowLeft}>
                <Text
                  selectable={false}
                  style={[
                    styles.windowLabel,
                    { color: theme.colors.foreground },
                  ]}
                >
                  {localizedWindowLabel}
                </Text>
                {resetText ? (
                  <Text
                    selectable={false}
                    style={[
                      styles.windowReset,
                      { color: theme.colors.foregroundMuted },
                    ]}
                  >
                    {resetText}
                  </Text>
                ) : null}
              </View>
              <View style={styles.windowRight}>
                <Text
                  selectable={false}
                  style={[styles.windowPct, { color }]}
                >
                  {pct === null ? "—" : `${Math.round(pct)}%`}
                </Text>
                <SmallIconButton
                  theme={theme}
                  icon="Pin"
                  label={
                    pinned
                      ? t("dashboard.unpinLabel", { label: windowLabel })
                      : t("dashboard.pinLabel", { label: windowLabel })
                  }
                  disabled={isSaving}
                  color={
                    pinned ? theme.colors.accent : theme.colors.foregroundMuted
                  }
                  onPress={() => onTogglePin(usageWindow.key)}
                />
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
                  {
                    width: `${pct ?? 0}%` as `${number}%`,
                    backgroundColor: color,
                  },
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
            {pacePct !== null ? (
              <Text
                selectable={false}
                style={[
                  styles.paceHint,
                  { color: theme.colors.foregroundMuted },
                ]}
              >
                {t("dashboard.paceLegend", { pct: Math.round(pacePct) })}
              </Text>
            ) : null}
          </View>
        );
      })}

      {entry.balances.length > 0 || entry.details.length > 0 ? (
        <View style={styles.pillWrap}>
          {entry.balances.map((balance) =>
            balance.formatted ? (
              <View
                key={`balance-${balance.id}`}
                style={[
                  styles.infoPill,
                  {
                    borderColor: theme.colors.border,
                    backgroundColor: theme.colors.surface0,
                  },
                ]}
              >
                <Text
                  selectable={false}
                  style={[
                    styles.infoPillLabel,
                    { color: theme.colors.foregroundMuted },
                  ]}
                >
                  {balance.label}
                </Text>
                <Text
                  selectable={false}
                  style={[
                    styles.infoPillValue,
                    { color: theme.colors.foreground },
                  ]}
                >
                  {balance.formatted}
                </Text>
              </View>
            ) : null,
          )}
          {entry.details.map((detail) => (
            <View
              key={`detail-${detail.id}`}
              style={[
                styles.infoPill,
                {
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surface0,
                },
              ]}
            >
              <Text
                selectable={false}
                style={[
                  styles.infoPillLabel,
                  { color: theme.colors.foregroundMuted },
                ]}
              >
                {detail.label}
              </Text>
              <Text
                selectable={false}
                style={[
                  styles.infoPillValue,
                  { color: theme.colors.foreground },
                ]}
              >
                {detail.value}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function OtherSection({
  entries,
  hiddenEntryIds,
  theme,
  isSaving,
  getDisplayLabel,
  onToggleHide,
  t,
}: {
  entries: readonly UsageEntry[];
  hiddenEntryIds: ReadonlySet<string>;
  theme: PluginTheme;
  isSaving: boolean;
  getDisplayLabel(entry: UsageEntry): string;
  onToggleHide(entryId: string): void;
  t: TranslateFn;
}) {
  const [expanded, setExpanded] = useState(false);
  const [hovered, setHovered] = useState(false);

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((previous) => !previous)}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        style={({ pressed }) => [
          styles.otherHeader,
          {
            backgroundColor:
              hovered || pressed ? theme.colors.surface2 : "transparent",
          },
        ]}
      >
        <Icon
          name={expanded ? "ChevronDown" : "ChevronRight"}
          size={14}
          color={theme.colors.foregroundMuted}
        />
        <Text
          selectable={false}
          style={[styles.sectionLabel, { color: theme.colors.foreground }]}
        >
          {t("dashboard.otherSection")}
        </Text>
        <View
          style={[
            styles.countBadge,
            { backgroundColor: theme.colors.surface2 },
          ]}
        >
          <Text
            selectable={false}
            style={[styles.countText, { color: theme.colors.foregroundMuted }]}
          >
            {entries.length}
          </Text>
        </View>
      </Pressable>

      {expanded ? (
        <View style={styles.otherList}>
          {entries.map((entry) => {
            const hidden = hiddenEntryIds.has(entry.id);
            const label = getDisplayLabel(entry);
            const planLabel = formatPlanLabel(entry.planLabel);
            const statusLabel =
              entry.status === "error"
                ? t("dashboard.statusError")
                : t("dashboard.statusUnavailable");
            return (
              <View
                key={entry.id}
                style={[styles.otherRow, { borderTopColor: theme.colors.border }]}
              >
                <View style={styles.otherRowMain}>
                  <View style={styles.otherRowTitleRow}>
                    {entry.iconSvg ? (
                      <Icon
                        icon={{ svg: entry.iconSvg }}
                        size={14}
                        color={theme.colors.foregroundMuted}
                      />
                    ) : (
                      <Icon
                        name="Cpu"
                        size={14}
                        color={theme.colors.foregroundMuted}
                      />
                    )}
                    <Text
                      selectable={false}
                      numberOfLines={1}
                      style={[
                        styles.otherRowTitle,
                        { color: theme.colors.foreground },
                      ]}
                    >
                      {label}
                    </Text>
                    {planLabel ? (
                      <Text
                        selectable={false}
                        numberOfLines={1}
                        style={[
                          styles.otherPlan,
                          { color: theme.colors.foregroundMuted },
                        ]}
                      >
                        {planLabel}
                      </Text>
                    ) : null}
                    {!hidden && entry.status !== "available" ? (
                      <Text
                        selectable={false}
                        style={[
                          styles.otherStatus,
                          {
                            color:
                              entry.status === "error"
                                ? theme.colors.statusDanger
                                : theme.colors.statusWarning,
                          },
                        ]}
                      >
                        {statusLabel}
                      </Text>
                    ) : null}
                  </View>
                  {entry.accountLabel ? (
                    <Text
                      selectable={false}
                      numberOfLines={1}
                      style={[
                        styles.otherAccount,
                        { color: theme.colors.foregroundMuted },
                      ]}
                    >
                      {entry.accountLabel}
                    </Text>
                  ) : null}
                  {entry.status !== "available" ? (
                    <Text
                      selectable={false}
                      style={[
                        styles.otherError,
                        { color: theme.colors.foregroundMuted },
                      ]}
                    >
                      {entry.errorMessage ?? t("dashboard.noErrorDetail")}
                    </Text>
                  ) : null}
                </View>
                {hidden ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("dashboard.unhideLabel", { label })}
                    disabled={isSaving}
                    onPress={() => onToggleHide(entry.id)}
                    style={({ pressed }) => [
                      styles.showButton,
                      {
                        backgroundColor: pressed
                          ? theme.colors.surface2
                          : theme.colors.surface0,
                        borderColor: theme.colors.border,
                      },
                    ]}
                  >
                    <Icon
                      name="Eye"
                      size={13}
                      color={theme.colors.foreground}
                    />
                    <Text
                      selectable={false}
                      style={[
                        styles.showButtonText,
                        { color: theme.colors.foreground },
                      ]}
                    >
                      {t("dashboard.show")}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

export function UsageOverviewContent({
  theme,
  settings,
  entries,
  isLoading,
  errorText,
  nowMs,
  isSaving,
  onTogglePin,
  onMovePin,
  onToggleHide,
  onClearPins,
  onSetPinnedLabel,
  t,
}: {
  theme: PluginTheme;
  settings: UsageSidebarSettingsValues;
  entries: readonly UsageEntry[];
  isLoading: boolean;
  errorText: string | null;
  nowMs: number;
  isSaving: boolean;
  onTogglePin(key: string): void;
  onMovePin(key: string, direction: "up" | "down"): void;
  onToggleHide(entryId: string): void;
  onClearPins(): void;
  onSetPinnedLabel(
    key: string,
    nextLabel: string | null,
    defaultLabel?: string,
  ): Promise<boolean>;
  t: TranslateFn;
}) {
  const duplicateSourceCounts = useMemo(
    () => countEntriesBySource(entries),
    [entries],
  );
  const hiddenEntryIds = useMemo(
    () => new Set(settings.hiddenEntryIds),
    [settings.hiddenEntryIds],
  );
  const availableEntries = useMemo(
    () =>
      entries.filter(
        (entry) => entry.status === "available" && !hiddenEntryIds.has(entry.id),
      ),
    [entries, hiddenEntryIds],
  );
  const otherEntries = useMemo(
    () =>
      entries.filter(
        (entry) => hiddenEntryIds.has(entry.id) || entry.status !== "available",
      ),
    [entries, hiddenEntryIds],
  );
  const pinnedMeters = useMemo(
    () => selectSidebarMeters(entries, settings),
    [entries, settings],
  );

  const [editingPinKey, setEditingPinKey] = useState<string | null>(null);
  const [editNonce, setEditNonce] = useState(0);
  const draftRef = useRef("");

  useEffect(() => {
    if (
      editingPinKey !== null &&
      !settings.pinnedKeys.includes(editingPinKey)
    ) {
      setEditingPinKey(null);
    }
  }, [editingPinKey, settings.pinnedKeys]);

  const windowPeriodLabels = {
    fiveHour: t("window.fiveHour"),
    weekly: t("window.weekly"),
    monthly: t("window.monthly"),
  };

  const getDisplayLabel = (entry: UsageEntry) =>
    buildProviderDisplayLabel(
      entry,
      duplicateSourceCounts,
      entries
        .filter(
          (candidate) =>
            candidate.sourceId === entry.sourceId && candidate.id !== entry.id,
        )
        .map((candidate) => candidate.planLabel),
    );

  const commitRename = async (key: string, defaultLabel: string) => {
    const saved = await onSetPinnedLabel(key, draftRef.current, defaultLabel);
    if (saved) {
      setEditingPinKey((current) => (current === key ? null : current));
    }
  };

  const resetRename = async (key: string, defaultLabel: string) => {
    const saved = await onSetPinnedLabel(key, null, defaultLabel);
    if (saved) {
      setEditingPinKey((current) => (current === key ? null : current));
    }
  };

  return (
    <View style={styles.overviewContent}>
      {isLoading && entries.length === 0 ? (
        <Text
          selectable={false}
          style={[styles.mutedText, { color: theme.colors.foregroundMuted }]}
        >
          {t("dashboard.loading")}
        </Text>
      ) : null}

      {errorText ? (
        <View
          style={[
            styles.errorCard,
            {
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.statusDanger,
            },
          ]}
        >
          <Text
            selectable={false}
            style={[styles.errorText, { color: theme.colors.statusDanger }]}
          >
            {t("dashboard.error", { message: errorText })}
          </Text>
        </View>
      ) : null}

      {settings.pinnedKeys.length > 0 ? (
        <View
          style={[
            styles.card,
            {
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.border,
            },
          ]}
        >
          <View style={styles.cardHeaderRow}>
            <Text
              selectable={false}
              style={[
                styles.sectionLabel,
                { color: theme.colors.foregroundMuted },
              ]}
            >
              {t("dashboard.pinnedSection")}
            </Text>
            <Pressable
              accessibilityRole="button"
              disabled={isSaving}
              onPress={onClearPins}
              style={({ pressed }) => [
                styles.textButton,
                {
                  backgroundColor: pressed
                    ? theme.colors.surface2
                    : theme.colors.surface2,
                  opacity: isSaving ? 0.5 : 1,
                },
              ]}
            >
              <Text
                selectable={false}
                style={[
                  styles.textButtonLabel,
                  { color: theme.colors.foreground },
                ]}
              >
                {t("dashboard.resetToAuto")}
              </Text>
            </Pressable>
          </View>

          {pinnedMeters.length === 0 ? (
            <Text
              selectable={false}
              style={[styles.mutedText, { color: theme.colors.foregroundMuted }]}
            >
              {t("dashboard.pinnedMissing")}
            </Text>
          ) : (
            pinnedMeters.map((meter, index) => {
              const { key, entry, window: usageWindow } = meter;
              const pct = computeDisplayPct(usageWindow, settings.displayMode);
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
              const providerLabel = getDisplayLabel(entry);
              const defaultLabel = `${providerLabel} · ${formatLocalizedWindowShortLabel(
                usageWindow,
                windowPeriodLabels,
              )}`;
              const customLabel =
                settings.pinnedLabels[key]?.trim() || null;
              const displayLabel = resolvePinnedMeterLabel(
                key,
                defaultLabel,
                settings.pinnedLabels,
              );
              const isEditing = editingPinKey === key;

              if (isEditing) {
                return (
                  <View key={key} style={styles.pinnedRow}>
                    <TextInput
                      key={`pin-rename-${key}-${editNonce}`}
                      defaultValue={customLabel ?? defaultLabel}
                      placeholder={defaultLabel}
                      placeholderTextColor={theme.colors.foregroundMuted}
                      maxLength={60}
                      autoFocus
                      returnKeyType="done"
                      onChangeText={(text) => {
                        draftRef.current = text;
                      }}
                      onSubmitEditing={() => void commitRename(key, defaultLabel)}
                      style={[
                        styles.pinnedRenameInput,
                        {
                          color: theme.colors.foreground,
                          backgroundColor: theme.colors.surface0,
                          borderColor: theme.colors.border,
                        },
                      ]}
                    />
                    <View style={styles.pinnedActions}>
                      <SmallIconButton
                        theme={theme}
                        icon="Check"
                        label={t("dashboard.saveRenameLabel")}
                        color={theme.colors.foreground}
                        disabled={isSaving}
                        onPress={() => void commitRename(key, defaultLabel)}
                      />
                      {customLabel ? (
                        <SmallIconButton
                          theme={theme}
                          icon="RotateCcw"
                          label={t("dashboard.resetRenameLabel")}
                          disabled={isSaving}
                          onPress={() => void resetRename(key, defaultLabel)}
                        />
                      ) : null}
                      <SmallIconButton
                        theme={theme}
                        icon="X"
                        label={t("dashboard.cancelRenameLabel")}
                        onPress={() => setEditingPinKey(null)}
                      />
                    </View>
                  </View>
                );
              }

              return (
                <View key={key} style={styles.pinnedRow}>
                  <View style={styles.pinnedMain}>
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
                        styles.pinnedLabel,
                        { color: theme.colors.foreground },
                      ]}
                    >
                      {displayLabel}
                    </Text>
                    <Text
                      selectable={false}
                      style={[styles.pinnedPct, { color }]}
                    >
                      {pct === null ? "—" : `${Math.round(pct)}%`}
                    </Text>
                  </View>
                  <View style={styles.pinnedActions}>
                    <SmallIconButton
                      theme={theme}
                      icon="Pencil"
                      label={t("dashboard.renamePinLabel", {
                        label: displayLabel,
                      })}
                      disabled={isSaving}
                      onPress={() => {
                        draftRef.current = customLabel ?? defaultLabel;
                        setEditNonce((nonce) => nonce + 1);
                        setEditingPinKey(key);
                      }}
                    />
                    <SmallIconButton
                      theme={theme}
                      icon="ChevronUp"
                      label={t("dashboard.moveUpLabel", { label: displayLabel })}
                      disabled={isSaving || index === 0}
                      onPress={() => onMovePin(key, "up")}
                    />
                    <SmallIconButton
                      theme={theme}
                      icon="ChevronDown"
                      label={t("dashboard.moveDownLabel", {
                        label: displayLabel,
                      })}
                      disabled={isSaving || index === pinnedMeters.length - 1}
                      onPress={() => onMovePin(key, "down")}
                    />
                    <SmallIconButton
                      theme={theme}
                      icon="PinOff"
                      label={t("dashboard.unpinLabel", { label: displayLabel })}
                      disabled={isSaving}
                      onPress={() => onTogglePin(key)}
                    />
                  </View>
                </View>
              );
            })
          )}
        </View>
      ) : null}

      {availableEntries.map((entry) => (
        <ProviderCard
          key={entry.id}
          entry={entry}
          displayLabel={getDisplayLabel(entry)}
          settings={settings}
          theme={theme}
          nowMs={nowMs}
          isSaving={isSaving}
          onTogglePin={onTogglePin}
          onHide={() => onToggleHide(entry.id)}
          t={t}
        />
      ))}

      {!isLoading && entries.length === 0 && !errorText ? (
        <Text
          selectable={false}
          style={[styles.mutedText, { color: theme.colors.foregroundMuted }]}
        >
          {t("dashboard.empty")}
        </Text>
      ) : null}

      {otherEntries.length > 0 ? (
        <OtherSection
          entries={otherEntries}
          hiddenEntryIds={hiddenEntryIds}
          theme={theme}
          isSaving={isSaving}
          getDisplayLabel={getDisplayLabel}
          onToggleHide={onToggleHide}
          t={t}
        />
      ) : null}
    </View>
  );
}

function UsageModalBody({
  theme,
  layout,
  openScreen,
  onOpenSettings,
  onClose,
}: {
  theme: PluginTheme;
  layout: PluginLayout;
  openScreen(input: PluginOpenScreenInput): void;
  onOpenSettings?: () => void;
  onClose(): void;
}) {
  const { t } = useTranslation(messages);
  const {
    values: settings,
    isSaving,
    togglePin,
    movePin,
    toggleHideEntry,
    setDisplayMode,
    clearPins,
    setPinnedLabel,
  } = useUsageSidebarSettings();
  const { data, isLoading, isError, error, isRefreshing, manualRefresh } =
    useUsageReports(settings.refreshIntervalSec);
  const nowMs = useNow(30_000);

  const entries = data?.entries ?? [];
  const relativeFetched = formatRelativeTime(data?.fetchedAt ?? null, t);
  const fetchedLabel = relativeFetched
    ? t("dashboard.lastFetched", { time: relativeFetched })
    : t("dashboard.neverFetched");
  const errorText =
    data?.error ?? (isError && error instanceof Error ? error.message : null);

  return (
    <Modal.Content
      contentContainerStyle={[
        styles.modalContent,
        { padding: layout.compact ? 16 : 20 },
      ]}
    >
      <View style={styles.modalToolbar}>
        <Text
          selectable={false}
          style={[styles.modalFetched, { color: theme.colors.foregroundMuted }]}
        >
          {fetchedLabel}
        </Text>
        <DisplayModeToggle
          theme={theme}
          value={settings.displayMode}
          disabled={isSaving}
          onChange={(mode) => void setDisplayMode(mode)}
          t={t}
        />
        <ActionButton
          theme={theme}
          icon="RefreshCw"
          label={t("dashboard.refresh")}
          disabled={isRefreshing}
          onPress={() => void manualRefresh()}
        />
        {onOpenSettings ? (
          <ActionButton
            theme={theme}
            icon="Settings"
            label={t("dashboard.settings")}
            onPress={() => {
              onClose();
              onOpenSettings();
            }}
          />
        ) : null}
        <SmallIconButton
          theme={theme}
          icon="Maximize2"
          label={t("modal.expandLabel")}
          onPress={() => {
            onClose();
            openScreen({ screenId: "usage-dashboard" });
          }}
        />
      </View>
      <UsageOverviewContent
        theme={theme}
        settings={settings}
        entries={entries}
        isLoading={isLoading}
        errorText={errorText}
        nowMs={nowMs}
        isSaving={isSaving}
        onTogglePin={(key) => void togglePin(key)}
        onMovePin={(key, direction) => void movePin(key, direction)}
        onToggleHide={(entryId) => void toggleHideEntry(entryId)}
        onClearPins={() => void clearPins()}
        onSetPinnedLabel={setPinnedLabel}
        t={t}
      />
    </Modal.Content>
  );
}

export function UsageModal({
  open,
  onOpenChange,
  theme,
  layout,
  openScreen,
  onOpenSettings,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  theme: PluginTheme;
  layout: PluginLayout;
  openScreen(input: PluginOpenScreenInput): void;
  onOpenSettings?: () => void;
}) {
  const { t } = useTranslation(messages);
  return (
    <Modal
      title={t("dashboard.title")}
      icon={<Icon name="Gauge" size={16} color={theme.colors.foreground} />}
      open={open}
      onOpenChange={onOpenChange}
    >
      {open ? (
        <UsageModalBody
          theme={theme}
          layout={layout}
          openScreen={openScreen}
          onOpenSettings={onOpenSettings}
          onClose={() => onOpenChange(false)}
        />
      ) : null}
    </Modal>
  );
}

export function UsageDashboardScreen({
  theme,
  layout,
  onOpenSettings,
}: PluginScreenProps & { onOpenSettings?: () => void }) {
  const { t } = useTranslation(messages);
  const {
    values: settings,
    isSaving,
    togglePin,
    movePin,
    toggleHideEntry,
    setDisplayMode,
    clearPins,
    setPinnedLabel,
  } = useUsageSidebarSettings();
  const { data, isLoading, isError, error, isRefreshing, manualRefresh } =
    useUsageReports(settings.refreshIntervalSec);
  const nowMs = useNow(30_000);

  const entries = data?.entries ?? [];
  const relativeFetched = formatRelativeTime(data?.fetchedAt ?? null, t);
  const fetchedLabel = relativeFetched
    ? t("dashboard.lastFetched", { time: relativeFetched })
    : t("dashboard.neverFetched");
  const errorText =
    data?.error ?? (isError && error instanceof Error ? error.message : null);

  const topBar = (
    <View
      style={[
        styles.topBar,
        {
          borderBottomColor: theme.colors.border,
          flexDirection: layout.compact ? "column" : "row",
          alignItems: layout.compact ? "stretch" : "center",
        },
      ]}
    >
      <View style={styles.titleBlock}>
        <Text
          selectable={false}
          style={[styles.screenTitle, { color: theme.colors.foreground }]}
        >
          {t("dashboard.title")}
        </Text>
        <Text
          selectable={false}
          style={[styles.subtitle, { color: theme.colors.foregroundMuted }]}
        >
          {fetchedLabel}
        </Text>
      </View>

      <View style={styles.topActions}>
        <DisplayModeToggle
          theme={theme}
          value={settings.displayMode}
          disabled={isSaving}
          onChange={(mode) => void setDisplayMode(mode)}
          t={t}
        />
        <ActionButton
          theme={theme}
          icon="RefreshCw"
          label={t("dashboard.refresh")}
          disabled={isRefreshing}
          onPress={() => void manualRefresh()}
        />
        {onOpenSettings ? (
          <ActionButton
            theme={theme}
            icon="Settings"
            label={t("dashboard.settings")}
            onPress={onOpenSettings}
          />
        ) : null}
      </View>
    </View>
  );

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: theme.colors.surface0 }]}
      contentContainerStyle={[
        styles.content,
        { padding: layout.compact ? 16 : 24 },
      ]}
    >
      {topBar}
      <UsageOverviewContent
        theme={theme}
        settings={settings}
        entries={entries}
        isLoading={isLoading}
        errorText={errorText}
        nowMs={nowMs}
        isSaving={isSaving}
        onTogglePin={(key) => void togglePin(key)}
        onMovePin={(key, direction) => void movePin(key, direction)}
        onToggleHide={(entryId) => void toggleHideEntry(entryId)}
        onClearPins={() => void clearPins()}
        onSetPinnedLabel={setPinnedLabel}
        t={t}
      />
    </ScrollView>
  );
}

export function createUsageDashboardScreen(openSettings: () => void) {
  return function UsageDashboardScreenWithSettings(props: PluginScreenProps) {
    return <UsageDashboardScreen {...props} onOpenSettings={openSettings} />;
  };
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  content: {
    gap: 16,
    maxWidth: 820,
  },
  overviewContent: {
    gap: 12,
  },
  topBar: {
    gap: 10,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  titleBlock: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  screenTitle: {
    fontSize: 18,
    fontWeight: "700",
  },
  subtitle: {
    fontSize: 11.5,
  },
  topActions: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  segmented: {
    flexDirection: "row",
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 2,
    gap: 2,
  },
  segmentButton: {
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  segmentText: {
    fontSize: 12,
  },
  actionButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  actionButtonText: {
    fontSize: 12,
    fontWeight: "500",
  },
  card: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 10,
  },
  cardHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: "600",
  },
  textButton: {
    borderRadius: 6,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  textButtonLabel: {
    fontSize: 11.5,
    fontWeight: "500",
  },
  mutedText: {
    fontSize: 12,
  },
  errorCard: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
  },
  errorText: {
    fontSize: 12,
    fontWeight: "500",
  },
  pinnedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  pinnedMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  pinnedLabel: {
    flex: 1,
    fontSize: 12,
  },
  pinnedPct: {
    fontSize: 12,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  pinnedActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  pinnedRenameInput: {
    flex: 1,
    minWidth: 0,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
    fontSize: 12,
  },
  smallIconButton: {
    width: 24,
    height: 24,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  providerHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  providerHeaderMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
  },
  providerName: {
    fontSize: 14,
    fontWeight: "600",
    flexShrink: 1,
  },
  planPill: {
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
    maxWidth: 220,
  },
  planPillText: {
    fontSize: 10.5,
    fontWeight: "500",
  },
  accountLabel: {
    fontSize: 11.5,
    flexShrink: 1,
  },
  windowBlock: {
    gap: 5,
  },
  windowTopRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  windowLeft: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  windowLabel: {
    fontSize: 12.5,
    fontWeight: "500",
  },
  windowReset: {
    fontSize: 10.5,
    fontVariant: ["tabular-nums"],
  },
  windowRight: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  windowPct: {
    fontSize: 13,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  barTrack: {
    height: 6,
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
  paceHint: {
    fontSize: 10,
    fontVariant: ["tabular-nums"],
  },
  pillWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  infoPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  infoPillLabel: {
    fontSize: 10.5,
  },
  infoPillValue: {
    fontSize: 11,
    fontWeight: "600",
  },
  otherHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 6,
    paddingVertical: 2,
  },
  countBadge: {
    borderRadius: 999,
    paddingHorizontal: 5,
    paddingVertical: 1,
    minWidth: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  countText: {
    fontSize: 10,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  otherList: {
    gap: 0,
  },
  otherRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingTop: 10,
    marginTop: 2,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  otherRowMain: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  otherRowTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    flexWrap: "wrap",
  },
  otherRowTitle: {
    fontSize: 12,
    fontWeight: "600",
    flexShrink: 1,
  },
  otherPlan: {
    fontSize: 10.5,
  },
  otherStatus: {
    fontSize: 10,
    fontWeight: "600",
  },
  otherAccount: {
    fontSize: 10.5,
  },
  otherError: {
    fontSize: 10.5,
  },
  showButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  showButtonText: {
    fontSize: 11,
    fontWeight: "500",
  },
  modalContent: {
    gap: 12,
  },
  modalToolbar: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  modalFetched: {
    fontSize: 11.5,
  },
});

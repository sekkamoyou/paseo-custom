import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useTranslation } from "@getpaseo/plugin/client";
import {
  Loading,
  ScrollView,
  SettingsAction,
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { StyleSheet } from "react-native";
import type { UsageDisplayMode } from "../shared/contracts";
import { messages } from "./i18n";
import { useUsageSidebarSettings } from "./use-usage";

const DISPLAY_MODE_OPTIONS: readonly UsageDisplayMode[] = ["used", "remaining"];
const REFRESH_INTERVAL_OPTIONS = [30, 60, 120, 300] as const;

export function UsageSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const { t } = useTranslation(messages);
  const {
    state,
    values,
    setDisplayMode,
    setShowPaceMarker,
    setShowResetCountdown,
    setShowCompanionWeekly,
    setRefreshIntervalSec,
    clearPins,
    unhideAll,
  } = useUsageSidebarSettings();

  if (state.status === "loading") {
    return <Loading />;
  }

  const canEdit = state.status === "ready" && !state.saving;

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: theme.colors.surface0 }]}
      contentContainerStyle={[
        styles.content,
        { padding: layout.compact ? 16 : 24 },
      ]}
      keyboardShouldPersistTaps="handled"
    >
      <SettingsSection title={t("settings.displayTitle")}>
        <SettingsCard>
          <SettingsSelect<UsageDisplayMode>
            label={t("settings.displayModeLabel")}
            hint={t("settings.displayModeHint")}
            value={values.displayMode}
            options={DISPLAY_MODE_OPTIONS.map((mode) => ({
              label:
                mode === "used"
                  ? t("settings.displayModeUsed")
                  : t("settings.displayModeRemaining"),
              value: mode,
            }))}
            disabled={!canEdit}
            onValueChange={(next) => {
              if (next !== values.displayMode) {
                void setDisplayMode(next);
              }
            }}
          />
          <SettingsSwitch
            label={t("settings.showPaceMarkerLabel")}
            hint={t("settings.showPaceMarkerHint")}
            value={values.showPaceMarker}
            disabled={!canEdit}
            onValueChange={(next) => void setShowPaceMarker(next)}
          />
          <SettingsSwitch
            label={t("settings.showResetCountdownLabel")}
            hint={t("settings.showResetCountdownHint")}
            value={values.showResetCountdown}
            disabled={!canEdit}
            onValueChange={(next) => void setShowResetCountdown(next)}
          />
          <SettingsSwitch
            label={t("settings.showCompanionWeeklyLabel")}
            hint={t("settings.showCompanionWeeklyHint")}
            value={values.showCompanionWeekly}
            disabled={!canEdit}
            onValueChange={(next) => void setShowCompanionWeekly(next)}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settings.refreshTitle")}>
        <SettingsCard>
          <SettingsSelect
            label={t("settings.refreshIntervalLabel")}
            hint={t("settings.refreshIntervalHint")}
            value={String(values.refreshIntervalSec)}
            options={REFRESH_INTERVAL_OPTIONS.map((seconds) => ({
              label: t("settings.secondsOption", { seconds: String(seconds) }),
              value: String(seconds),
            }))}
            disabled={!canEdit}
            onValueChange={(next) => {
              const parsed = Number.parseInt(next, 10);
              if (
                Number.isFinite(parsed) &&
                parsed !== values.refreshIntervalSec
              ) {
                void setRefreshIntervalSec(parsed);
              }
            }}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settings.pinnedTitle")}>
        <SettingsCard>
          <SettingsRow
            label={t("settings.pinnedHint", {
              count: values.pinnedKeys.length,
            })}
            hint={
              values.pinnedKeys.length === 0
                ? t("settings.pinnedEmpty")
                : undefined
            }
          />
          <SettingsAction
            label={t("settings.clearPinsLabel")}
            hint={t("settings.clearPinsHint")}
            actionLabel={t("settings.clearPinsAction")}
            disabled={!canEdit || values.pinnedKeys.length === 0}
            onPress={() => void clearPins()}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settings.hiddenTitle")}>
        <SettingsCard>
          <SettingsRow
            label={t("settings.hiddenHint", {
              count: values.hiddenEntryIds.length,
            })}
            hint={
              values.hiddenEntryIds.length === 0
                ? t("settings.hiddenEmpty")
                : undefined
            }
          />
          <SettingsAction
            label={t("settings.unhideAllLabel")}
            hint={t("settings.unhideAllHint")}
            actionLabel={t("settings.unhideAllAction")}
            disabled={!canEdit || values.hiddenEntryIds.length === 0}
            onPress={() => void unhideAll()}
          />
        </SettingsCard>
      </SettingsSection>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  content: {
    gap: 20,
    maxWidth: 820,
  },
});

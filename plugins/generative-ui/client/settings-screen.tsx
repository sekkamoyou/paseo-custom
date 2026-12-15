import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  useRpc,
  useSettings,
  useTranslation,
} from "@getpaseo/plugin/client";
import {
  Loading,
  ScrollView,
  SettingsAction,
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { StyleSheet } from "react-native";
import {
  DEFAULT_WIDGET_MAX_HEIGHT,
  clearOverridesRpc,
  generativeUiSettings,
  getOverridesSummaryRpc,
  type GenerativeUiSettingsValues,
} from "../shared/contracts";
import { messages } from "./i18n";

const HEIGHT_OPTIONS = ["480", "640", "760", "960", "1200"] as const;

export function GenerativeUiSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const settings = useSettings(generativeUiSettings);
  const getOverridesSummary = useRpc(getOverridesSummaryRpc);
  const clearOverrides = useRpc(clearOverridesRpc);

  const summaryQuery = useQuery({
    queryKey: ["generative-ui", "overrides-summary"],
    queryFn: () => getOverridesSummary({}),
    staleTime: 5000,
  });

  if (settings.status === "loading") {
    return <Loading />;
  }

  const values: GenerativeUiSettingsValues =
    settings.status === "ready"
      ? settings.values
      : { defaultEnabled: false, defaultMaxHeight: DEFAULT_WIDGET_MAX_HEIGHT };
  const canSave = settings.status === "ready" && !settings.saving;

  async function saveSettings(next: GenerativeUiSettingsValues) {
    if (settings.status !== "ready") {
      toast.error(t("toast.loadingSettings"));
      return;
    }
    const saved = await settings.save(next, settings.revision);
    if (!saved) {
      await settings.reload();
      toast.error(t("toast.saveFailed"));
      return;
    }
    toast.show(t("toast.saved"), { variant: "success", durationMs: 1600 });
  }

  async function handleResetOverrides() {
    try {
      const result = await clearOverrides({});
      toast.show(t("toast.overridesCleared", { count: result.cleared }), {
        variant: "success",
        durationMs: 2000,
      });
      await summaryQuery.refetch();
    } catch {
      toast.error(t("toast.clearOverridesFailed"));
    }
  }

  const overrideCount = summaryQuery.data?.count;
  const overridesHint =
    overrideCount === undefined
      ? t("settings.overridesLoading")
      : overrideCount === 0
        ? t("settings.overridesEmpty")
        : t("settings.overridesCount", { count: overrideCount });

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: theme.colors.surface0 }]}
      contentContainerStyle={[
        styles.content,
        { padding: layout.compact ? 16 : 24 },
      ]}
      keyboardShouldPersistTaps="handled"
    >
      <SettingsSection title={t("settings.defaultsTitle")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("settings.defaultAutoLabel")}
            hint={t("settings.defaultAutoHint")}
            value={values.defaultEnabled}
            disabled={!canSave}
            onValueChange={(next) =>
              void saveSettings({ ...values, defaultEnabled: next })
            }
          />
          <SettingsSelect
            label={t("settings.maxHeightLabel")}
            hint={t("settings.maxHeightHint")}
            value={String(values.defaultMaxHeight)}
            options={HEIGHT_OPTIONS.map((height) => ({
              label: t("settings.heightOption", { height }),
              value: height,
            }))}
            disabled={!canSave}
            onValueChange={(next) => {
              const parsed = Number.parseInt(next, 10);
              if (!Number.isFinite(parsed)) return;
              void saveSettings({ ...values, defaultMaxHeight: parsed });
            }}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settings.overridesTitle")}>
        <SettingsCard>
          <SettingsRow
            label={t("settings.overridesLabel")}
            hint={overridesHint}
          />
          <SettingsAction
            label={t("settings.resetOverridesLabel")}
            hint={t("settings.resetOverridesHint")}
            actionLabel={t("settings.resetOverridesAction")}
            disabled={
              summaryQuery.isLoading ||
              summaryQuery.isFetching ||
              (overrideCount ?? 0) === 0
            }
            onPress={() => void handleResetOverrides()}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settings.howItWorksTitle")}>
        <SettingsCard>
          <SettingsRow
            label={t("settings.howItWorksAutoLabel")}
            hint={t("settings.howItWorksAutoHint")}
          />
          <SettingsRow
            label={t("settings.howItWorksPillLabel")}
            hint={t("settings.howItWorksPillHint")}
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

import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useRpc, useSettings, useTranslation } from "@getpaseo/plugin/client";
import {
  Loading,
  ScrollView,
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
  DEFAULT_PROMPT_SUGGESTIONS_SETTINGS,
  PromptSuggestionsSettingsSchema,
  SuggestionLanguageSchema,
  promptSuggestionsSettings,
  suggestionModelsListRpc,
  type PromptSuggestionsSettingsValues,
} from "../shared/contracts";
import { normalizeProviderKey } from "../shared/suggestion-logic";
import { messages } from "./i18n";

const TIMEOUT_OPTIONS = [10, 15, 20, 30] as const;

export function PromptSuggestionsSettingsScreen({
  theme,
  layout,
}: PluginSurfaceProps) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const settings = useSettings(promptSuggestionsSettings);
  const listModels = useRpc(suggestionModelsListRpc);

  const modelsQuery = useQuery({
    queryKey: ["prompt-suggestions", "models"],
    queryFn: () => listModels({}),
    staleTime: 60_000,
  });

  if (settings.status === "loading") {
    return <Loading />;
  }

  const values: PromptSuggestionsSettingsValues =
    settings.status === "ready"
      ? settings.values
      : DEFAULT_PROMPT_SUGGESTIONS_SETTINGS;
  const canSave = settings.status === "ready" && !settings.saving;

  async function saveSettings(next: PromptSuggestionsSettingsValues) {
    if (settings.status !== "ready") {
      toast.error(t("toast.loadingSettings"));
      return;
    }
    const saved = await settings.save(next, settings.revision);
    if (!saved) {
      await settings.reload();
      toast.error(t("toast.saveFailed"));
    }
  }

  const providers = modelsQuery.data?.providers ?? [];

  const languageOptions = [
    { label: t("settings.languageAuto"), value: "auto" },
    { label: t("settings.languageEn"), value: "en" },
    { label: t("settings.languageKo"), value: "ko" },
    { label: t("settings.languageJa"), value: "ja" },
  ];

  const timeoutOptions = TIMEOUT_OPTIONS.map((seconds) => ({
    label: t("settings.timeoutOption", { seconds }),
    value: String(seconds),
  }));

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: theme.colors.surface0 }]}
      contentContainerStyle={[
        styles.content,
        { padding: layout.compact ? 16 : 24 },
      ]}
      keyboardShouldPersistTaps="handled"
    >
      <SettingsSection title={t("settings.generalTitle")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("settings.enabledLabel")}
            hint={t("settings.enabledHint")}
            value={values.enabled}
            disabled={!canSave}
            onValueChange={(next) =>
              void saveSettings({ ...values, enabled: next })
            }
          />
          <SettingsSelect
            label={t("settings.languageLabel")}
            hint={t("settings.languageHint")}
            value={values.language}
            options={languageOptions}
            disabled={!canSave}
            onValueChange={(next) => {
              const parsed = SuggestionLanguageSchema.safeParse(next);
              if (!parsed.success) {
                return;
              }
              void saveSettings({ ...values, language: parsed.data });
            }}
          />
          <SettingsSwitch
            label={t("settings.showLoadingLabel")}
            hint={t("settings.showLoadingHint")}
            value={values.showLoading}
            disabled={!canSave}
            onValueChange={(next) =>
              void saveSettings({ ...values, showLoading: next })
            }
          />
          <SettingsSelect
            label={t("settings.timeoutLabel")}
            hint={t("settings.timeoutHint")}
            value={String(values.timeoutSec)}
            options={timeoutOptions}
            disabled={!canSave}
            onValueChange={(next) => {
              const parsed = Number.parseInt(next, 10);
              if (!Number.isFinite(parsed)) {
                return;
              }
              const result = PromptSuggestionsSettingsSchema.safeParse({
                ...values,
                timeoutSec: parsed,
              });
              if (result.success) {
                void saveSettings(result.data);
              }
            }}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settings.sectionProviders")}>
        <SettingsCard>
          {providers.map((provider) => {
            const providerKey = normalizeProviderKey(provider.provider);
            const savedValue =
              values.providerModels?.[providerKey]?.trim() ?? "";
            const selectValue =
              savedValue === "" && provider.hasAutoDefault
                ? "auto"
                : savedValue;
            const options: { label: string; value: string }[] = [];

            if (provider.hasAutoDefault && provider.autoModelValue) {
              options.push({
                label: t("settings.providerAutoOption", {
                  model:
                    provider.autoModelLabel ?? provider.autoModelValue,
                }),
                value: "auto",
              });
            } else {
              options.push({
                label: t("settings.providerUnsetOption"),
                value: "",
              });
            }

            options.push({
              label: t("settings.providerDisabledOption"),
              value: "disabled",
            });

            for (const model of provider.models) {
              options.push({
                label:
                  model.legacy === true
                    ? `${model.label} · ${t("settings.providerLegacyTag")}`
                    : model.label,
                value: model.value,
              });
            }

            if (!options.some((option) => option.value === selectValue)) {
              options.push({
                label:
                  selectValue === "auto"
                    ? t("settings.providerAutoOption", {
                        model:
                          provider.autoModelLabel ?? provider.label,
                      })
                    : selectValue,
                value: selectValue,
              });
            }

            const hint =
              provider.hasAutoDefault && provider.autoModelLabel
                ? t("settings.providerAutoHint", {
                    model: provider.autoModelLabel,
                  })
                : t("settings.providerUnconfiguredHint", {
                    provider: provider.label || provider.provider,
                  });

            return (
              <SettingsSelect
                key={provider.provider}
                label={provider.label || provider.provider}
                hint={hint}
                value={selectValue}
                options={options}
                disabled={!canSave}
                onValueChange={(next) => {
                  void saveSettings({
                    ...values,
                    providerModels: {
                      ...(values.providerModels ?? {}),
                      [providerKey]: next,
                    },
                  });
                }}
              />
            );
          })}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settings.shortcutTitle")}>
        <SettingsCard>
          <SettingsRow
            label={t("action.accept")}
            hint={t("settings.shortcutHint")}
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

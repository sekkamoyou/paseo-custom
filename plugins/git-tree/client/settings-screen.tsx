import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useSettings, useTranslation } from "@getpaseo/plugin/client";
import {
  Loading,
  ScrollView,
  SettingsAction,
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
  TextInput,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import type { TextInput as NativeTextInput } from "react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  DEFAULT_GIT_TREE_SETTINGS,
  gitTreeExplorerDeviceSettings,
  gitTreeSettings,
  type GitTreeSettingsValues,
} from "../shared/contracts";
import { messages } from "./i18n";

const MIN_COMMIT_LIMIT = 25;
const MAX_COMMIT_LIMIT = 500;

function parseIntInRange(
  value: string,
  min: number,
  max: number,
): number | null {
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) return null;
  return parsed;
}

function SettingsTextRow({
  theme,
  label,
  hint,
  initialValue,
  placeholder,
  disabled,
  validate,
  onCommit,
}: {
  theme: PluginTheme;
  label: string;
  hint: string;
  initialValue: string;
  placeholder: string;
  disabled: boolean;
  validate?(value: string): string | null;
  onCommit(value: string): Promise<boolean>;
}) {
  const { t } = useTranslation(messages);
  const inputRef = useRef<NativeTextInput | null>(null);
  const latestRef = useRef(initialValue);
  const committedRef = useRef(initialValue);
  const savingRef = useRef(false);
  const [inputKey, setInputKey] = useState(0);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (initialValue === committedRef.current) return;
    committedRef.current = initialValue;
    if (latestRef.current === initialValue) return;
    latestRef.current = initialValue;
    setLocalError(null);
    setInputKey((key) => key + 1);
  }, [initialValue]);

  async function commit() {
    if (disabled || savingRef.current) return;
    const value = latestRef.current.trim();
    if (value === committedRef.current) {
      setLocalError(null);
      return;
    }
    if (validate) {
      const error = validate(value);
      if (error) {
        setLocalError(error);
        return;
      }
    }
    savingRef.current = true;
    try {
      const ok = await onCommit(value);
      if (!ok) return;
      committedRef.current = value;
      latestRef.current = value;
      setLocalError(null);
    } finally {
      savingRef.current = false;
    }
  }

  return (
    <SettingsRow label={label} hint={hint} error={localError}>
      <View style={styles.textRow}>
        <TextInput
          key={inputKey}
          ref={inputRef}
          defaultValue={initialValue}
          editable={!disabled}
          onChangeText={(next) => {
            latestRef.current = next;
            if (localError) setLocalError(null);
          }}
          onBlur={() => {
            void commit();
          }}
          onSubmitEditing={() => {
            void commit();
          }}
          placeholder={placeholder}
          placeholderTextColor={theme.colors.foregroundMuted}
          accessibilityLabel={label}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="number-pad"
          returnKeyType="done"
          style={[
            styles.input,
            {
              color: theme.colors.foreground,
              backgroundColor: theme.colors.surface1,
              borderColor: localError
                ? theme.colors.statusDanger
                : theme.colors.border,
              opacity: disabled ? 0.6 : 1,
            },
          ]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("settings.saveA11y", { label })}
          disabled={disabled}
          onPress={() => {
            void commit();
          }}
          style={({ pressed }) => [
            styles.saveButton,
            {
              backgroundColor: pressed
                ? theme.colors.surface2
                : theme.colors.surface1,
              borderColor: theme.colors.border,
              opacity: disabled ? 0.5 : 1,
            },
          ]}
        >
          <Text
            selectable={false}
            style={[styles.saveButtonText, { color: theme.colors.foreground }]}
          >
            {t("settings.save")}
          </Text>
        </Pressable>
      </View>
    </SettingsRow>
  );
}

export function GitTreeSettingsScreen({
  theme,
  layout,
}: PluginSurfaceProps) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const settings = useSettings(gitTreeSettings);
  const deviceSettings = useSettings(gitTreeExplorerDeviceSettings);

  if (settings.status === "loading") {
    return <Loading />;
  }

  const values: GitTreeSettingsValues =
    settings.status === "ready"
      ? settings.values
      : DEFAULT_GIT_TREE_SETTINGS;
  const canSave = settings.status === "ready" && !settings.saving;
  const dismissedWorkspaceIds =
    deviceSettings.status === "ready"
      ? deviceSettings.values.dismissedWorkspaceIds
      : [];
  const canResetDismissed =
    deviceSettings.status === "ready" &&
    !deviceSettings.saving &&
    dismissedWorkspaceIds.length > 0;

  async function saveSettings(
    next: GitTreeSettingsValues,
  ): Promise<boolean> {
    if (settings.status !== "ready") {
      toast.error(t("toast.loadingSettings"));
      return false;
    }
    const saved = await settings.save(next, settings.revision);
    if (!saved) {
      await settings.reload();
      toast.error(t("toast.saveFailed"));
      return false;
    }
    toast.show(t("toast.saved"), {
      variant: "success",
      durationMs: 1600,
    });
    return true;
  }

  async function resetDismissedWorkspaces(): Promise<void> {
    if (deviceSettings.status !== "ready") {
      toast.error(t("toast.loadingSettings"));
      return;
    }
    const saved = await deviceSettings.save(
      { dismissedWorkspaceIds: [] },
      deviceSettings.revision,
    );
    if (!saved) {
      await deviceSettings.reload();
      toast.error(t("toast.saveFailed"));
      return;
    }
    toast.show(t("toast.saved"), {
      variant: "success",
      durationMs: 1600,
    });
  }

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: theme.colors.surface0 }]}
      contentContainerStyle={[
        styles.content,
        { padding: layout.compact ? 16 : 24 },
      ]}
      keyboardShouldPersistTaps="handled"
    >
      <SettingsSection title={t("settings.sectionHistory")}>
        <SettingsCard>
          <SettingsTextRow
            theme={theme}
            label={t("settings.defaultLimitLabel")}
            hint={t("settings.defaultLimitHint")}
            initialValue={String(values.defaultCommitLimit)}
            placeholder={t("settings.defaultLimitPlaceholder")}
            disabled={!canSave}
            validate={(value) => {
              if (
                parseIntInRange(
                  value,
                  MIN_COMMIT_LIMIT,
                  MAX_COMMIT_LIMIT,
                ) === null
              ) {
                return t("settings.invalidRange", {
                  min: MIN_COMMIT_LIMIT,
                  max: MAX_COMMIT_LIMIT,
                });
              }
              return null;
            }}
            onCommit={(value) => {
              const parsed = parseIntInRange(
                value,
                MIN_COMMIT_LIMIT,
                MAX_COMMIT_LIMIT,
              );
              if (parsed === null) return Promise.resolve(false);
              return saveSettings({
                ...values,
                defaultCommitLimit: parsed,
              });
            }}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settings.sectionRefs")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("settings.showRemoteLabel")}
            hint={t("settings.showRemoteHint")}
            value={values.showRemoteBranches}
            disabled={!canSave}
            onValueChange={(next) => {
              void saveSettings({
                ...values,
                showRemoteBranches: next,
              });
            }}
          />
          <SettingsSwitch
            label={t("settings.showTagsLabel")}
            hint={t("settings.showTagsHint")}
            value={values.showTags}
            disabled={!canSave}
            onValueChange={(next) => {
              void saveSettings({ ...values, showTags: next });
            }}
          />
          <SettingsSwitch
            label={t("settings.showStashesLabel")}
            hint={t("settings.showStashesHint")}
            value={values.showStashes}
            disabled={!canSave}
            onValueChange={(next) => {
              void saveSettings({ ...values, showStashes: next });
            }}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settings.sectionExplorer")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("settings.autoPinLabel")}
            hint={t("settings.autoPinHint")}
            value={values.autoPinInExplorer}
            disabled={!canSave}
            onValueChange={(next) => {
              void saveSettings({ ...values, autoPinInExplorer: next });
            }}
          />
          {dismissedWorkspaceIds.length > 0 ? (
            <SettingsAction
              label={t("settings.resetDismissedLabel")}
              hint={t("settings.resetDismissedHint", {
                count: dismissedWorkspaceIds.length,
              })}
              actionLabel={t("settings.resetDismissedAction")}
              disabled={!canResetDismissed}
              onPress={() => {
                void resetDismissedWorkspaces();
              }}
            />
          ) : null}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settings.sectionAbout")}>
        <SettingsCard>
          <SettingsRow
            label={t("settings.aboutReadOnlyLabel")}
            hint={t("settings.aboutReadOnlyHint")}
          />
          <SettingsRow
            label={t("settings.aboutMobileLabel")}
            hint={t("settings.aboutMobileHint")}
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
  textRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 6,
  },
  input: {
    flex: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 13,
    fontFamily: "Menlo",
  },
  saveButton: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  saveButtonText: {
    fontSize: 12,
    fontWeight: "500",
  },
});

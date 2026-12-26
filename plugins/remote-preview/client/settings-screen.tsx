import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  useHosts,
  useSettings,
  useTranslation,
} from "@getpaseo/plugin/client";
import {
  Loading,
  ScrollView,
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  TextInput,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import type { TextInput as NativeTextInput } from "react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  DEFAULT_REMOTE_PREVIEW_SETTINGS,
  remotePreviewSettings,
  type RemotePreviewSettingsValues,
} from "../shared/contracts";
import {
  setHostMarkedLocal,
  useLocalHostIds,
} from "./device-local-hosts";
import { messages } from "./i18n";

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
          returnKeyType="done"
          style={[
            styles.input,
            {
              color: theme.colors.foreground,
              backgroundColor: theme.colors.surface1,
              borderColor: localError ? theme.colors.statusDanger : theme.colors.border,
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

export function RemotePreviewSettingsScreen({
  theme,
  layout,
  host,
}: PluginSurfaceProps) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const settings = useSettings(remotePreviewSettings);
  const hosts = useHosts();
  const localHostIds = useLocalHostIds();

  if (settings.status === "loading") {
    return <Loading />;
  }

  const values: RemotePreviewSettingsValues =
    settings.status === "ready"
      ? settings.values
      : DEFAULT_REMOTE_PREVIEW_SETTINGS;
  const canSave = settings.status === "ready" && !settings.saving;

  async function saveSettings(
    next: RemotePreviewSettingsValues,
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
    return true;
  }

  const providerOptions = [
    { label: t("settings.providerAuto"), value: "auto" },
    { label: t("settings.providerTailscale"), value: "tailscale-serve" },
    { label: t("settings.providerCloudflare"), value: "cloudflared" },
  ];

  const deviceHosts: { id: string; label: string }[] = [];
  const seenDeviceHosts = new Set<string>();
  const addDeviceHost = (id: string, label: string) => {
    if (!id || seenDeviceHosts.has(id)) return;
    seenDeviceHosts.add(id);
    deviceHosts.push({ id, label: label || id });
  };
  addDeviceHost(host.id, host.label);
  for (const entry of hosts) {
    addDeviceHost(entry.serverId, entry.label);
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
      <SettingsSection title={t("settings.sectionDevice")}>
        <SettingsCard>
          {layout.platform !== "web" ? (
            <SettingsRow
              label={t("settings.mobileAlwaysRemoteLabel")}
              hint={t("settings.mobileAlwaysRemoteHint")}
            />
          ) : (
            deviceHosts.map((deviceHost) => (
              <SettingsSwitch
                key={deviceHost.id}
                label={deviceHost.label}
                hint={t("settings.hostLocalHint", {
                  host: deviceHost.label,
                })}
                value={localHostIds.includes(deviceHost.id)}
                onValueChange={(next) =>
                  setHostMarkedLocal(deviceHost.id, next)
                }
              />
            ))
          )}
          <SettingsRow
            label={t("settings.deviceOnlyLabel")}
            hint={t("settings.deviceOnlyHint")}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settings.bundlingTitle")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("settings.allowExternalLabel")}
            hint={t("settings.allowExternalHint")}
            value={values.allowExternalResources}
            disabled={!canSave}
            onValueChange={(next) => {
              void saveSettings({ ...values, allowExternalResources: next });
            }}
          />
          <SettingsTextRow
            theme={theme}
            label={t("settings.maxAssetLabel")}
            hint={t("settings.maxAssetHint")}
            initialValue={String(values.maxAssetSizeMb)}
            placeholder="5"
            disabled={!canSave}
            validate={(value) => {
              if (parseIntInRange(value, 1, 25) === null) {
                return t("settings.invalidRange", { min: 1, max: 25 });
              }
              return null;
            }}
            onCommit={(value) => {
              const parsed = parseIntInRange(value, 1, 25);
              if (parsed === null) return Promise.resolve(false);
              return saveSettings({ ...values, maxAssetSizeMb: parsed });
            }}
          />
          <SettingsTextRow
            theme={theme}
            label={t("settings.maxBundleLabel")}
            hint={t("settings.maxBundleHint")}
            initialValue={String(values.maxBundleSizeMb)}
            placeholder="15"
            disabled={!canSave}
            validate={(value) => {
              if (parseIntInRange(value, 2, 50) === null) {
                return t("settings.invalidRange", { min: 2, max: 50 });
              }
              return null;
            }}
            onCommit={(value) => {
              const parsed = parseIntInRange(value, 2, 50);
              if (parsed === null) return Promise.resolve(false);
              return saveSettings({ ...values, maxBundleSizeMb: parsed });
            }}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settings.tunnelsTitle")}>
        <SettingsCard>
          <SettingsSelect
            label={t("settings.preferredProviderLabel")}
            hint={t("settings.preferredProviderHint")}
            value={values.preferredTunnelProvider}
            options={providerOptions}
            disabled={!canSave}
            onValueChange={(next) => {
              if (
                next !== "auto" &&
                next !== "tailscale-serve" &&
                next !== "cloudflared"
              ) {
                return;
              }
              void saveSettings({
                ...values,
                preferredTunnelProvider: next,
              });
            }}
          />
          <SettingsTextRow
            theme={theme}
            label={t("settings.tailscalePathLabel")}
            hint={t("settings.tailscalePathHint")}
            initialValue={values.tailscaleBinaryPath}
            placeholder={t("settings.tailscalePathPlaceholder")}
            disabled={!canSave}
            onCommit={(value) =>
              saveSettings({ ...values, tailscaleBinaryPath: value })
            }
          />
          <SettingsTextRow
            theme={theme}
            label={t("settings.cloudflaredPathLabel")}
            hint={t("settings.cloudflaredPathHint")}
            initialValue={values.cloudflaredBinaryPath}
            placeholder={t("settings.cloudflaredPathPlaceholder")}
            disabled={!canSave}
            onCommit={(value) =>
              saveSettings({ ...values, cloudflaredBinaryPath: value })
            }
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settings.howItWorksTitle")}>
        <SettingsCard>
          <SettingsRow
            label={t("settings.howItWorksBundleLabel")}
            hint={t("settings.howItWorksBundleHint")}
          />
          <SettingsRow
            label={t("settings.howItWorksTunnelLabel")}
            hint={t("settings.howItWorksTunnelHint")}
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

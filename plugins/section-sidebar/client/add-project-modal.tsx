import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginHostSummary } from "@getpaseo/plugin/client";
import { useTranslation } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  type CategorySection,
  getSectionColorHex,
} from "../shared/categories";
import { messages } from "./i18n";

export interface AddProjectModalProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  theme: PluginTheme;
  hosts: readonly PluginHostSummary[];
  defaultHostId: string | null;
  /** Null means the project should be placed in Unassigned. */
  initialSectionId: string | null;
  sections: readonly CategorySection[];
  basePathSuggestionsByHost: ReadonlyMap<string, readonly string[]>;
  saving?: boolean;
  onSubmit(input: {
    path: string;
    hostId: string | undefined;
    sectionId: string | null;
  }): Promise<boolean>;
}

function getHostStatusColor(
  status: PluginHostSummary["status"],
  theme: PluginTheme,
): string {
  switch (status) {
    case "online":
      return theme.colors.statusSuccess;
    case "connecting":
      return theme.colors.statusWarning;
    case "error":
      return theme.colors.statusDanger;
    case "offline":
    case "idle":
      return theme.colors.foregroundMuted;
  }
}

export function AddProjectModal({
  open,
  onOpenChange,
  theme,
  hosts,
  defaultHostId,
  initialSectionId,
  sections,
  basePathSuggestionsByHost,
  saving = false,
  onSubmit,
}: AddProjectModalProps) {
  const { t } = useTranslation(messages);
  const [initialPath, setInitialPath] = useState("");
  const [inputKey, setInputKey] = useState(0);
  const pathRef = useRef("");
  const [hasPath, setHasPath] = useState(false);
  const [selectedHostId, setSelectedHostId] = useState<string | null>(null);
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(
    initialSectionId,
  );

  const firstHostId = hosts[0]?.serverId ?? null;
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      pathRef.current = "";
      setInitialPath("");
      setHasPath(false);
      setInputKey((key) => key + 1);
      setSelectedHostId(defaultHostId ?? firstHostId);
      setSelectedSectionId(initialSectionId);
    }
    wasOpenRef.current = open;
  }, [open, defaultHostId, firstHostId, initialSectionId]);

  const selectedHost = selectedHostId
    ? hosts.find((host) => host.serverId === selectedHostId) ?? null
    : null;
  const suggestionHostId = selectedHost?.serverId ?? selectedHostId ?? firstHostId;
  const baseSuggestions = suggestionHostId
    ? basePathSuggestionsByHost.get(suggestionHostId) ?? []
    : [];

  const handleSubmit = async () => {
    const trimmedPath = pathRef.current.trim();
    if (!trimmedPath || saving) {
      return;
    }
    const ok = await onSubmit({
      path: trimmedPath,
      hostId: selectedHostId ?? undefined,
      sectionId: selectedSectionId,
    });
    if (ok) {
      onOpenChange(false);
    }
  };

  return (
    <Modal
      title={t("addProjectModal.title")}
      open={open}
      onOpenChange={onOpenChange}
    >
      <Modal.Content>
        {hosts.length > 1 ? (
          <View style={styles.field}>
            <Text style={[styles.label, { color: theme.colors.foregroundMuted }]}>
              {t("addProjectModal.hostLabel")}
            </Text>
            <View style={styles.chipRow}>
              {hosts.map((host) => {
                const selected = selectedHostId === host.serverId;
                return (
                  <Pressable
                    key={host.serverId}
                    accessibilityRole="button"
                    accessibilityLabel={t("sidebar.hostLabel", { label: host.label })}
                    disabled={saving}
                    onPress={() => setSelectedHostId(host.serverId)}
                    style={[
                      styles.hostChip,
                      {
                        backgroundColor: selected
                          ? theme.colors.surface2
                          : theme.colors.surface1,
                        borderColor: selected
                          ? theme.colors.accent
                          : theme.colors.border,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.hostStatusDot,
                        { backgroundColor: getHostStatusColor(host.status, theme) },
                      ]}
                    />
                    <Text
                      numberOfLines={1}
                      style={[styles.chipText, { color: theme.colors.foreground }]}
                    >
                      {host.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        <View style={styles.field}>
          <Text style={[styles.label, { color: theme.colors.foregroundMuted }]}>
            {t("addProjectModal.pathLabel")}
          </Text>
          <TextInput
            key={inputKey}
            defaultValue={initialPath}
            onChangeText={(next) => {
              pathRef.current = next;
              setHasPath(next.trim().length > 0);
            }}
            placeholder={t("addProjectModal.pathPlaceholder")}
            placeholderTextColor={theme.colors.foregroundMuted}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={() => {
              void handleSubmit();
            }}
            style={[
              styles.input,
              {
                color: theme.colors.foreground,
                backgroundColor: theme.colors.surface1,
                borderColor: theme.colors.border,
              },
            ]}
          />

          {baseSuggestions.length > 0 ? (
            <View style={styles.suggestionBlock}>
              <Text
                style={[styles.hintTiny, { color: theme.colors.foregroundMuted }]}
              >
                {t("addProjectModal.baseFoldersLabel")}
              </Text>
              <View style={styles.chipRow}>
                {baseSuggestions.map((suggestion) => (
                  <Pressable
                    key={suggestion}
                    accessibilityRole="button"
                    accessibilityLabel={suggestion}
                    disabled={saving}
                    onPress={() => {
                      pathRef.current = suggestion;
                      setInitialPath(suggestion);
                      setHasPath(true);
                      setInputKey((key) => key + 1);
                    }}
                    style={[
                      styles.suggestionChip,
                      {
                        backgroundColor: theme.colors.surface1,
                        borderColor: theme.colors.border,
                      },
                    ]}
                  >
                    <Icon
                      name="Folder"
                      size={12}
                      color={theme.colors.foregroundMuted}
                    />
                    <Text
                      style={[
                        styles.suggestionText,
                        { color: theme.colors.foreground },
                      ]}
                    >
                      {suggestion}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}
        </View>

        <View style={styles.field}>
          <Text style={[styles.label, { color: theme.colors.foregroundMuted }]}>
            {t("addProjectModal.sectionLabel")}
          </Text>
          <View style={styles.chipRow}>
            {sections.map((section) => {
              const selected = selectedSectionId === section.id;
              const colorHex = getSectionColorHex(section.color);
              return (
                <Pressable
                  key={section.id}
                  accessibilityRole="button"
                  disabled={saving}
                  onPress={() => setSelectedSectionId(section.id)}
                  style={[
                    styles.sectionChip,
                    {
                      backgroundColor: selected
                        ? `${colorHex}22`
                        : theme.colors.surface1,
                      borderColor: selected ? colorHex : theme.colors.border,
                    },
                  ]}
                >
                  <Icon name={section.icon} size={13} color={colorHex} />
                  <Text
                    numberOfLines={1}
                    style={[styles.chipText, { color: theme.colors.foreground }]}
                  >
                    {section.name}
                  </Text>
                  {selected ? (
                    <Icon name="Check" size={12} color={colorHex} />
                  ) : null}
                </Pressable>
              );
            })}
            <Pressable
              accessibilityRole="button"
              disabled={saving}
              onPress={() => setSelectedSectionId(null)}
              style={[
                styles.sectionChip,
                {
                  backgroundColor:
                    selectedSectionId === null
                      ? theme.colors.surface2
                      : theme.colors.surface1,
                  borderColor:
                    selectedSectionId === null
                      ? theme.colors.accent
                      : theme.colors.border,
                },
              ]}
            >
              <Icon
                name="Inbox"
                size={13}
                color={
                  selectedSectionId === null
                    ? theme.colors.accent
                    : theme.colors.foregroundMuted
                }
              />
              <Text
                style={[styles.chipText, { color: theme.colors.foreground }]}
              >
                {t("common.unassigned")}
              </Text>
              {selectedSectionId === null ? (
                <Icon name="Check" size={12} color={theme.colors.accent} />
              ) : null}
            </Pressable>
          </View>
        </View>

        <View style={styles.footer}>
          <View />
          <View style={styles.primaryActions}>
            <Pressable
              accessibilityRole="button"
              disabled={saving}
              onPress={() => onOpenChange(false)}
              style={[
                styles.button,
                {
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <Text style={[styles.buttonText, { color: theme.colors.foreground }]}>
                {t("common.cancel")}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={!hasPath || saving}
              onPress={() => {
                void handleSubmit();
              }}
              style={[
                styles.button,
                {
                  backgroundColor:
                    !hasPath || saving
                      ? theme.colors.surface2
                      : theme.colors.accent,
                },
              ]}
            >
              <Text
                style={[
                  styles.buttonText,
                  {
                    color:
                      !hasPath || saving
                        ? theme.colors.foregroundMuted
                        : theme.colors.accentForeground,
                  },
                ]}
              >
                {saving
                  ? t("addProjectModal.adding")
                  : t("addProjectModal.submit")}
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}

const styles = StyleSheet.create({
  field: {
    gap: 8,
  },
  label: {
    fontSize: 12,
    fontWeight: "600",
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  hostChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    maxWidth: 180,
  },
  hostStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  sectionChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    maxWidth: 200,
  },
  chipText: {
    fontSize: 12,
    fontWeight: "500",
    flexShrink: 1,
  },
  suggestionBlock: {
    gap: 6,
  },
  hintTiny: {
    fontSize: 11,
  },
  suggestionChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  suggestionText: {
    fontSize: 11,
    fontWeight: "500",
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginTop: 8,
  },
  primaryActions: {
    flexDirection: "row",
    gap: 8,
  },
  button: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonText: {
    fontSize: 13,
    fontWeight: "600",
  },
});

import type { PluginTheme } from "@getpaseo/plugin";
import { useTranslation } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  type CategorySection,
  SECTION_COLOR_OPTIONS,
  SECTION_ICON_OPTIONS,
  type SectionColorKey,
  type SectionIconName,
} from "../shared/categories";
import { messages } from "./i18n";

export interface SectionModalProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  theme: PluginTheme;
  initialSection?: CategorySection | null;
  saving?: boolean;
  onSave(input: { name: string; icon: SectionIconName; color: SectionColorKey }): Promise<void>;
  onDelete?(sectionId: string): Promise<void>;
}

export function SectionModal({
  open,
  onOpenChange,
  theme,
  initialSection,
  saving = false,
  onSave,
  onDelete,
}: SectionModalProps) {
  const { t } = useTranslation(messages);
  const isEditing = Boolean(initialSection);
  const [name, setName] = useState(initialSection?.name ?? "");
  const [icon, setIcon] = useState<SectionIconName>(initialSection?.icon ?? "Folder");
  const [color, setColor] = useState<SectionColorKey>(initialSection?.color ?? "blue");
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  useEffect(() => {
    if (open) {
      setName(initialSection?.name ?? "");
      setIcon(initialSection?.icon ?? "Folder");
      setColor(initialSection?.color ?? "blue");
      setConfirmingDelete(false);
    }
  }, [open, initialSection]);

  const trimmed = name.trim();

  return (
    <Modal
      title={isEditing ? t("sectionModal.editTitle") : t("sectionModal.createTitle")}
      open={open}
      onOpenChange={onOpenChange}
    >
      <Modal.Content>
        <View style={styles.field}>
          <Text style={[styles.label, { color: theme.colors.foregroundMuted }]}>
            {t("sectionModal.nameLabel")}
          </Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder={t("sectionModal.namePlaceholder")}
            placeholderTextColor={theme.colors.foregroundMuted}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={() => {
              if (trimmed && !saving) {
                void onSave({ name: trimmed, icon, color });
              }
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
        </View>

        <View style={styles.field}>
          <Text style={[styles.label, { color: theme.colors.foregroundMuted }]}>
            {t("sectionModal.colorLabel")}
          </Text>
          <View style={styles.chipRow}>
            {SECTION_COLOR_OPTIONS.map((option) => {
              const selected = option.key === color;
              const colorLabel = t(`colors.${option.key}`);
              return (
                <Pressable
                  key={option.key}
                  accessibilityRole="button"
                  accessibilityLabel={colorLabel}
                  onPress={() => setColor(option.key)}
                  style={[
                    styles.colorChip,
                    {
                      backgroundColor: selected ? theme.colors.surface2 : theme.colors.surface1,
                      borderColor: selected ? option.hex : theme.colors.border,
                    },
                  ]}
                >
                  <View style={[styles.colorDot, { backgroundColor: option.hex }]} />
                  <Text style={[styles.chipText, { color: theme.colors.foreground }]}>
                    {colorLabel}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.field}>
          <Text style={[styles.label, { color: theme.colors.foregroundMuted }]}>
            {t("sectionModal.iconLabel")}
          </Text>
          <View style={styles.chipRow}>
            {SECTION_ICON_OPTIONS.map((iconName) => {
              const selected = iconName === icon;
              return (
                <Pressable
                  key={iconName}
                  accessibilityRole="button"
                  accessibilityLabel={iconName}
                  onPress={() => setIcon(iconName)}
                  style={[
                    styles.iconChip,
                    {
                      backgroundColor: selected ? theme.colors.surface2 : theme.colors.surface1,
                      borderColor: selected ? theme.colors.accent : theme.colors.border,
                    },
                  ]}
                >
                  <Icon
                    name={iconName}
                    size={16}
                    color={selected ? theme.colors.accent : theme.colors.foregroundMuted}
                  />
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.footer}>
          {isEditing && initialSection && onDelete ? (
            confirmingDelete ? (
              <View style={styles.deleteConfirmRow}>
                <Pressable
                  accessibilityRole="button"
                  disabled={saving}
                  onPress={() => void onDelete(initialSection.id)}
                  style={[styles.button, { backgroundColor: theme.colors.statusDanger }]}
                >
                  <Text style={[styles.buttonText, { color: "#ffffff" }]}>
                    {t("sectionModal.confirmDeleteButton")}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setConfirmingDelete(false)}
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
              </View>
            ) : (
              <Pressable
                accessibilityRole="button"
                onPress={() => setConfirmingDelete(true)}
                style={[
                  styles.button,
                  {
                    backgroundColor: theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                  },
                ]}
              >
                <Text style={[styles.buttonText, { color: theme.colors.statusDanger }]}>
                  {t("sectionModal.deleteButton")}
                </Text>
              </Pressable>
            )
          ) : (
            <View />
          )}

          <View style={styles.primaryActions}>
            <Pressable
              accessibilityRole="button"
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
                {t("common.close")}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={!trimmed || saving}
              onPress={() => void onSave({ name: trimmed, icon, color })}
              style={[
                styles.button,
                {
                  backgroundColor:
                    !trimmed || saving ? theme.colors.surface2 : theme.colors.accent,
                },
              ]}
            >
              <Text
                style={[
                  styles.buttonText,
                  {
                    color:
                      !trimmed || saving
                        ? theme.colors.foregroundMuted
                        : theme.colors.accentForeground,
                  },
                ]}
              >
                {isEditing ? t("common.save") : t("common.add")}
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
  colorChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  colorDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  chipText: {
    fontSize: 12,
    fontWeight: "500",
  },
  iconChip: {
    width: 36,
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginTop: 8,
  },
  deleteConfirmRow: {
    flexDirection: "row",
    gap: 6,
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

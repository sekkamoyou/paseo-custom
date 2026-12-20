import type { PluginProjectSnapshot, PluginTheme } from "@getpaseo/plugin";
import { useTranslation } from "@getpaseo/plugin/client";
import { Icon, Modal } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  type CategorySettingsValues,
  formatShortPath,
  getSectionColorHex,
  resolveProjectSection,
} from "../shared/categories";
import { messages } from "./i18n";

export interface AssignProjectModalProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  theme: PluginTheme;
  project: PluginProjectSnapshot | null;
  hostLabel?: string | null;
  settings: CategorySettingsValues;
  saving?: boolean;
  onSelectSection(sectionId: string): Promise<void>;
  onClearAssignment(): Promise<void>;
  onPinUnassigned(): Promise<void>;
  onRequestNewSection?: () => void;
  onRequestRename?: () => void;
  onRequestEditIcon?: () => void;
  onDeleteProject?: () => Promise<void>;
}

export function AssignProjectModal({
  open,
  onOpenChange,
  theme,
  project,
  hostLabel,
  settings,
  saving = false,
  onSelectSection,
  onClearAssignment,
  onPinUnassigned,
  onRequestNewSection,
  onRequestRename,
  onRequestEditIcon,
  onDeleteProject,
}: AssignProjectModalProps) {
  const { t } = useTranslation(messages);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (open) {
      setConfirmDelete(false);
    }
  }, [open, project?.ref.key]);

  if (!project) {
    return null;
  }

  const resolved = resolveProjectSection(
    {
      refKey: project.ref.key,
      id: project.ref.id,
      rootPath: project.rootPath,
    },
    settings,
  );

  // Check whether an auto-rule would match this project if manual override is cleared.
  const autoPreview = settings.autoCategorizeEnabled
    ? resolveProjectSection(
        {
          refKey: project.ref.key,
          id: project.ref.id,
          rootPath: project.rootPath,
        },
        { ...settings, projectAssignments: {} },
      )
    : { sectionId: null, source: "none" as const };

  const autoMatchedSection = autoPreview.sectionId
    ? settings.sections.find((s) => s.id === autoPreview.sectionId) ?? null
    : null;

  return (
    <Modal title={t("assignModal.title")} open={open} onOpenChange={onOpenChange}>
      <Modal.Content>
        <View
          style={[
            styles.projectCard,
            {
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.border,
            },
          ]}
        >
          <View style={styles.projectCardHeader}>
            <Text style={[styles.projectName, { color: theme.colors.foreground }]}>
              {project.displayName}
            </Text>
            {hostLabel ? (
              <View style={[styles.hostPill, { backgroundColor: theme.colors.surface2 }]}>
                <Icon name="Server" size={10} color={theme.colors.foregroundMuted} />
                <Text style={[styles.hostPillText, { color: theme.colors.foregroundMuted }]}>
                  {hostLabel}
                </Text>
              </View>
            ) : null}
          </View>
          <Text
            numberOfLines={1}
            style={[styles.projectPath, { color: theme.colors.foregroundMuted }]}
          >
            {formatShortPath(project.rootPath)}
          </Text>
        </View>

        {onRequestRename ? (
          <Pressable
            accessibilityRole="button"
            onPress={onRequestRename}
            style={[
              styles.renameActionRow,
              {
                backgroundColor: theme.colors.surface1,
                borderColor: theme.colors.border,
              },
            ]}
          >
            <Icon name="Pencil" size={14} color={theme.colors.foreground} />
            <Text style={[styles.optionLabel, { color: theme.colors.foreground }]}>
              {t("assignModal.renameProject")}
            </Text>
          </Pressable>
        ) : null}

        {onRequestEditIcon ? (
          <Pressable
            accessibilityRole="button"
            onPress={onRequestEditIcon}
            style={[
              styles.renameActionRow,
              {
                backgroundColor: theme.colors.surface1,
                borderColor: theme.colors.border,
              },
            ]}
          >
            <Icon name="Palette" size={14} color={theme.colors.foreground} />
            <Text style={[styles.optionLabel, { color: theme.colors.foreground }]}>
              {t("assignModal.editIcon")}
            </Text>
          </Pressable>
        ) : null}

        <Text style={[styles.sectionGroupLabel, { color: theme.colors.foregroundMuted }]}>
          {t("assignModal.selectSectionLabel")}
        </Text>

        <View style={styles.list}>
          {settings.sections.map((section) => {
            const isCurrent = resolved.sectionId === section.id;
            const colorHex = getSectionColorHex(section.color);
            return (
              <Pressable
                key={section.id}
                accessibilityRole="button"
                disabled={saving}
                onPress={() => void onSelectSection(section.id)}
                style={[
                  styles.optionRow,
                  {
                    backgroundColor: isCurrent ? theme.colors.surface2 : theme.colors.surface1,
                    borderColor: isCurrent ? colorHex : theme.colors.border,
                  },
                ]}
              >
                <View style={styles.optionLeft}>
                  <View style={[styles.iconBadge, { backgroundColor: `${colorHex}22` }]}>
                    <Icon name={section.icon} size={15} color={colorHex} />
                  </View>
                  <Text style={[styles.optionLabel, { color: theme.colors.foreground }]}>
                    {section.name}
                  </Text>
                  {isCurrent && resolved.source === "auto" ? (
                    <Text style={[styles.microTag, { color: theme.colors.foregroundMuted }]}>
                      {t("assignModal.autoRuleTag")}
                    </Text>
                  ) : null}
                </View>
                {isCurrent ? (
                  <Icon name="Check" size={16} color={colorHex} />
                ) : null}
              </Pressable>
            );
          })}

          {autoMatchedSection ? (
            <>
              <Pressable
                accessibilityRole="button"
                disabled={saving}
                onPress={() => void onClearAssignment()}
                style={[
                  styles.optionRow,
                  {
                    backgroundColor:
                      resolved.source === "auto"
                        ? theme.colors.surface2
                        : theme.colors.surface1,
                    borderColor: theme.colors.border,
                  },
                ]}
              >
                <View style={styles.optionLeft}>
                  <Icon name="Sparkles" size={15} color={theme.colors.foregroundMuted} />
                  <Text style={[styles.optionLabel, { color: theme.colors.foreground }]}>
                    {t("assignModal.followAutoRule", { section: autoMatchedSection.name })}
                  </Text>
                </View>
                {resolved.source === "auto" ? (
                  <Icon name="Check" size={16} color={theme.colors.accent} />
                ) : null}
              </Pressable>

              <Pressable
                accessibilityRole="button"
                disabled={saving}
                onPress={() => void onPinUnassigned()}
                style={[
                  styles.optionRow,
                  {
                    backgroundColor:
                      resolved.sectionId === null && resolved.source === "manual"
                        ? theme.colors.surface2
                        : theme.colors.surface1,
                    borderColor: theme.colors.border,
                  },
                ]}
              >
                <View style={styles.optionLeft}>
                  <Icon name="Inbox" size={15} color={theme.colors.foregroundMuted} />
                  <Text style={[styles.optionLabel, { color: theme.colors.foreground }]}>
                    {t("assignModal.pinUnassigned")}
                  </Text>
                </View>
                {resolved.sectionId === null && resolved.source === "manual" ? (
                  <Icon name="Check" size={16} color={theme.colors.accent} />
                ) : null}
              </Pressable>
            </>
          ) : (
            <Pressable
              accessibilityRole="button"
              disabled={saving}
              onPress={() => void onClearAssignment()}
              style={[
                styles.optionRow,
                {
                  backgroundColor:
                    resolved.sectionId === null
                      ? theme.colors.surface2
                      : theme.colors.surface1,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <View style={styles.optionLeft}>
                <Icon name="Inbox" size={15} color={theme.colors.foregroundMuted} />
                <Text style={[styles.optionLabel, { color: theme.colors.foreground }]}>
                  {t("common.unassigned")}
                </Text>
              </View>
              {resolved.sectionId === null ? (
                <Icon name="Check" size={16} color={theme.colors.accent} />
              ) : null}
            </Pressable>
          )}
        </View>

        {onRequestNewSection ? (
          <Pressable
            accessibilityRole="button"
            onPress={onRequestNewSection}
            style={[
              styles.addSectionBtn,
              {
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface1,
              },
            ]}
          >
            <Icon name="Plus" size={14} color={theme.colors.accent} />
            <Text style={[styles.addSectionText, { color: theme.colors.accent }]}>
              {t("assignModal.createAndMove")}
            </Text>
          </Pressable>
        ) : null}

        {onDeleteProject ? (
          <View style={[styles.dangerBlock, { borderTopColor: theme.colors.border }]}>
            {confirmDelete ? (
              <View style={styles.dangerConfirmBox}>
                <Text style={[styles.dangerHint, { color: theme.colors.foregroundMuted }]}>
                  {t("assignModal.removeProjectHint")}
                </Text>
                <View style={styles.dangerConfirmRow}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={saving}
                    onPress={() => void onDeleteProject()}
                    style={[
                      styles.dangerBtn,
                      styles.dangerConfirmBtn,
                      {
                        backgroundColor: theme.colors.statusDanger,
                        borderColor: theme.colors.statusDanger,
                      },
                    ]}
                  >
                    <Icon name="Trash2" size={14} color="#ffffff" />
                    <Text style={[styles.optionLabel, { color: "#ffffff" }]}>
                      {t("assignModal.confirmRemoveProject")}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    disabled={saving}
                    onPress={() => setConfirmDelete(false)}
                    style={[
                      styles.cancelBtn,
                      {
                        backgroundColor: theme.colors.surface1,
                        borderColor: theme.colors.border,
                      },
                    ]}
                  >
                    <Text style={[styles.optionLabel, { color: theme.colors.foreground }]}>
                      {t("common.cancel")}
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <Pressable
                accessibilityRole="button"
                disabled={saving}
                onPress={() => setConfirmDelete(true)}
                style={[
                  styles.dangerBtn,
                  {
                    backgroundColor: theme.colors.surface1,
                    borderColor: theme.colors.border,
                  },
                ]}
              >
                <Icon name="Trash2" size={14} color={theme.colors.statusDanger} />
                <Text style={[styles.optionLabel, { color: theme.colors.statusDanger }]}>
                  {t("assignModal.removeProject")}
                </Text>
              </Pressable>
            )}
          </View>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

const styles = StyleSheet.create({
  projectCard: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 3,
  },
  projectCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  hostPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
  },
  hostPillText: {
    fontSize: 10,
    fontWeight: "600",
  },
  renameActionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  sectionGroupLabel: {
    fontSize: 11,
    fontWeight: "600",
    marginTop: 2,
  },
  projectName: {
    fontSize: 14,
    fontWeight: "600",
  },
  projectPath: {
    fontSize: 12,
  },
  list: {
    gap: 6,
  },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  optionLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flexShrink: 1,
  },
  iconBadge: {
    width: 26,
    height: 26,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  optionLabel: {
    fontSize: 14,
    fontWeight: "500",
  },
  microTag: {
    fontSize: 11,
  },
  addSectionBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderWidth: 1,
    borderStyle: "dashed",
    borderRadius: 8,
    paddingVertical: 10,
    marginTop: 4,
  },
  addSectionText: {
    fontSize: 13,
    fontWeight: "600",
  },
  dangerBlock: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 12,
    marginTop: 6,
  },
  dangerConfirmBox: {
    gap: 8,
  },
  dangerHint: {
    fontSize: 12,
    lineHeight: 17,
  },
  dangerConfirmRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  dangerBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  dangerConfirmBtn: {
    flex: 1,
    justifyContent: "center",
  },
  cancelBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
  },
});

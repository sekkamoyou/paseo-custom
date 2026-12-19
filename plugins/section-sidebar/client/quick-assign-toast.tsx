import type { PluginProjectSnapshot, PluginTheme } from "@getpaseo/plugin";
import type { ProjectRef } from "@getpaseo/plugin/client";
import { useProject, useTranslation } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  type CategorySection,
  type CategorySettingsValues,
  getSectionColorHex,
  resolveProjectSection,
} from "../shared/categories";
import { messages } from "./i18n";

export interface QuickAssignToastProps {
  projectRef: ProjectRef;
  queueLength: number;
  sections: readonly CategorySection[];
  settings: CategorySettingsValues;
  hostLabel?: string | null;
  theme: PluginTheme;
  saving?: boolean;
  onAssign(project: PluginProjectSnapshot, sectionId: string): void | Promise<void>;
  onDismiss(projectKey: string): void;
  onRequestNewSection?(): void;
}

export function QuickAssignToast({
  projectRef,
  queueLength,
  sections,
  settings,
  hostLabel,
  theme,
  saving = false,
  onAssign,
  onDismiss,
  onRequestNewSection,
}: QuickAssignToastProps) {
  const { t } = useTranslation(messages);
  const project = useProject(projectRef);
  const resolved = project
    ? resolveProjectSection(
        {
          refKey: project.ref.key,
          id: project.ref.id,
          rootPath: project.rootPath,
        },
        settings,
      )
    : null;
  const shouldAutoDismiss =
    resolved !== null &&
    (resolved.sectionId !== null || resolved.source === "manual");
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    if (shouldAutoDismiss) {
      onDismissRef.current(projectRef.key);
    }
  }, [shouldAutoDismiss, projectRef.key]);

  if (!project || !resolved || shouldAutoDismiss) {
    return null;
  }

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: theme.colors.surface1,
          borderTopColor: theme.colors.border,
        },
      ]}
    >
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <Icon name="Sparkles" size={13} color={theme.colors.accent} />
          <Text
            selectable={false}
            numberOfLines={1}
            style={[styles.title, { color: theme.colors.foreground }]}
          >
            {t("quickAssign.title")}
          </Text>
          {queueLength > 1 ? (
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
                {`+${queueLength - 1}`}
              </Text>
            </View>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("quickAssign.dismissLabel")}
          hitSlop={4}
          onPress={() => onDismiss(projectRef.key)}
          style={({ pressed }) => [
            styles.closeBtn,
            {
              backgroundColor: pressed ? theme.colors.surface2 : "transparent",
            },
          ]}
        >
          <Icon name="X" size={13} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>

      <View style={styles.projectRow}>
        <Text
          selectable={false}
          numberOfLines={1}
          style={[styles.projectName, { color: theme.colors.foreground }]}
        >
          {project.displayName}
        </Text>
        {hostLabel ? (
          <View
            style={[
              styles.hostPill,
              { backgroundColor: theme.colors.surface2 },
            ]}
          >
            <Icon name="Server" size={9} color={theme.colors.foregroundMuted} />
            <Text
              selectable={false}
              numberOfLines={1}
              style={[styles.hostPillText, { color: theme.colors.foregroundMuted }]}
            >
              {hostLabel}
            </Text>
          </View>
        ) : null}
      </View>

      {sections.length > 0 ? (
        <View style={styles.chipRow}>
          {sections.map((section) => {
            const colorHex = getSectionColorHex(section.color);
            return (
              <Pressable
                key={section.id}
                accessibilityRole="button"
                accessibilityLabel={t("quickAssign.assignLabel", {
                  project: project.displayName,
                  section: section.name,
                })}
                disabled={saving}
                onPress={() => {
                  void onAssign(project, section.id);
                }}
                style={({ pressed }) => [
                  styles.sectionChip,
                  {
                    backgroundColor: pressed
                      ? `${colorHex}2E`
                      : `${colorHex}18`,
                    borderColor: `${colorHex}66`,
                    opacity: saving ? 0.6 : 1,
                  },
                ]}
              >
                <Icon name={section.icon} size={12} color={colorHex} />
                <Text
                  selectable={false}
                  numberOfLines={1}
                  style={[styles.sectionChipText, { color: theme.colors.foreground }]}
                >
                  {section.name}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : onRequestNewSection ? (
        <Pressable
          accessibilityRole="button"
          disabled={saving}
          onPress={onRequestNewSection}
          style={[
            styles.createSectionBtn,
            {
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface0,
            },
          ]}
        >
          <Icon name="Plus" size={12} color={theme.colors.accent} />
          <Text
            selectable={false}
            style={[styles.createSectionText, { color: theme.colors.accent }]}
          >
            {t("quickAssign.createSection")}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    borderTopWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  },
  titleRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minWidth: 0,
  },
  title: {
    fontSize: 11,
    fontWeight: "600",
    flexShrink: 1,
  },
  countBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 999,
  },
  countText: {
    fontSize: 10,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  closeBtn: {
    width: 20,
    height: 20,
    borderRadius: 5,
    alignItems: "center",
    justifyContent: "center",
  },
  projectRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minWidth: 0,
  },
  projectName: {
    fontSize: 13,
    fontWeight: "700",
    flexShrink: 1,
  },
  hostPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    maxWidth: 100,
  },
  hostPillText: {
    fontSize: 9.5,
    fontWeight: "500",
    flexShrink: 1,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  sectionChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 4,
    maxWidth: 150,
  },
  sectionChipText: {
    fontSize: 11.5,
    fontWeight: "500",
    flexShrink: 1,
  },
  createSectionBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    borderWidth: 1,
    borderStyle: "dashed",
    borderRadius: 6,
    paddingVertical: 6,
  },
  createSectionText: {
    fontSize: 12,
    fontWeight: "600",
  },
});

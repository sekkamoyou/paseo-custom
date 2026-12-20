import type { PluginProjectSnapshot, PluginTheme } from "@getpaseo/plugin";
import type { PluginSurfaceProps, ProjectRef } from "@getpaseo/plugin/client";
import { useHosts, useProject, useProjects, useTranslation } from "@getpaseo/plugin/client";
import {
  Icon,
  Loading,
  ScrollView,
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
  TextInput,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  type CategorySection,
  type CategorySettingsValues,
  extractParentDirectory,
  formatShortPath,
  getSectionColorHex,
  resolveProjectCustomIcon,
  resolveProjectSection,
} from "../shared/categories";
import { AssignProjectModal } from "./assign-modal";
import { messages } from "./i18n";
import { ProjectIcon } from "./project-icon";
import { SectionModal } from "./section-modal";
import { useCategorySettings } from "./use-category-settings";

interface ProjectAssignmentRowProps {
  projectRef: ProjectRef;
  hostLabel?: string | null;
  settings: CategorySettingsValues;
  theme: PluginTheme;
  onAssign(project: PluginProjectSnapshot): void;
}

function ProjectAssignmentRow({
  projectRef,
  hostLabel,
  settings,
  theme,
  onAssign,
}: ProjectAssignmentRowProps) {
  const { t } = useTranslation(messages);
  const project = useProject(projectRef);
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
  const section = resolved.sectionId
    ? settings.sections.find((item) => item.id === resolved.sectionId) ?? null
    : null;
  const colorHex = section ? getSectionColorHex(section.color) : theme.colors.foregroundMuted;
  const pathHint = formatShortPath(project.rootPath);
  const hint = hostLabel ? `[${hostLabel}] ${pathHint}` : pathHint;
  const customIcon = resolveProjectCustomIcon(
    { refKey: project.ref.key, id: project.ref.id },
    settings,
  );

  return (
    <SettingsRow label={project.displayName} hint={hint}>
      <View style={styles.projectRowTrailing}>
        <ProjectIcon project={project} size={20} customIcon={customIcon} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("settings.changeProjectSectionLabel", {
            name: project.displayName,
          })}
          onPress={() => onAssign(project)}
          style={({ pressed }) => [
            styles.sectionChipButton,
            {
              backgroundColor: pressed ? theme.colors.surface2 : theme.colors.surface1,
              borderColor: section ? colorHex : theme.colors.border,
            },
          ]}
        >
          <Icon
            name={section ? section.icon : "Inbox"}
            size={13}
            color={colorHex}
          />
          <Text style={[styles.sectionChipText, { color: theme.colors.foreground }]}>
            {section ? section.name : t("common.unassigned")}
            {resolved.source === "auto" ? t("settings.autoSuffix") : ""}
          </Text>
          <Icon name="ChevronDown" size={12} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
    </SettingsRow>
  );
}

export function CategoriesSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const { t } = useTranslation(messages);
  const hosts = useHosts();
  const category = useCategorySettings();
  const projectRefs = useProjects({ orderBy: ["displayName", "asc"] });
  const parentDirectoryGroups = useProjects({
    groupBy: (project) => extractParentDirectory(project.rootPath),
  });

  const hostLabelById = useMemo(() => {
    const map = new Map<string, string>();
    for (const host of hosts) {
      map.set(host.serverId, host.label);
    }
    return map;
  }, [hosts]);

  const [sectionModalOpen, setSectionModalOpen] = useState(false);
  const [editingSection, setEditingSection] = useState<CategorySection | null>(null);
  const [assignModalProject, setAssignModalProject] =
    useState<PluginProjectSnapshot | null>(null);
  const [pendingAssignProject, setPendingAssignProject] =
    useState<PluginProjectSnapshot | null>(null);

  const [rulePathDefault, setRulePathDefault] = useState("");
  const [rulePathInputKey, setRulePathInputKey] = useState(0);
  const rulePathRef = useRef("");
  const [hasRulePath, setHasRulePath] = useState(false);
  const [ruleSectionId, setRuleSectionId] = useState<string>("");

  const setRulePathInput = (next: string) => {
    rulePathRef.current = next;
    setRulePathDefault(next);
    setHasRulePath(next.trim().length > 0);
    setRulePathInputKey((key) => key + 1);
  };

  useEffect(() => {
    const sections = category.values.sections;
    if (
      sections.length > 0 &&
      !sections.some((section) => section.id === ruleSectionId)
    ) {
      setRuleSectionId(sections[0].id);
    }
  }, [category.values.sections, ruleSectionId]);

  const suggestedPrefixes = useMemo(() => {
    return parentDirectoryGroups
      .filter((group) => group.key && group.key !== "/")
      .sort((a, b) => b.items.length - a.items.length)
      .slice(0, 6)
      .map((group) => ({
        raw: group.key,
        short: formatShortPath(group.key),
        count: group.items.length,
      }));
  }, [parentDirectoryGroups]);

  if (category.state.status === "loading") {
    return <Loading />;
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
      <SettingsSection title={t("settings.applySectionTitle")}>
        <SettingsCard>
          <SettingsRow
            label={t("settings.applyLabel")}
            hint={t("settings.applyHint")}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title={t("settings.sectionsTitle")}
        trailing={
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setEditingSection(null);
              setPendingAssignProject(null);
              setSectionModalOpen(true);
            }}
            style={({ pressed }) => [
              styles.addBtn,
              {
                backgroundColor: pressed ? theme.colors.surface2 : theme.colors.accent,
              },
            ]}
          >
            <Icon name="Plus" size={13} color={theme.colors.accentForeground} />
            <Text style={[styles.addBtnText, { color: theme.colors.accentForeground }]}>
              {t("settings.addSection")}
            </Text>
          </Pressable>
        }
      >
        <SettingsCard>
          {category.values.sections.length === 0 ? (
            <SettingsRow
              label={t("settings.noSectionsLabel")}
              hint={t("settings.noSectionsHint")}
            />
          ) : (
            category.values.sections.map((section, index) => {
              const colorHex = getSectionColorHex(section.color);
              const isFirst = index === 0;
              const isLast = index === category.values.sections.length - 1;
              return (
                <SettingsRow key={section.id} label={section.name}>
                  <View style={styles.sectionControls}>
                    <View style={[styles.colorBadge, { backgroundColor: `${colorHex}22` }]}>
                      <Icon name={section.icon} size={14} color={colorHex} />
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("settings.moveUpLabel")}
                      disabled={isFirst || category.isSaving}
                      onPress={() => void category.moveSection(section.id, "up")}
                      style={[
                        styles.smallIconBtn,
                        {
                          opacity: isFirst ? 0.3 : 1,
                          borderColor: theme.colors.border,
                        },
                      ]}
                    >
                      <Icon name="ArrowUp" size={13} color={theme.colors.foreground} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("settings.moveDownLabel")}
                      disabled={isLast || category.isSaving}
                      onPress={() => void category.moveSection(section.id, "down")}
                      style={[
                        styles.smallIconBtn,
                        {
                          opacity: isLast ? 0.3 : 1,
                          borderColor: theme.colors.border,
                        },
                      ]}
                    >
                      <Icon name="ArrowDown" size={13} color={theme.colors.foreground} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("sidebar.editSectionLabel", {
                        title: section.name,
                      })}
                      onPress={() => {
                        setEditingSection(section);
                        setPendingAssignProject(null);
                        setSectionModalOpen(true);
                      }}
                      style={[
                        styles.smallTextBtn,
                        {
                          borderColor: theme.colors.border,
                          backgroundColor: theme.colors.surface1,
                        },
                      ]}
                    >
                      <Text style={[styles.smallTextBtnLabel, { color: theme.colors.foreground }]}>
                        {t("common.edit")}
                      </Text>
                    </Pressable>
                  </View>
                </SettingsRow>
              );
            })
          )}
          <SettingsSwitch
            label={t("settings.showEmptyLabel")}
            hint={t("settings.showEmptyHint")}
            value={category.values.showEmptySections}
            disabled={category.isSaving}
            onValueChange={(next) => void category.setShowEmptySections(next)}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settings.autoTitle")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("settings.autoEnableLabel")}
            hint={t("settings.autoEnableHint")}
            value={category.values.autoCategorizeEnabled}
            disabled={category.isSaving}
            onValueChange={(next) => void category.setAutoCategorizeEnabled(next)}
          />

          {category.values.autoCategorizeEnabled ? (
            <>
              {category.values.autoRules.map((rule) => {
                const target = category.values.sections.find(
                  (section) => section.id === rule.sectionId,
                );
                const colorHex = target
                  ? getSectionColorHex(target.color)
                  : theme.colors.foregroundMuted;

                return (
                  <SettingsRow
                    key={rule.id}
                    label={rule.pathPrefix}
                    hint={
                      target
                        ? t("settings.ruleTargetHint", { section: target.name })
                        : t("settings.ruleMissingTarget")
                    }
                  >
                    <View style={styles.ruleTrailing}>
                      {target ? (
                        <View
                          style={[
                            styles.ruleSectionTag,
                            {
                              borderColor: colorHex,
                              backgroundColor: `${colorHex}18`,
                            },
                          ]}
                        >
                          <Icon name={target.icon} size={12} color={colorHex} />
                          <Text
                            style={[
                              styles.ruleSectionTagText,
                              { color: theme.colors.foreground },
                            ]}
                          >
                            {target.name}
                          </Text>
                        </View>
                      ) : null}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t("settings.deleteRuleLabel")}
                        disabled={category.isSaving}
                        onPress={() => void category.deleteAutoRule(rule.id)}
                        style={[
                          styles.smallIconBtn,
                          { borderColor: theme.colors.border },
                        ]}
                      >
                        <Icon name="Trash2" size={13} color={theme.colors.statusDanger} />
                      </Pressable>
                    </View>
                  </SettingsRow>
                );
              })}

              <View
                style={[
                  styles.addRuleBox,
                  { borderTopColor: theme.colors.border },
                ]}
              >
                <Text style={[styles.subLabel, { color: theme.colors.foregroundMuted }]}>
                  {t("settings.addRuleTitle")}
                </Text>

                {suggestedPrefixes.length > 0 ? (
                  <View style={styles.suggestionBlock}>
                    <Text style={[styles.hintTiny, { color: theme.colors.foregroundMuted }]}>
                      {t("settings.suggestedPathsHint")}
                    </Text>
                    <View style={styles.chipWrap}>
                      {suggestedPrefixes.map((item) => (
                        <Pressable
                          key={item.raw}
                          accessibilityRole="button"
                          onPress={() => setRulePathInput(item.short)}
                          style={[
                            styles.suggestionChip,
                            {
                              backgroundColor: theme.colors.surface1,
                              borderColor: theme.colors.border,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.suggestionText,
                              { color: theme.colors.foreground },
                            ]}
                          >
                            {item.short} ({item.count})
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                ) : null}

                <TextInput
                  key={rulePathInputKey}
                  defaultValue={rulePathDefault}
                  onChangeText={(next) => {
                    rulePathRef.current = next;
                    setHasRulePath(next.trim().length > 0);
                  }}
                  placeholder={t("settings.pathPrefixPlaceholder")}
                  placeholderTextColor={theme.colors.foregroundMuted}
                  style={[
                    styles.input,
                    {
                      color: theme.colors.foreground,
                      backgroundColor: theme.colors.surface1,
                      borderColor: theme.colors.border,
                    },
                  ]}
                />

                {category.values.sections.length > 0 ? (
                  <View style={styles.chipWrap}>
                    {category.values.sections.map((section) => {
                      const selected = section.id === ruleSectionId;
                      const colorHex = getSectionColorHex(section.color);
                      return (
                        <Pressable
                          key={section.id}
                          accessibilityRole="button"
                          onPress={() => setRuleSectionId(section.id)}
                          style={[
                            styles.targetChip,
                            {
                              backgroundColor: selected
                                ? theme.colors.surface2
                                : theme.colors.surface1,
                              borderColor: selected ? colorHex : theme.colors.border,
                            },
                          ]}
                        >
                          <Icon name={section.icon} size={13} color={colorHex} />
                          <Text
                            style={[
                              styles.targetChipText,
                              { color: theme.colors.foreground },
                            ]}
                          >
                            {section.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}

                <Pressable
                  accessibilityRole="button"
                  disabled={!hasRulePath || !ruleSectionId || category.isSaving}
                  onPress={async () => {
                    const ok = await category.addAutoRule({
                      pathPrefix: rulePathRef.current.trim(),
                      sectionId: ruleSectionId,
                    });
                    if (ok) {
                      setRulePathInput("");
                    }
                  }}
                  style={[
                    styles.submitRuleBtn,
                    {
                      backgroundColor:
                        !hasRulePath || !ruleSectionId || category.isSaving
                          ? theme.colors.surface2
                          : theme.colors.accent,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.submitRuleBtnText,
                      {
                        color:
                          !hasRulePath || !ruleSectionId || category.isSaving
                            ? theme.colors.foregroundMuted
                            : theme.colors.accentForeground,
                      },
                    ]}
                  >
                    {t("settings.addRuleButton")}
                  </Text>
                </Pressable>
              </View>
            </>
          ) : null}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settings.projectsTitle")}>
        <SettingsCard>
          {projectRefs.length === 0 ? (
            <SettingsRow
              label={t("settings.noProjectsLabel")}
              hint={t("settings.noProjectsHint")}
            />
          ) : (
            projectRefs.map((projectRef) => (
              <ProjectAssignmentRow
                key={projectRef.key}
                projectRef={projectRef}
                hostLabel={
                  hosts.length > 1
                    ? hostLabelById.get(projectRef.hostId) ?? projectRef.hostId
                    : null
                }
                settings={category.values}
                theme={theme}
                onAssign={setAssignModalProject}
              />
            ))
          )}
        </SettingsCard>
      </SettingsSection>

      <SectionModal
        open={sectionModalOpen}
        onOpenChange={(open) => {
          setSectionModalOpen(open);
          if (!open) {
            setEditingSection(null);
            setPendingAssignProject(null);
          }
        }}
        theme={theme}
        initialSection={editingSection}
        saving={category.isSaving}
        onSave={async (input) => {
          if (editingSection) {
            const ok = await category.updateSection(editingSection.id, input);
            if (ok) {
              setSectionModalOpen(false);
              setEditingSection(null);
            }
            return;
          }
          const createdId = await category.addSection(input);
          if (createdId) {
            if (pendingAssignProject) {
              await category.assignProject(
                {
                  refKey: pendingAssignProject.ref.key,
                  id: pendingAssignProject.ref.id,
                },
                { kind: "section", sectionId: createdId },
              );
              setPendingAssignProject(null);
            }
            setSectionModalOpen(false);
          }
        }}
        onDelete={
          editingSection
            ? async (sectionId) => {
                const ok = await category.deleteSection(sectionId);
                if (ok) {
                  setSectionModalOpen(false);
                  setEditingSection(null);
                }
              }
            : undefined
        }
      />

      <AssignProjectModal
        open={assignModalProject !== null}
        onOpenChange={(open) => {
          if (!open) {
            setAssignModalProject(null);
          }
        }}
        theme={theme}
        project={assignModalProject}
        settings={category.values}
        saving={category.isSaving}
        onSelectSection={async (sectionId) => {
          if (!assignModalProject) {
            return;
          }
          const ok = await category.assignProject(
            {
              refKey: assignModalProject.ref.key,
              id: assignModalProject.ref.id,
            },
            { kind: "section", sectionId },
          );
          if (ok) {
            setAssignModalProject(null);
          }
        }}
        onClearAssignment={async () => {
          if (!assignModalProject) {
            return;
          }
          const ok = await category.assignProject(
            {
              refKey: assignModalProject.ref.key,
              id: assignModalProject.ref.id,
            },
            { kind: "clear" },
          );
          if (ok) {
            setAssignModalProject(null);
          }
        }}
        onPinUnassigned={async () => {
          if (!assignModalProject) {
            return;
          }
          const ok = await category.assignProject(
            {
              refKey: assignModalProject.ref.key,
              id: assignModalProject.ref.id,
            },
            { kind: "explicit-unassigned" },
          );
          if (ok) {
            setAssignModalProject(null);
          }
        }}
        onRequestNewSection={() => {
          const target = assignModalProject;
          setAssignModalProject(null);
          setEditingSection(null);
          setPendingAssignProject(target);
          setSectionModalOpen(true);
        }}
      />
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
  addBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  addBtnText: {
    fontSize: 12,
    fontWeight: "600",
  },
  sectionControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  colorBadge: {
    width: 26,
    height: 26,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  smallIconBtn: {
    width: 28,
    height: 28,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  smallTextBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
  },
  smallTextBtnLabel: {
    fontSize: 12,
    fontWeight: "500",
  },
  projectRowTrailing: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  sectionChipButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  sectionChipText: {
    fontSize: 12,
    fontWeight: "500",
  },
  ruleTrailing: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  ruleSectionTag: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  ruleSectionTagText: {
    fontSize: 12,
    fontWeight: "500",
  },
  addRuleBox: {
    padding: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  subLabel: {
    fontSize: 12,
    fontWeight: "600",
  },
  suggestionBlock: {
    gap: 6,
  },
  hintTiny: {
    fontSize: 11,
  },
  chipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  suggestionChip: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  suggestionText: {
    fontSize: 11,
    fontWeight: "500",
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
  },
  targetChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  targetChipText: {
    fontSize: 12,
    fontWeight: "500",
  },
  submitRuleBtn: {
    alignSelf: "flex-start",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  submitRuleBtnText: {
    fontSize: 13,
    fontWeight: "600",
  },
});

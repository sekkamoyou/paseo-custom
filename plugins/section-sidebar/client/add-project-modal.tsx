import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginHostSummary } from "@getpaseo/plugin/client";
import { useRpc, useTranslation } from "@getpaseo/plugin/client";
import {
  Icon,
  Modal,
  ScrollView,
  TextInput,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import {
  type CategorySection,
  formatShortPath,
  getSectionColorHex,
} from "../shared/categories";
import {
  projectDirectoriesListRpc,
  projectDirectoryPickRpc,
} from "../shared/rpc";
import { messages } from "./i18n";

interface DirectoryEntry {
  readonly name: string;
  readonly path: string;
  readonly isGitRepo: boolean;
}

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
  compact?: boolean;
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
  compact = false,
  onSubmit,
}: AddProjectModalProps) {
  const { t } = useTranslation(messages);
  const listProjectDirectories = useRpc(projectDirectoriesListRpc);
  const pickProjectDirectory = useRpc(projectDirectoryPickRpc);
  const [initialPath, setInitialPath] = useState("");
  const [inputKey, setInputKey] = useState(0);
  const pathRef = useRef("");
  const [hasPath, setHasPath] = useState(false);
  const [selectedHostId, setSelectedHostId] = useState<string | null>(null);
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(
    initialSectionId,
  );

  const [browserOpen, setBrowserOpen] = useState(false);
  const [browseLoading, setBrowseLoading] = useState(false);
  const [browseCurrentPath, setBrowseCurrentPath] = useState<string | null>(null);
  const [browseParentPath, setBrowseParentPath] = useState<string | null>(null);
  const [browseHomePath, setBrowseHomePath] = useState<string | null>(null);
  const [browseEntries, setBrowseEntries] = useState<readonly DirectoryEntry[]>([]);
  const [browseTruncated, setBrowseTruncated] = useState(false);
  const [browseRemoteUnsupported, setBrowseRemoteUnsupported] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState("");
  const [filterKey, setFilterKey] = useState(0);
  const [showHidden, setShowHidden] = useState(false);
  const [pickingDirectory, setPickingDirectory] = useState(false);
  const browseRequestIdRef = useRef(0);
  const pickRequestIdRef = useRef(0);
  const lastBrowseHostIdRef = useRef<string | null>(null);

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
      browseRequestIdRef.current += 1;
      setBrowserOpen(false);
      setBrowseLoading(false);
      setBrowseCurrentPath(null);
      setBrowseParentPath(null);
      setBrowseHomePath(null);
      setBrowseEntries([]);
      setBrowseTruncated(false);
      setBrowseRemoteUnsupported(false);
      setBrowseError(null);
      setFilterQuery("");
      setFilterKey((key) => key + 1);
      setShowHidden(false);
      pickRequestIdRef.current += 1;
      setPickingDirectory(false);
    }
    wasOpenRef.current = open;
  }, [open, defaultHostId, firstHostId, initialSectionId]);

  useEffect(() => {
    if (!open) {
      pickRequestIdRef.current += 1;
      setPickingDirectory(false);
    }
  }, [open]);

  const selectedHost = selectedHostId
    ? hosts.find((host) => host.serverId === selectedHostId) ?? null
    : null;
  const suggestionHostId = selectedHost?.serverId ?? selectedHostId ?? firstHostId;
  const baseSuggestions = suggestionHostId
    ? basePathSuggestionsByHost.get(suggestionHostId) ?? []
    : [];

  const applyPathToInput = (nextPath: string) => {
    pathRef.current = nextPath;
    setInitialPath(nextPath);
    setHasPath(nextPath.trim().length > 0);
    setInputKey((key) => key + 1);
  };

  const browseToPath = async (
    requestedPath: string | undefined,
    showHiddenOverride: boolean = showHidden,
  ) => {
    const requestId = browseRequestIdRef.current + 1;
    browseRequestIdRef.current = requestId;
    setFilterQuery("");
    setFilterKey((key) => key + 1);
    setBrowseLoading(true);
    setBrowseError(null);
    try {
      const result = await listProjectDirectories({
        path: requestedPath,
        hostId: selectedHostId ?? undefined,
        showHidden: showHiddenOverride,
      });
      if (browseRequestIdRef.current !== requestId) {
        return;
      }
      setBrowseCurrentPath(result.currentPath);
      setBrowseParentPath(result.parentPath);
      setBrowseHomePath(result.homePath);
      setBrowseEntries(result.entries);
      setBrowseTruncated(result.truncated);
      setBrowseRemoteUnsupported(result.remoteUnsupported);
      setBrowseError(result.ok ? null : result.error ?? "NOT_A_DIRECTORY");
    } catch (error) {
      if (browseRequestIdRef.current !== requestId) {
        return;
      }
      setBrowseCurrentPath(null);
      setBrowseParentPath(null);
      setBrowseHomePath(null);
      setBrowseEntries([]);
      setBrowseTruncated(false);
      setBrowseRemoteUnsupported(false);
      setBrowseError(
        error instanceof Error ? error.message : "NOT_A_DIRECTORY",
      );
    } finally {
      if (browseRequestIdRef.current === requestId) {
        setBrowseLoading(false);
      }
    }
  };

  useEffect(() => {
    if (!browserOpen) {
      lastBrowseHostIdRef.current = selectedHostId;
      return;
    }
    if (lastBrowseHostIdRef.current === selectedHostId) {
      return;
    }
    lastBrowseHostIdRef.current = selectedHostId;
    void browseToPath(pathRef.current.trim() || baseSuggestions[0] || undefined);
  }, [selectedHostId, browserOpen]);

  const canUseOsFolderPicker = Platform.OS === "web" && !compact;

  const openInlineBrowser = () => {
    setBrowserOpen(true);
    void browseToPath(pathRef.current.trim() || baseSuggestions[0] || undefined);
  };

  const handleToggleBrowser = () => {
    if (browserOpen) {
      browseRequestIdRef.current += 1;
      setBrowseLoading(false);
      setBrowserOpen(false);
      return;
    }
    if (!canUseOsFolderPicker) {
      openInlineBrowser();
      return;
    }
    if (pickingDirectory) {
      return;
    }
    const requestId = pickRequestIdRef.current + 1;
    pickRequestIdRef.current = requestId;
    setPickingDirectory(true);
    void (async () => {
      try {
        const result = await pickProjectDirectory({
          initialPath: pathRef.current.trim() || baseSuggestions[0] || undefined,
          hostId: selectedHostId ?? undefined,
          prompt: t("addProjectModal.title"),
        });
        if (pickRequestIdRef.current !== requestId) {
          return;
        }
        if (result.ok && result.path) {
          applyPathToInput(result.path);
          return;
        }
        if (result.cancelled) {
          return;
        }
        openInlineBrowser();
      } catch {
        if (pickRequestIdRef.current !== requestId) {
          return;
        }
        openInlineBrowser();
      } finally {
        if (pickRequestIdRef.current === requestId) {
          setPickingDirectory(false);
        }
      }
    })();
  };

  const navigateBrowserTo = (targetPath: string) => {
    applyPathToInput(targetPath);
    void browseToPath(targetPath);
  };

  const selectBrowserFolder = (folderPath: string) => {
    applyPathToInput(folderPath);
    browseRequestIdRef.current += 1;
    setBrowseLoading(false);
    setBrowserOpen(false);
  };

  const handleToggleHidden = () => {
    const nextShowHidden = !showHidden;
    setShowHidden(nextShowHidden);
    if (browserOpen) {
      void browseToPath(
        browseCurrentPath ?? pathRef.current.trim() ?? undefined,
        nextShowHidden,
      );
    }
  };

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

  const normalizedFilter = filterQuery.trim().toLowerCase();
  const filteredBrowseEntries = normalizedFilter
    ? browseEntries.filter((entry) =>
        entry.name.toLowerCase().includes(normalizedFilter),
      )
    : browseEntries;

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
          <View style={styles.pathRow}>
            <TextInput
              key={inputKey}
              defaultValue={initialPath}
              onChangeText={(next) => {
                pathRef.current = next;
                setHasPath(next.trim().length > 0);
              }}
              placeholder={t("addProjectModal.pathPlaceholder")}
              placeholderTextColor={theme.colors.foregroundMuted}
              autoFocus={!browserOpen && !hasPath}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              onSubmitEditing={() => {
                void handleSubmit();
              }}
              style={[
                styles.input,
                styles.pathInput,
                {
                  color: theme.colors.foreground,
                  backgroundColor: theme.colors.surface1,
                  borderColor: theme.colors.border,
                },
              ]}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                browserOpen
                  ? t("addProjectModal.browseClose")
                  : t("addProjectModal.browse")
              }
              disabled={saving || pickingDirectory}
              onPress={handleToggleBrowser}
              style={({ pressed }) => [
                styles.browseButton,
                {
                  opacity: saving || pickingDirectory ? 0.5 : 1,
                  backgroundColor: browserOpen
                    ? theme.colors.surface2
                    : pressed
                      ? theme.colors.surface2
                      : theme.colors.surface1,
                  borderColor: browserOpen
                    ? theme.colors.accent
                    : theme.colors.border,
                },
              ]}
            >
              <Icon
                name="FolderOpen"
                size={14}
                color={
                  browserOpen
                    ? theme.colors.accent
                    : theme.colors.foregroundMuted
                }
              />
              <Text
                selectable={false}
                style={[
                  styles.browseButtonText,
                  {
                    color: browserOpen
                      ? theme.colors.accent
                      : theme.colors.foreground,
                  },
                ]}
              >
                {browserOpen
                  ? t("addProjectModal.browseClose")
                  : t("addProjectModal.browse")}
              </Text>
            </Pressable>
          </View>

          {browserOpen ? (
            <View
              style={[
                styles.browserPanel,
                {
                  backgroundColor: theme.colors.surface1,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <View style={styles.browserHeader}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("addProjectModal.browseUpLabel")}
                  disabled={!browseParentPath || browseLoading}
                  onPress={() => {
                    if (browseParentPath) {
                      navigateBrowserTo(browseParentPath);
                    }
                  }}
                  style={({ pressed }) => [
                    styles.browserIconBtn,
                    {
                      opacity: !browseParentPath || browseLoading ? 0.35 : 1,
                      backgroundColor: pressed
                        ? theme.colors.surface2
                        : "transparent",
                    },
                  ]}
                >
                  <Icon name="ArrowUp" size={13} color={theme.colors.foreground} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("addProjectModal.browseHomeLabel")}
                  onPress={() => navigateBrowserTo(browseHomePath ?? "~")}
                  style={({ pressed }) => [
                    styles.browserIconBtn,
                    {
                      backgroundColor: pressed
                        ? theme.colors.surface2
                        : "transparent",
                    },
                  ]}
                >
                  <Icon name="Home" size={13} color={theme.colors.foreground} />
                </Pressable>
                <Text
                  selectable={false}
                  numberOfLines={1}
                  style={[
                    styles.browserPathText,
                    { color: theme.colors.foreground },
                  ]}
                >
                  {browseCurrentPath ? formatShortPath(browseCurrentPath) : ""}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("addProjectModal.browseHiddenLabel")}
                  onPress={handleToggleHidden}
                  style={({ pressed }) => [
                    styles.browserIconBtn,
                    {
                      backgroundColor: pressed
                        ? theme.colors.surface2
                        : "transparent",
                    },
                  ]}
                >
                  <Icon
                    name={showHidden ? "Eye" : "EyeOff"}
                    size={13}
                    color={
                      showHidden
                        ? theme.colors.accent
                        : theme.colors.foregroundMuted
                    }
                  />
                </Pressable>
              </View>

              <TextInput
                key={filterKey}
                defaultValue=""
                onChangeText={setFilterQuery}
                placeholder={t("addProjectModal.browseFilterPlaceholder")}
                placeholderTextColor={theme.colors.foregroundMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={[
                  styles.browserFilterInput,
                  {
                    color: theme.colors.foreground,
                    backgroundColor: theme.colors.surface2,
                    borderColor: theme.colors.border,
                  },
                ]}
              />

              <ScrollView
                style={{ maxHeight: 210 }}
                nestedScrollEnabled
                keyboardShouldPersistTaps="handled"
              >
                {browseLoading ? (
                  <Text
                    style={[
                      styles.browserMessage,
                      { color: theme.colors.foregroundMuted },
                    ]}
                  >
                    {t("addProjectModal.browseLoading")}
                  </Text>
                ) : browseRemoteUnsupported ? (
                  <Text
                    style={[
                      styles.browserMessage,
                      { color: theme.colors.foregroundMuted },
                    ]}
                  >
                    {t("addProjectModal.browseRemoteHint")}
                  </Text>
                ) : browseError ? (
                  <Text
                    style={[
                      styles.browserMessage,
                      { color: theme.colors.foregroundMuted },
                    ]}
                  >
                    {t("addProjectModal.browseError")}
                  </Text>
                ) : filteredBrowseEntries.length === 0 ? (
                  <Text
                    style={[
                      styles.browserMessage,
                      { color: theme.colors.foregroundMuted },
                    ]}
                  >
                    {t("addProjectModal.browseEmpty")}
                  </Text>
                ) : (
                  filteredBrowseEntries.map((entry) => (
                    <View
                      key={entry.path}
                      style={[
                        styles.browserRow,
                        { borderBottomColor: theme.colors.border },
                      ]}
                    >
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={entry.path}
                        onPress={() => navigateBrowserTo(entry.path)}
                        style={({ pressed }) => [
                          styles.browserRowMain,
                          { opacity: pressed ? 0.75 : 1 },
                        ]}
                      >
                        <Icon
                          name={entry.isGitRepo ? "FolderGit2" : "Folder"}
                          size={14}
                          color={
                            entry.isGitRepo
                              ? theme.colors.accent
                              : theme.colors.foregroundMuted
                          }
                        />
                        <Text
                          selectable={false}
                          numberOfLines={1}
                          style={[
                            styles.browserRowName,
                            { color: theme.colors.foreground },
                          ]}
                        >
                          {entry.name}
                        </Text>
                        <Icon
                          name="ChevronRight"
                          size={13}
                          color={theme.colors.foregroundMuted}
                        />
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t(
                          "addProjectModal.browseSelectLabel",
                          { name: entry.name },
                        )}
                        hitSlop={4}
                        onPress={() => selectBrowserFolder(entry.path)}
                        style={({ pressed }) => [
                          styles.browserSelectBtn,
                          {
                            backgroundColor: pressed
                              ? theme.colors.surface2
                              : "transparent",
                          },
                        ]}
                      >
                        <Icon
                          name="Check"
                          size={14}
                          color={theme.colors.accent}
                        />
                      </Pressable>
                    </View>
                  ))
                )}
              </ScrollView>

              {browseTruncated ? (
                <Text
                  style={[
                    styles.browserTruncatedText,
                    { color: theme.colors.foregroundMuted },
                  ]}
                >
                  {t("addProjectModal.browseTruncated", {
                    count: browseEntries.length,
                  })}
                </Text>
              ) : null}
            </View>
          ) : null}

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
                      applyPathToInput(suggestion);
                      if (browserOpen) {
                        void browseToPath(suggestion);
                      }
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
  pathRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  pathInput: {
    flex: 1,
    minWidth: 0,
  },
  browseButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 10,
  },
  browseButtonText: {
    fontSize: 12,
    fontWeight: "600",
  },
  browserPanel: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
    gap: 6,
  },
  browserHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  browserIconBtn: {
    width: 24,
    height: 24,
    borderRadius: 5,
    alignItems: "center",
    justifyContent: "center",
  },
  browserPathText: {
    flex: 1,
    minWidth: 0,
    fontSize: 11,
    fontWeight: "600",
  },
  browserFilterInput: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    fontSize: 12,
  },
  browserMessage: {
    fontSize: 11,
    lineHeight: 16,
    paddingHorizontal: 4,
    paddingVertical: 8,
  },
  browserRow: {
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  browserRowMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 4,
    paddingVertical: 7,
  },
  browserRowName: {
    flexShrink: 1,
    fontSize: 12,
  },
  browserSelectBtn: {
    width: 24,
    height: 24,
    borderRadius: 5,
    alignItems: "center",
    justifyContent: "center",
  },
  browserTruncatedText: {
    fontSize: 10,
    paddingHorizontal: 4,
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

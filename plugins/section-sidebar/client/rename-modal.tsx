import type {
  PluginAgentSnapshot,
  PluginProjectSnapshot,
  PluginTheme,
  PluginWorkspaceSnapshot,
} from "@getpaseo/plugin";
import { usePaseo, useRpc, useTranslation } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { formatShortPath } from "../shared/categories";
import { agentRenameRpc, projectRenameRpc } from "../shared/rpc";
import { messages } from "./i18n";

export interface ProjectRenameModalProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  theme: PluginTheme;
  project: PluginProjectSnapshot | null;
}

export function ProjectRenameModal({
  open,
  onOpenChange,
  theme,
  project,
}: ProjectRenameModalProps) {
  const { t } = useTranslation(messages);
  const renameProject = useRpc(projectRenameRpc);
  const toast = useToast();
  const [defaultValue, setDefaultValue] = useState("");
  const [inputKey, setInputKey] = useState(0);
  const textRef = useRef("");
  const [hasText, setHasText] = useState(false);
  const [saving, setSaving] = useState(false);
  const wasOpenRef = useRef(false);
  const lastProjectIdRef = useRef<string | null>(null);
  const isOpen = open && project !== null;

  useEffect(() => {
    const projectId = project?.ref.id ?? null;
    const shouldReset =
      isOpen &&
      (!wasOpenRef.current || projectId !== lastProjectIdRef.current);
    if (shouldReset && project) {
      const nextName = project.displayName;
      textRef.current = nextName;
      setDefaultValue(nextName);
      setHasText(nextName.trim().length > 0);
      setInputKey((key) => key + 1);
      setSaving(false);
    }
    wasOpenRef.current = isOpen;
    lastProjectIdRef.current = isOpen ? projectId : null;
  }, [isOpen, project?.ref.id, project?.displayName]);

  if (!project) {
    return null;
  }

  const handleSave = async (customName: string | null) => {
    setSaving(true);
    try {
      const result = await renameProject({
        projectId: project.ref.id,
        customName,
        hostId: project.hostId,
      });
      if (!result.ok) {
        toast.error(
          result.error === "REMOTE_UNSUPPORTED"
            ? t("toast.remoteProjectRenameUnsupported")
            : result.error ?? t("toast.projectRenameFailed"),
        );
        return;
      }
      toast.show(
        customName ? t("toast.projectRenamed") : t("toast.projectNameReset"),
        { variant: "success", durationMs: 2000 },
      );
      onOpenChange(false);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : t("toast.projectRenameFailed"),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={t("renameModal.projectTitle")} open={open} onOpenChange={onOpenChange}>
      <Modal.Content>
        <View style={styles.field}>
          <Text style={[styles.subPath, { color: theme.colors.foregroundMuted }]}>
            {formatShortPath(project.rootPath)}
          </Text>
          <TextInput
            key={inputKey}
            defaultValue={defaultValue}
            onChangeText={(next) => {
              textRef.current = next;
              setHasText(next.trim().length > 0);
            }}
            placeholder={t("renameModal.projectPlaceholder")}
            placeholderTextColor={theme.colors.foregroundMuted}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={() => {
              const trimmed = textRef.current.trim();
              if (trimmed && !saving) {
                void handleSave(trimmed);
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

        <View style={styles.footer}>
          <Pressable
            accessibilityRole="button"
            disabled={saving}
            onPress={() => void handleSave(null)}
            style={[
              styles.button,
              {
                backgroundColor: theme.colors.surface1,
                borderWidth: 1,
                borderColor: theme.colors.border,
              },
            ]}
          >
            <Text style={[styles.buttonText, { color: theme.colors.foregroundMuted }]}>
              {t("common.resetDefaultName")}
            </Text>
          </Pressable>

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
                {t("common.cancel")}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={!hasText || saving}
              onPress={() => void handleSave(textRef.current.trim())}
              style={[
                styles.button,
                {
                  backgroundColor:
                    !hasText || saving ? theme.colors.surface2 : theme.colors.accent,
                },
              ]}
            >
              <Text
                style={[
                  styles.buttonText,
                  {
                    color:
                      !hasText || saving
                        ? theme.colors.foregroundMuted
                        : theme.colors.accentForeground,
                  },
                ]}
              >
                {t("common.save")}
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}

export interface WorkspaceActionsModalProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  theme: PluginTheme;
  workspace: PluginWorkspaceSnapshot | null;
  onOpenInSplit?(): boolean;
}

export function WorkspaceActionsModal({
  open,
  onOpenChange,
  theme,
  workspace,
  onOpenInSplit,
}: WorkspaceActionsModalProps) {
  const { t } = useTranslation(messages);
  const paseo = usePaseo();
  const toast = useToast();
  const [defaultValue, setDefaultValue] = useState("");
  const [inputKey, setInputKey] = useState(0);
  const textRef = useRef("");
  const [hasText, setHasText] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const wasOpenRef = useRef(false);
  const lastWorkspaceIdRef = useRef<string | null>(null);
  const isOpen = open && workspace !== null;

  useEffect(() => {
    const workspaceId = workspace?.ref.id ?? null;
    const shouldReset =
      isOpen &&
      (!wasOpenRef.current || workspaceId !== lastWorkspaceIdRef.current);
    if (shouldReset && workspace) {
      const nextTitle = workspace.title ?? workspace.name;
      textRef.current = nextTitle;
      setDefaultValue(nextTitle);
      setHasText(nextTitle.trim().length > 0);
      setInputKey((key) => key + 1);
      setBusy(false);
      setConfirmArchive(false);
    }
    wasOpenRef.current = isOpen;
    lastWorkspaceIdRef.current = isOpen ? workspaceId : null;
  }, [isOpen, workspace?.ref.id, workspace?.title, workspace?.name]);

  if (!workspace) {
    return null;
  }

  const isPinned = Boolean(workspace.pinnedAt);

  const handleRename = async (nextTitle: string | null) => {
    setBusy(true);
    try {
      await paseo.workspaces.ref(workspace.ref).setTitle(nextTitle);
      toast.show(
        nextTitle ? t("toast.workspaceRenamed") : t("toast.workspaceNameReset"),
        { variant: "success", durationMs: 2000 },
      );
      onOpenChange(false);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : t("toast.workspaceRenameFailed"),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePin = async () => {
    setBusy(true);
    try {
      await paseo.workspaces.ref(workspace.ref).setPinned(!isPinned);
      toast.show(
        !isPinned ? t("toast.workspacePinned") : t("toast.workspaceUnpinned"),
        { variant: "success", durationMs: 2000 },
      );
      onOpenChange(false);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : t("toast.workspacePinFailed"),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleArchive = async () => {
    setBusy(true);
    try {
      const result = await paseo.workspaces.ref(workspace.ref).archive();
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.show(t("toast.workspaceArchived"), {
        variant: "success",
        durationMs: 2000,
      });
      onOpenChange(false);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : t("toast.workspaceArchiveFailed"),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t("renameModal.workspaceTitle")} open={open} onOpenChange={onOpenChange}>
      <Modal.Content>
        <View style={styles.field}>
          <Text style={[styles.label, { color: theme.colors.foregroundMuted }]}>
            {t("renameModal.workspaceNameLabel")}
          </Text>
          <TextInput
            key={inputKey}
            defaultValue={defaultValue}
            onChangeText={(next) => {
              textRef.current = next;
              setHasText(next.trim().length > 0);
            }}
            placeholder={workspace.name}
            placeholderTextColor={theme.colors.foregroundMuted}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={() => {
              const trimmed = textRef.current.trim();
              if (trimmed && !busy) {
                void handleRename(trimmed);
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
          <View style={styles.renameRow}>
            {workspace.title ? (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void handleRename(null)}
                style={[
                  styles.button,
                  {
                    backgroundColor: theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                  },
                ]}
              >
                <Text style={[styles.buttonText, { color: theme.colors.foregroundMuted }]}>
                  {t("common.resetDefaultName")}
                </Text>
              </Pressable>
            ) : (
              <View />
            )}
            <Pressable
              accessibilityRole="button"
              disabled={!hasText || busy}
              onPress={() => void handleRename(textRef.current.trim())}
              style={[
                styles.button,
                {
                  backgroundColor:
                    !hasText || busy ? theme.colors.surface2 : theme.colors.accent,
                },
              ]}
            >
              <Text
                style={[
                  styles.buttonText,
                  {
                    color:
                      !hasText || busy
                        ? theme.colors.foregroundMuted
                        : theme.colors.accentForeground,
                  },
                ]}
              >
                {t("renameModal.saveName")}
              </Text>
            </Pressable>
          </View>
        </View>

        <View style={[styles.divider, { backgroundColor: theme.colors.border }]} />

        <View style={styles.quickList}>
          {onOpenInSplit ? (
            <SplitAction
              theme={theme}
              disabled={busy}
              onPress={() => {
                if (onOpenInSplit()) onOpenChange(false);
              }}
            />
          ) : null}
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void handleTogglePin()}
            style={[
              styles.actionRow,
              {
                backgroundColor: theme.colors.surface1,
                borderColor: theme.colors.border,
              },
            ]}
          >
            <Icon
              name={isPinned ? "PinOff" : "Pin"}
              size={15}
              color={theme.colors.foreground}
            />
            <Text style={[styles.actionRowText, { color: theme.colors.foreground }]}>
              {isPinned ? t("renameModal.unpinTop") : t("renameModal.pinTop")}
            </Text>
          </Pressable>

          {confirmArchive ? (
            <View style={styles.archiveConfirmRow}>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void handleArchive()}
                style={[
                  styles.actionRow,
                  styles.archiveConfirmBtn,
                  {
                    backgroundColor: theme.colors.statusDanger,
                    borderColor: theme.colors.statusDanger,
                  },
                ]}
              >
                <Icon name="Archive" size={15} color="#ffffff" />
                <Text style={[styles.actionRowText, { color: "#ffffff" }]}>
                  {t("renameModal.confirmArchive")}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => setConfirmArchive(false)}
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
              disabled={busy}
              onPress={() => setConfirmArchive(true)}
              style={[
                styles.actionRow,
                {
                  backgroundColor: theme.colors.surface1,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <Icon name="Archive" size={15} color={theme.colors.statusDanger} />
              <Text style={[styles.actionRowText, { color: theme.colors.statusDanger }]}>
                {t("renameModal.archiveWorkspace")}
              </Text>
            </Pressable>
          )}
        </View>
      </Modal.Content>
    </Modal>
  );
}

export interface AgentActionsModalProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  theme: PluginTheme;
  agent: PluginAgentSnapshot | null;
  canRename?: boolean;
  onOpenInSplit?(): boolean;
}

export function AgentActionsModal({
  open,
  onOpenChange,
  theme,
  agent,
  canRename = true,
  onOpenInSplit,
}: AgentActionsModalProps) {
  const { t } = useTranslation(messages);
  const paseo = usePaseo();
  const renameAgent = useRpc(agentRenameRpc);
  const toast = useToast();
  const [defaultValue, setDefaultValue] = useState("");
  const [inputKey, setInputKey] = useState(0);
  const textRef = useRef("");
  const [hasText, setHasText] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const wasOpenRef = useRef(false);
  const lastAgentIdRef = useRef<string | null>(null);
  const isOpen = open && agent !== null;

  useEffect(() => {
    const agentId = agent?.ref.id ?? null;
    const shouldReset =
      isOpen && (!wasOpenRef.current || agentId !== lastAgentIdRef.current);
    if (shouldReset && agent) {
      const nextName = agent.title ?? "";
      textRef.current = nextName;
      setDefaultValue(nextName);
      setHasText(nextName.trim().length > 0);
      setInputKey((key) => key + 1);
      setBusy(false);
      setConfirmArchive(false);
    }
    wasOpenRef.current = isOpen;
    lastAgentIdRef.current = isOpen ? agentId : null;
  }, [isOpen, agent?.ref.id, agent?.title]);

  if (!agent) {
    return null;
  }

  const handleRename = async () => {
    const trimmed = textRef.current.trim();
    if (!trimmed) {
      return;
    }
    setBusy(true);
    try {
      const res = await renameAgent({
        agentId: agent.id,
        name: trimmed,
        hostId: agent.hostId,
      });
      if (!res.ok) {
        toast.error(
          res.error === "REMOTE_UNSUPPORTED"
            ? t("toast.remoteSessionRenameUnsupported")
            : res.error ?? t("toast.sessionRenameFailed"),
        );
        return;
      }
      toast.show(t("toast.sessionRenamed"), {
        variant: "success",
        durationMs: 2000,
      });
      onOpenChange(false);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : t("toast.sessionRenameFailed"),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleArchive = async () => {
    setBusy(true);
    try {
      await paseo.agents.ref(agent.ref).archive();
      toast.show(t("toast.sessionArchived"), {
        variant: "success",
        durationMs: 2000,
      });
      onOpenChange(false);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : t("toast.sessionArchiveFailed"),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t("renameModal.sessionTitle")} open={open} onOpenChange={onOpenChange}>
      <Modal.Content>
        {canRename ? (
          <>
            <View style={styles.field}>
              <Text style={[styles.label, { color: theme.colors.foregroundMuted }]}>
                {t("renameModal.sessionNameLabel")}
              </Text>
              <TextInput
                key={inputKey}
                defaultValue={defaultValue}
                onChangeText={(next) => {
                  textRef.current = next;
                  setHasText(next.trim().length > 0);
                }}
                placeholder={t("renameModal.sessionPlaceholder")}
                placeholderTextColor={theme.colors.foregroundMuted}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={() => {
                  if (textRef.current.trim() && !busy) {
                    void handleRename();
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
              <View style={styles.renameRow}>
                <View />
                <Pressable
                  accessibilityRole="button"
                  disabled={!hasText || busy}
                  onPress={() => void handleRename()}
                  style={[
                    styles.button,
                    {
                      backgroundColor:
                        !hasText || busy ? theme.colors.surface2 : theme.colors.accent,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.buttonText,
                      {
                        color:
                          !hasText || busy
                            ? theme.colors.foregroundMuted
                            : theme.colors.accentForeground,
                      },
                    ]}
                  >
                    {t("renameModal.saveName")}
                  </Text>
                </Pressable>
              </View>
            </View>
            <View style={[styles.divider, { backgroundColor: theme.colors.border }]} />
          </>
        ) : null}

        <View style={styles.quickList}>
          {onOpenInSplit ? (
            <SplitAction
              theme={theme}
              disabled={busy}
              onPress={() => {
                if (onOpenInSplit()) onOpenChange(false);
              }}
            />
          ) : null}
          {confirmArchive ? (
            <View style={styles.archiveConfirmRow}>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void handleArchive()}
                style={[
                  styles.actionRow,
                  styles.archiveConfirmBtn,
                  {
                    backgroundColor: theme.colors.statusDanger,
                    borderColor: theme.colors.statusDanger,
                  },
                ]}
              >
                <Icon name="Archive" size={15} color="#ffffff" />
                <Text style={[styles.actionRowText, { color: "#ffffff" }]}>
                  {t("renameModal.confirmArchive")}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => setConfirmArchive(false)}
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
              disabled={busy}
              onPress={() => setConfirmArchive(true)}
              style={[
                styles.actionRow,
                {
                  backgroundColor: theme.colors.surface1,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <Icon name="Archive" size={15} color={theme.colors.statusDanger} />
              <Text style={[styles.actionRowText, { color: theme.colors.statusDanger }]}>
                {t("renameModal.archiveSession")}
              </Text>
            </Pressable>
          )}
        </View>
      </Modal.Content>
    </Modal>
  );
}

function SplitAction({ theme, disabled, onPress }: {
  theme: PluginTheme;
  disabled: boolean;
  onPress(): void;
}) {
  const { t } = useTranslation(messages);
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.actionRow,
        { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border },
      ]}
    >
      <Icon name="Columns2" size={15} color={theme.colors.foreground} />
      <Text selectable={false} style={[styles.actionRowText, { color: theme.colors.foreground }]}>
        {t("sidebar.openInSplit")}
      </Text>
    </Pressable>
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
  subPath: {
    fontSize: 12,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  renameRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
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
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 4,
  },
  quickList: {
    gap: 8,
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  actionRowText: {
    fontSize: 13,
    fontWeight: "500",
  },
  archiveConfirmRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  archiveConfirmBtn: {
    flex: 1,
  },
});

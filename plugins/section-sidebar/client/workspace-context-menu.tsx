import type {
  PluginTheme,
  PluginWorkspaceSnapshot,
} from "@getpaseo/plugin";
import { usePaseo, useTranslation, useWorkspace } from "@getpaseo/plugin/client";
import {
  copyText,
  Icon,
  Modal,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  canMarkWorkspaceUnread,
  computeMenuPosition,
} from "../shared/workspace-read-state";
import { messages } from "./i18n";

export interface WorkspaceMenuAnchor {
  readonly x: number;
  readonly y: number;
}

export interface WorkspaceMenuContainer {
  readonly width: number;
  readonly height: number;
}

export interface WorkspaceContextMenuProps {
  open: boolean;
  workspace: PluginWorkspaceSnapshot | null;
  theme: PluginTheme;
  compact: boolean;
  anchor: WorkspaceMenuAnchor | null;
  containerSize: WorkspaceMenuContainer | null;
  hasClearableAttention: boolean;
  clearableAllCount: number;
  onClose(): void;
  onMarkRead(workspace: PluginWorkspaceSnapshot): void | Promise<void>;
  onMarkUnread?(workspace: PluginWorkspaceSnapshot): void | Promise<void>;
  onMarkAllRead(): void | Promise<void>;
  onRenameEdit(workspace: PluginWorkspaceSnapshot): void;
  onOpenInSplit?(workspace: PluginWorkspaceSnapshot): boolean | void;
}

function MenuActionRow({
  theme,
  icon,
  label,
  onPress,
  disabled = false,
  danger = false,
  touchFriendly = false,
}: {
  theme: PluginTheme;
  icon: string;
  label: string;
  onPress(): void;
  disabled?: boolean;
  danger?: boolean;
  touchFriendly?: boolean;
}) {
  const [hovered, setHovered] = useState(false);
  const color = disabled
    ? theme.colors.foregroundMuted
    : danger
      ? theme.colors.statusDanger
      : theme.colors.foreground;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      style={({ pressed }) => [
        touchFriendly ? styles.modalActionRow : styles.menuActionRow,
        {
          backgroundColor:
            !disabled &&
            (pressed || (Platform.OS === "web" && hovered))
              ? theme.colors.surface2
              : "transparent",
          opacity: disabled ? 0.5 : 1,
        },
      ]}
    >
      <View style={styles.iconWrap}>
        <Icon name={icon} size={15} color={color} />
      </View>
      <Text selectable={false} style={[styles.actionLabel, { color }]}>
        {label}
      </Text>
    </Pressable>
  );
}

export function WorkspaceContextMenu({
  open,
  workspace,
  theme,
  compact,
  anchor,
  containerSize,
  hasClearableAttention,
  clearableAllCount,
  onClose,
  onMarkRead,
  onMarkUnread,
  onMarkAllRead,
  onRenameEdit,
  onOpenInSplit,
}: WorkspaceContextMenuProps) {
  const { t } = useTranslation(messages);
  const paseo = usePaseo();
  const toast = useToast();
  const liveWorkspace = useWorkspace(workspace ? workspace.ref : "");
  const menuRef = useRef<View | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [menuSize, setMenuSize] = useState({ width: 240, height: 360 });

  useEffect(() => {
    if (!open) {
      return;
    }
    setConfirmArchive(false);
    setBusy(false);
    setMenuSize({ width: 240, height: 360 });
  }, [open, workspace?.ref.key]);

  useEffect(() => {
    if (
      open &&
      workspace !== null &&
      (liveWorkspace === null || Boolean(liveWorkspace.archivingAt))
    ) {
      onClose();
    }
  }, [open, workspace, liveWorkspace, onClose]);

  useEffect(() => {
    if (!open || Platform.OS !== "web") {
      return;
    }
    const globalWindow = globalThis as unknown as {
      addEventListener?: (
        type: string,
        listener: (event: { key?: string }) => void,
      ) => void;
      removeEventListener?: (
        type: string,
        listener: (event: { key?: string }) => void,
      ) => void;
    };
    if (typeof globalWindow.addEventListener !== "function") {
      return;
    }
    const handleKeyDown = (event: { key?: string }) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    globalWindow.addEventListener("keydown", handleKeyDown);
    return () => {
      globalWindow.removeEventListener?.("keydown", handleKeyDown);
    };
  }, [open, onClose]);

  const targetWorkspace = liveWorkspace ?? workspace;
  const touchFriendly = compact || Platform.OS !== "web";
  const showDesktopMenu =
    Platform.OS === "web" &&
    !compact &&
    anchor !== null &&
    containerSize !== null &&
    targetWorkspace !== null;
  const menuPosition = useMemo(() => {
    if (!anchor || !containerSize) {
      return { left: 0, top: 0 };
    }
    return computeMenuPosition(anchor, containerSize, menuSize);
  }, [anchor, containerSize, menuSize]);

  useEffect(() => {
    if (!showDesktopMenu) {
      return;
    }
    const globalScope = globalThis as unknown as {
      PointerEvent?: unknown;
      document?: {
        addEventListener?: (
          type: string,
          listener: (event: { target?: unknown }) => void,
          options?: { capture?: boolean } | boolean,
        ) => void;
        removeEventListener?: (
          type: string,
          listener: (event: { target?: unknown }) => void,
          options?: { capture?: boolean } | boolean,
        ) => void;
      };
      addEventListener?: (type: string, listener: () => void) => void;
      removeEventListener?: (type: string, listener: () => void) => void;
    };
    const doc = globalScope.document;
    const eventType =
      typeof globalScope.PointerEvent === "function"
        ? "pointerdown"
        : "mousedown";
    const handlePointerDown = (event: { target?: unknown }) => {
      const node = menuRef.current as unknown as {
        contains?: (target: unknown) => boolean;
      } | null;
      if (
        typeof node?.contains === "function" &&
        node.contains(event.target)
      ) {
        return;
      }
      onClose();
    };
    const handleBlur = () => onClose();
    let attached = false;
    const attach = () => {
      if (attached) {
        return;
      }
      attached = true;
      doc?.addEventListener?.(eventType, handlePointerDown, { capture: true });
      globalScope.addEventListener?.("blur", handleBlur);
    };
    const timer = setTimeout(attach, 0);
    return () => {
      clearTimeout(timer);
      if (!attached) {
        return;
      }
      doc?.removeEventListener?.(eventType, handlePointerDown, {
        capture: true,
      });
      globalScope.removeEventListener?.("blur", handleBlur);
    };
  }, [showDesktopMenu, onClose]);

  if (!open || !targetWorkspace) {
    return null;
  }

  const workspaceLabel =
    targetWorkspace.title?.trim() || targetWorkspace.name;
  const isPinned = Boolean(targetWorkspace.pinnedAt);
  const showMarkUnread =
    onMarkUnread !== undefined &&
    canMarkWorkspaceUnread(targetWorkspace.indicator as string);
  const markAllReadLabel =
    clearableAllCount > 0
      ? t("workspaceMenu.markAllReadCount", { count: clearableAllCount })
      : t("workspaceMenu.markAllRead");

  const runAction = async (action: () => void | Promise<void>) => {
    if (busy) {
      return;
    }
    setBusy(true);
    try {
      await action();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : t("toast.markReadFailed"),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleMarkRead = () => {
    void runAction(async () => {
      await onMarkRead(targetWorkspace);
      onClose();
    });
  };

  const handleMarkUnread = () => {
    if (!onMarkUnread) {
      return;
    }
    void runAction(async () => {
      await onMarkUnread(targetWorkspace);
      onClose();
    });
  };

  const handleMarkAllRead = () => {
    if (clearableAllCount === 0) {
      return;
    }
    void runAction(async () => {
      await onMarkAllRead();
      onClose();
    });
  };

  const handleRenameEdit = () => {
    if (busy) {
      return;
    }
    onClose();
    onRenameEdit(targetWorkspace);
  };

  const handleTogglePin = () => {
    void runAction(async () => {
      try {
        await paseo.workspaces.ref(targetWorkspace.ref).setPinned(!isPinned);
        toast.show(
          !isPinned ? t("toast.workspacePinned") : t("toast.workspaceUnpinned"),
          { variant: "success", durationMs: 2000 },
        );
        onClose();
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : t("toast.workspacePinFailed"),
        );
      }
    });
  };

  const handleOpenInSplit = () => {
    if (!onOpenInSplit || busy) {
      return;
    }
    const result = onOpenInSplit(targetWorkspace);
    if (result !== false) {
      onClose();
    }
  };

  const handleCopyPath = () => {
    const directory = targetWorkspace.directory;
    if (!directory) {
      return;
    }
    void runAction(async () => {
      try {
        await copyText(directory);
        toast.show(t("toast.pathCopied"), {
          variant: "success",
          durationMs: 2000,
        });
        onClose();
      } catch {
        toast.error(t("toast.copyFailed"));
      }
    });
  };

  const handleCopyBranch = () => {
    const branch = targetWorkspace.branch;
    if (!branch) {
      return;
    }
    void runAction(async () => {
      try {
        await copyText(branch);
        toast.show(t("toast.branchCopied"), {
          variant: "success",
          durationMs: 2000,
        });
        onClose();
      } catch {
        toast.error(t("toast.copyFailed"));
      }
    });
  };

  const handleArchive = () => {
    if (!confirmArchive) {
      if (!busy) {
        setConfirmArchive(true);
      }
      return;
    }
    void runAction(async () => {
      try {
        const result = await paseo.workspaces.ref(targetWorkspace.ref).archive();
        if (result.error) {
          toast.error(result.error);
          return;
        }
        toast.show(t("toast.workspaceArchived"), {
          variant: "success",
          durationMs: 2000,
        });
        onClose();
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : t("toast.workspaceArchiveFailed"),
        );
      }
    });
  };

  const renderMenuContent = () => (
    <>
      {hasClearableAttention ? (
        <MenuActionRow
          theme={theme}
          icon="Check"
          label={t("workspaceMenu.markRead")}
          onPress={handleMarkRead}
          disabled={busy}
          touchFriendly={touchFriendly}
        />
      ) : null}
      {showMarkUnread ? (
        <MenuActionRow
          theme={theme}
          icon="Mail"
          label={t("workspaceMenu.markUnread")}
          onPress={handleMarkUnread}
          disabled={busy}
          touchFriendly={touchFriendly}
        />
      ) : null}
      <MenuActionRow
        theme={theme}
        icon="CheckCheck"
        label={markAllReadLabel}
        onPress={handleMarkAllRead}
        disabled={busy || clearableAllCount === 0}
        touchFriendly={touchFriendly}
      />

      <View
        style={[styles.divider, { backgroundColor: theme.colors.border }]}
      />

      <MenuActionRow
        theme={theme}
        icon="Pencil"
        label={t("workspaceMenu.renameEdit")}
        onPress={handleRenameEdit}
        disabled={busy}
        touchFriendly={touchFriendly}
      />
      <MenuActionRow
        theme={theme}
        icon={isPinned ? "PinOff" : "Pin"}
        label={
          isPinned ? t("renameModal.unpinTop") : t("renameModal.pinTop")
        }
        onPress={handleTogglePin}
        disabled={busy}
        touchFriendly={touchFriendly}
      />
      {onOpenInSplit ? (
        <MenuActionRow
          theme={theme}
          icon="Columns2"
          label={t("sidebar.openInSplit")}
          onPress={handleOpenInSplit}
          disabled={busy}
          touchFriendly={touchFriendly}
        />
      ) : null}
      {targetWorkspace.directory ? (
        <MenuActionRow
          theme={theme}
          icon="Copy"
          label={t("workspaceMenu.copyPath")}
          onPress={handleCopyPath}
          disabled={busy}
          touchFriendly={touchFriendly}
        />
      ) : null}
      {targetWorkspace.branch ? (
        <MenuActionRow
          theme={theme}
          icon="GitBranch"
          label={t("workspaceMenu.copyBranch")}
          onPress={handleCopyBranch}
          disabled={busy}
          touchFriendly={touchFriendly}
        />
      ) : null}

      <View
        style={[styles.divider, { backgroundColor: theme.colors.border }]}
      />

      <MenuActionRow
        theme={theme}
        icon="Archive"
        label={
          confirmArchive
            ? t("workspaceMenu.confirmArchive")
            : t("workspaceMenu.archiveWorkspace")
        }
        onPress={handleArchive}
        disabled={busy}
        danger
        touchFriendly={touchFriendly}
      />
    </>
  );

  if (!showDesktopMenu || !anchor || !containerSize) {
    return (
      <Modal title={workspaceLabel} open={open} onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}>
        <Modal.Content>
          <View style={styles.modalMenuList}>{renderMenuContent()}</View>
        </Modal.Content>
      </Modal>
    );
  }

  return (
    <View pointerEvents="box-none" style={styles.desktopOverlay}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("common.close")}
        onPress={onClose}
        {...({
          onContextMenu: (event: {
            preventDefault?: () => void;
            stopPropagation?: () => void;
          }) => {
            event.preventDefault?.();
            event.stopPropagation?.();
            onClose();
          },
        } as unknown as Record<string, never>)}
        style={styles.desktopBackdrop}
      />
      <View
        ref={menuRef}
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;
          if (width > 0 && height > 0) {
            setMenuSize({ width, height });
          }
        }}
        style={[
          styles.desktopMenu,
          {
            left: menuPosition.left,
            top: menuPosition.top,
            backgroundColor: theme.colors.surface1,
            borderColor: theme.colors.border,
          },
        ]}
      >
        {renderMenuContent()}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  desktopOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 1000,
  },
  desktopBackdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  desktopMenu: {
    position: "absolute",
    width: 240,
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    zIndex: 1001,
    elevation: 8,
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  modalMenuList: {
    gap: 2,
  },
  menuActionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  modalActionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
  },
  iconWrap: {
    width: 18,
    height: 18,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  actionLabel: {
    fontSize: 13,
    fontWeight: "500",
    flexShrink: 1,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 4,
    marginHorizontal: 4,
  },
});

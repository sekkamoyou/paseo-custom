import type {
  PluginAgentSnapshot,
  PluginProjectSnapshot,
  PluginTheme,
  PluginWorkspaceSnapshot,
  WorkspaceIndicator,
} from "@getpaseo/plugin";
import type {
  AgentRef,
  PluginHostSummary,
  PluginSidebarViewProps,
  ProjectRef,
  WorkspaceRef,
} from "@getpaseo/plugin/client";
import {
  useAgent,
  useAgents,
  useHosts,
  usePaseo,
  useProject,
  useProjects,
  useRpc,
  useTranslation,
  useWorkspace,
  useWorkspaces,
} from "@getpaseo/plugin/client";
import {
  copyText,
  Icon,
  ProviderIcon,
  ScrollView,
  TextInput,
  useToast,
} from "@getpaseo/plugin/client/ui";
import {
  Component,
  type ErrorInfo,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Animated,
  Easing,
  Platform,
  type PointerEvent,
  Pressable,
  ScrollView as NativeScrollView,
  type StyleProp,
  StyleSheet,
  Text,
  type TextProps,
  View,
  type ViewStyle,
} from "react-native";
import {
  ACTIVE_SESSIONS_SECTION_ID,
  ACTIVE_STATUS_ORDER,
  type ActiveStatusFilter,
  type ActiveStatusKey,
  classifyActiveAgentStatus,
  compareActiveWorkspaces,
  computeActiveDescendantRollup,
  getOnlineHostIdSet,
  isActiveOrAttentionAgent,
  isActiveSessionWorkspace,
  isHostOnline,
  resolveActiveStatusFilter,
  resolveEffectiveActiveIndicator,
  summarizeActiveIndicators,
} from "../shared/active-sessions";
import {
  type CategorySection,
  type CategorySettingsValues,
  type ProjectCustomIcon,
  type WorkspaceProjectOrigin,
  UNASSIGNED_SECTION_ID,
  applySavedOrder,
  applySavedWorkspaceOrder,
  deriveBaseDirectorySuggestionsFromGroups,
  extractParentDirectory,
  getSectionColorHex,
  insertKeyRelative,
  isNoProjectRefKey,
  partitionNestedWorkspaces,
  reorderKeys,
  resolveEffectiveWorkspaceProject,
  resolveProjectCustomIcon,
  resolveProjectSection,
} from "../shared/categories";
import { detectNewProjectRefs } from "../shared/project-inbox";
import {
  SIDEBAR_SORT_MODES,
  WORKSPACE_ATTENTION_PRIORITY,
  type ProjectSortMeta,
  type SidebarSortMode,
  compareAgentsByMode,
  compareWorkspacesByMode,
  sortProjectsByMode,
} from "../shared/sorting";
import {
  projectCreateRpc,
  projectDeleteRpc,
  projectIconClearRpc,
  projectIconSetRpc,
} from "../shared/rpc";
import {
  collectClearableWorkspaceKeys,
  collectSubtreeWorkspaceKeys,
  hasClearableAttentionInSubtree,
} from "../shared/workspace-read-state";
import { AddProjectModal } from "./add-project-modal";
import { AssignProjectModal } from "./assign-modal";
import { messages } from "./i18n";
import {
  ProjectIcon,
  type ProjectIconDescriptor,
  ProjectIconsProvider,
} from "./project-icon";
import { ProjectIconModal } from "./project-icon-modal";
import { QuickAssignToast } from "./quick-assign-toast";
import {
  AgentActionsModal,
  ProjectRenameModal,
  WorkspaceActionsModal,
} from "./rename-modal";
import { SectionModal } from "./section-modal";
import { useSplitBridge } from "./split-bridge";
import { useCategorySettings, useSidebarCollapseState } from "./use-category-settings";
import {
  WorkspaceContextMenu,
  type WorkspaceMenuAnchor,
  type WorkspaceMenuContainer,
} from "./workspace-context-menu";
import {
  clearAgentAttention,
  clearWorkspaceAttention,
  markWorkspaceUnread as markWorkspaceUnreadAction,
} from "./workspace-read-state-actions";

function SidebarText({ style, ...props }: TextProps) {
  return <Text selectable={false} style={[styles.noSelect, style]} {...props} />;
}

interface MenuClientAnchor {
  clientX: number;
  clientY: number;
}

type OpenWorkspaceMenu = (
  workspace: PluginWorkspaceSnapshot,
  anchor?: MenuClientAnchor,
) => void;

function contextMenuProps(
  onOpenMenu?: (anchor?: MenuClientAnchor) => void,
): Record<string, unknown> {
  if (!onOpenMenu) {
    return {};
  }
  return {
    onContextMenu: (event: {
      preventDefault?: () => void;
      stopPropagation?: () => void;
      clientX?: number;
      clientY?: number;
      nativeEvent?: {
        clientX?: number;
        clientY?: number;
        pageX?: number;
        pageY?: number;
      };
    }) => {
      event.preventDefault?.();
      event.stopPropagation?.();
      const native = event.nativeEvent;
      const x = event.clientX ?? native?.clientX ?? native?.pageX;
      const y = event.clientY ?? native?.clientY ?? native?.pageY;
      onOpenMenu(
        typeof x === "number" && typeof y === "number"
          ? { clientX: x, clientY: y }
          : undefined,
      );
    },
  };
}

function summarizeReadStateResults(
  results: readonly PromiseSettledResult<string>[],
): { cleared: number; unsupported: number; failed: number } {
  let cleared = 0;
  let unsupported = 0;
  let failed = 0;
  for (const result of results) {
    const value = result.status === "fulfilled" ? result.value : "failed";
    if (value === "cleared") {
      cleared += 1;
    } else if (value === "unsupported") {
      unsupported += 1;
    } else {
      failed += 1;
    }
  }
  return { cleared, unsupported, failed };
}

function getAnchorFromPressEvent(event: unknown): MenuClientAnchor | undefined {
  if (!event || typeof event !== "object") {
    return undefined;
  }
  const candidate = event as {
    nativeEvent?: {
      clientX?: number;
      clientY?: number;
      pageX?: number;
      pageY?: number;
    };
    currentTarget?: {
      getBoundingClientRect?: () => {
        left?: number;
        top?: number;
        right?: number;
        bottom?: number;
      };
    };
  };
  const target = candidate.currentTarget;
  if (target?.getBoundingClientRect) {
    const rect = target.getBoundingClientRect();
    const x = rect.right ?? rect.left;
    const y = rect.bottom ?? rect.top;
    if (typeof x === "number" && typeof y === "number") {
      return { clientX: x, clientY: y };
    }
  }
  const native = candidate.nativeEvent;
  const x = native?.clientX ?? native?.pageX;
  const y = native?.clientY ?? native?.pageY;
  if (typeof x === "number" && typeof y === "number") {
    return { clientX: x, clientY: y };
  }
  return undefined;
}

type DropPosition = "before" | "after";

interface WorkspaceDragState {
  projectKey: string;
  draggingKey: string;
  targetKey: string;
  position: DropPosition;
}

interface WorkspaceNestMeta {
  key: string;
  hostId: string;
  parentWorkspaceKey: string | null;
  hasParentAgent: boolean;
  isProjectless: boolean;
  title: string;
  name: string;
  branch: string;
  displayName: string;
  indicator: string;
}

interface WorkspaceContextMenuTarget {
  workspace: PluginWorkspaceSnapshot;
  anchor: WorkspaceMenuAnchor | null;
  containerSize: WorkspaceMenuContainer | null;
}

function getPointerClientY(event: PointerEvent): number {
  const native = event.nativeEvent as unknown as {
    clientY?: number;
    pageY?: number;
  };
  return native.clientY ?? native.pageY ?? 0;
}

function getPointerButton(event: PointerEvent): number {
  const native = event.nativeEvent as unknown as { button?: number };
  return typeof native.button === "number" ? native.button : 0;
}

function getDropHalf(event: PointerEvent, fallbackHeight: number): DropPosition {
  const native = event.nativeEvent as unknown as {
    clientY?: number;
    offsetY?: number;
    locationY?: number;
  };
  const currentTarget = event.currentTarget as unknown as {
    getBoundingClientRect?: () => { top: number; height: number };
  };
  if (
    typeof native.clientY === "number" &&
    typeof currentTarget?.getBoundingClientRect === "function"
  ) {
    const rect = currentTarget.getBoundingClientRect();
    if (rect.height > 0) {
      return native.clientY - rect.top < rect.height / 2 ? "before" : "after";
    }
  }
  const localY = native.offsetY ?? native.locationY ?? 0;
  return localY < Math.max(1, fallbackHeight) / 2 ? "before" : "after";
}

function setDocumentGrabbingCursor(active: boolean) {
  const doc = (globalThis as { document?: { body?: { style?: { cursor?: string } } } })
    .document;
  if (doc?.body?.style) {
    doc.body.style.cursor = active ? "grabbing" : "";
  }
}

interface WorkspaceDragController {
  dragState: WorkspaceDragState | null;
  startPointerDown(
    projectKey: string,
    workspaceKey: string,
    orderedKeys: readonly string[],
    event: PointerEvent,
  ): void;
  updateHoverTarget(
    projectKey: string,
    targetKey: string,
    position: DropPosition,
  ): void;
  shouldSuppressClick(): boolean;
}

function useWorkspaceDragController(
  onCommitOrder: (projectKey: string, nextKeys: string[]) => void,
): WorkspaceDragController {
  const [dragState, setDragState] = useState<WorkspaceDragState | null>(null);
  const dragStateRef = useRef<WorkspaceDragState | null>(null);
  const pendingRef = useRef<{
    projectKey: string;
    workspaceKey: string;
    orderedKeys: readonly string[];
    startY: number;
  } | null>(null);
  const suppressClickUntilRef = useRef(0);
  const onCommitOrderRef = useRef(onCommitOrder);
  onCommitOrderRef.current = onCommitOrder;

  const cleanupListenersRef = useRef<(() => void) | null>(null);

  const finishDrag = useCallback((commit: boolean) => {
    cleanupListenersRef.current?.();
    cleanupListenersRef.current = null;
    setDocumentGrabbingCursor(false);

    const activeDrag = dragStateRef.current;
    const pending = pendingRef.current;
    pendingRef.current = null;
    dragStateRef.current = null;
    setDragState(null);

    if (activeDrag) {
      suppressClickUntilRef.current = Date.now() + 220;
      if (
        commit &&
        pending &&
        activeDrag.targetKey !== activeDrag.draggingKey
      ) {
        const nextKeys = reorderKeys(
          pending.orderedKeys,
          activeDrag.draggingKey,
          activeDrag.targetKey,
          activeDrag.position,
        );
        const changed = nextKeys.some((key, index) => key !== pending.orderedKeys[index]);
        if (changed) {
          onCommitOrderRef.current(activeDrag.projectKey, nextKeys);
        }
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      cleanupListenersRef.current?.();
      setDocumentGrabbingCursor(false);
    };
  }, []);

  const startPointerDown = useCallback(
    (
      projectKey: string,
      workspaceKey: string,
      orderedKeys: readonly string[],
      event: PointerEvent,
    ) => {
      if (orderedKeys.length <= 1 || getPointerButton(event) !== 0) {
        return;
      }

      const win = globalThis as unknown as {
        addEventListener?: (
          type: string,
          listener: (e: { clientY?: number }) => void,
        ) => void;
        removeEventListener?: (
          type: string,
          listener: (e: { clientY?: number }) => void,
        ) => void;
      };
      if (typeof win.addEventListener !== "function") {
        return;
      }

      cleanupListenersRef.current?.();

      const startY = getPointerClientY(event);
      pendingRef.current = { projectKey, workspaceKey, orderedKeys, startY };

      const handleMove = (moveEvent: { clientY?: number }) => {
        const pending = pendingRef.current;
        if (!pending || dragStateRef.current) {
          return;
        }
        const currentY = moveEvent.clientY ?? pending.startY;
        if (Math.abs(currentY - pending.startY) >= 6) {
          const started: WorkspaceDragState = {
            projectKey: pending.projectKey,
            draggingKey: pending.workspaceKey,
            targetKey: pending.workspaceKey,
            position: "before",
          };
          dragStateRef.current = started;
          setDragState(started);
          setDocumentGrabbingCursor(true);
        }
      };

      const handleUp = () => finishDrag(true);
      const handleCancel = () => finishDrag(false);

      win.addEventListener("pointermove", handleMove);
      win.addEventListener("pointerup", handleUp);
      win.addEventListener("pointercancel", handleCancel);

      cleanupListenersRef.current = () => {
        win.removeEventListener?.("pointermove", handleMove);
        win.removeEventListener?.("pointerup", handleUp);
        win.removeEventListener?.("pointercancel", handleCancel);
      };
    },
    [finishDrag],
  );

  const updateHoverTarget = useCallback(
    (projectKey: string, targetKey: string, position: DropPosition) => {
      const current = dragStateRef.current;
      if (!current || current.projectKey !== projectKey) {
        return;
      }
      if (current.targetKey === targetKey && current.position === position) {
        return;
      }
      const next: WorkspaceDragState = {
        ...current,
        targetKey,
        position,
      };
      dragStateRef.current = next;
      setDragState(next);
    },
    [],
  );

  const shouldSuppressClick = useCallback(
    () => Date.now() < suppressClickUntilRef.current,
    [],
  );

  return useMemo(
    () => ({
      dragState,
      startPointerDown,
      updateHoverTarget,
      shouldSuppressClick,
    }),
    [dragState, startPointerDown, updateHoverTarget, shouldSuppressClick],
  );
}

interface ProjectDragState {
  fromSectionId: string;
  draggingKey: string;
  draggingProjectId: string;
  targetSectionId: string;
  targetProjectKey: string | null;
  position: DropPosition;
}

interface ProjectDragController {
  dragState: ProjectDragState | null;
  startPointerDown(
    fromSectionId: string,
    projectKey: string,
    projectId: string,
    event: PointerEvent,
  ): void;
  updateHoverProject(
    sectionId: string,
    targetProjectKey: string,
    position: DropPosition,
  ): void;
  updateHoverSection(sectionId: string): void;
  shouldSuppressClick(): boolean;
}

function useProjectDragController(
  onCommit: (input: {
    fromSectionId: string;
    toSectionId: string;
    projectKey: string;
    projectId: string;
    targetProjectKey: string | null;
    position: DropPosition;
  }) => void,
): ProjectDragController {
  const [dragState, setDragState] = useState<ProjectDragState | null>(null);
  const dragStateRef = useRef<ProjectDragState | null>(null);
  const pendingRef = useRef<{
    fromSectionId: string;
    projectKey: string;
    projectId: string;
    startY: number;
  } | null>(null);
  const suppressClickUntilRef = useRef(0);
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const cleanupListenersRef = useRef<(() => void) | null>(null);

  const finishDrag = useCallback((commit: boolean) => {
    cleanupListenersRef.current?.();
    cleanupListenersRef.current = null;
    setDocumentGrabbingCursor(false);

    const activeDrag = dragStateRef.current;
    pendingRef.current = null;
    dragStateRef.current = null;
    setDragState(null);

    if (activeDrag) {
      suppressClickUntilRef.current = Date.now() + 220;
      const isNoOp =
        activeDrag.fromSectionId === activeDrag.targetSectionId &&
        (activeDrag.targetProjectKey === null ||
          activeDrag.targetProjectKey === activeDrag.draggingKey);
      if (commit && !isNoOp) {
        onCommitRef.current({
          fromSectionId: activeDrag.fromSectionId,
          toSectionId: activeDrag.targetSectionId,
          projectKey: activeDrag.draggingKey,
          projectId: activeDrag.draggingProjectId,
          targetProjectKey: activeDrag.targetProjectKey,
          position: activeDrag.position,
        });
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      cleanupListenersRef.current?.();
      setDocumentGrabbingCursor(false);
    };
  }, []);

  const startPointerDown = useCallback(
    (
      fromSectionId: string,
      projectKey: string,
      projectId: string,
      event: PointerEvent,
    ) => {
      if (getPointerButton(event) !== 0) {
        return;
      }

      const win = globalThis as unknown as {
        addEventListener?: (
          type: string,
          listener: (e: { clientY?: number }) => void,
        ) => void;
        removeEventListener?: (
          type: string,
          listener: (e: { clientY?: number }) => void,
        ) => void;
      };
      if (typeof win.addEventListener !== "function") {
        return;
      }

      cleanupListenersRef.current?.();

      const startY = getPointerClientY(event);
      pendingRef.current = { fromSectionId, projectKey, projectId, startY };

      const handleMove = (moveEvent: { clientY?: number }) => {
        const pending = pendingRef.current;
        if (!pending || dragStateRef.current) {
          return;
        }
        const currentY = moveEvent.clientY ?? pending.startY;
        if (Math.abs(currentY - pending.startY) >= 6) {
          const started: ProjectDragState = {
            fromSectionId: pending.fromSectionId,
            draggingKey: pending.projectKey,
            draggingProjectId: pending.projectId,
            targetSectionId: pending.fromSectionId,
            targetProjectKey: pending.projectKey,
            position: "before",
          };
          dragStateRef.current = started;
          setDragState(started);
          setDocumentGrabbingCursor(true);
        }
      };

      const handleUp = () => finishDrag(true);
      const handleCancel = () => finishDrag(false);

      win.addEventListener("pointermove", handleMove);
      win.addEventListener("pointerup", handleUp);
      win.addEventListener("pointercancel", handleCancel);

      cleanupListenersRef.current = () => {
        win.removeEventListener?.("pointermove", handleMove);
        win.removeEventListener?.("pointerup", handleUp);
        win.removeEventListener?.("pointercancel", handleCancel);
      };
    },
    [finishDrag],
  );

  const updateHoverProject = useCallback(
    (sectionId: string, targetProjectKey: string, position: DropPosition) => {
      const current = dragStateRef.current;
      if (!current) {
        return;
      }
      if (
        current.targetSectionId === sectionId &&
        current.targetProjectKey === targetProjectKey &&
        current.position === position
      ) {
        return;
      }
      const next: ProjectDragState = {
        ...current,
        targetSectionId: sectionId,
        targetProjectKey,
        position,
      };
      dragStateRef.current = next;
      setDragState(next);
    },
    [],
  );

  const updateHoverSection = useCallback((sectionId: string) => {
    const current = dragStateRef.current;
    if (!current) {
      return;
    }
    if (
      current.targetSectionId === sectionId &&
      current.targetProjectKey === null
    ) {
      return;
    }
    const next: ProjectDragState = {
      ...current,
      targetSectionId: sectionId,
      targetProjectKey: null,
      position: "after",
    };
    dragStateRef.current = next;
    setDragState(next);
  }, []);

  const shouldSuppressClick = useCallback(
    () => Date.now() < suppressClickUntilRef.current,
    [],
  );

  return useMemo(
    () => ({
      dragState,
      startPointerDown,
      updateHoverProject,
      updateHoverSection,
      shouldSuppressClick,
    }),
    [
      dragState,
      startPointerDown,
      updateHoverProject,
      updateHoverSection,
      shouldSuppressClick,
    ],
  );
}

const SORT_MODE_ICONS: Record<SidebarSortMode, string> = {
  custom: "ListOrdered",
  attention: "BellRing",
  recent: "ClockArrowDown",
  oldest: "ClockArrowUp",
  name_asc: "ArrowDownAZ",
  name_desc: "ArrowDownZA",
};

const AGENT_STATUS_PRIORITY: Record<string, number> = {
  running: 0,
  initializing: 1,
  error: 2,
  idle: 3,
  closed: 4,
};

function compareAgents(a: PluginAgentSnapshot, b: PluginAgentSnapshot): number {
  if (a.requiresAttention !== b.requiresAttention) {
    return a.requiresAttention ? -1 : 1;
  }
  const statusDiff =
    (AGENT_STATUS_PRIORITY[a.status] ?? 4) - (AGENT_STATUS_PRIORITY[b.status] ?? 4);
  if (statusDiff !== 0) {
    return statusDiff;
  }
  return (b.lastActivityAt ?? "").localeCompare(a.lastActivityAt ?? "");
}

function isLightHexOrRgb(color: string): boolean {
  const trimmed = color.trim();
  const hexMatch = trimmed.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  let r: number | null = null;
  let g: number | null = null;
  let b: number | null = null;
  if (hexMatch?.[1]) {
    const hex = hexMatch[1];
    if (hex.length === 3) {
      r = Number.parseInt(hex[0]! + hex[0]!, 16);
      g = Number.parseInt(hex[1]! + hex[1]!, 16);
      b = Number.parseInt(hex[2]! + hex[2]!, 16);
    } else {
      r = Number.parseInt(hex.slice(0, 2), 16);
      g = Number.parseInt(hex.slice(2, 4), 16);
      b = Number.parseInt(hex.slice(4, 6), 16);
    }
  } else {
    const rgbMatch = trimmed.match(
      /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i,
    );
    if (rgbMatch) {
      r = Number(rgbMatch[1]);
      g = Number(rgbMatch[2]);
      b = Number(rgbMatch[3]);
    }
  }
  if (r === null || g === null || b === null) {
    return false;
  }
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance >= 0.55;
}

function getRunningColor(theme: PluginTheme): string {
  // Distinct blue hue so running sessions stand out cleanly from green "done",
  // amber "needs_input", and red "failed" states on both dark and light themes.
  return isLightHexOrRgb(theme.colors.surface0) ? "#0284c7" : "#38bdf8";
}

function getIndicatorColor(
  indicator: WorkspaceIndicator | string,
  theme: PluginTheme,
): string {
  switch (indicator) {
    case "needs_input":
    case "attention":
      return theme.colors.statusWarning;
    case "failed":
      return theme.colors.statusDanger;
    case "running":
      return getRunningColor(theme);
    case "done":
      return theme.colors.statusSuccess;
    case "waiting":
    default:
      return theme.colors.foregroundMuted;
  }
}

function RunningSpinner({ size, color }: { size: number; color: string }) {
  const spin = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    spin.setValue(0);
    const loop = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 950,
        easing: Easing.linear,
        useNativeDriver: Platform.OS !== "web",
      }),
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [spin]);

  const rotate = spin.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "360deg"],
  });

  return (
    <Animated.View
      style={{
        width: size,
        height: size,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        transform: [{ rotate }],
      }}
    >
      <Icon name="Loader" size={size} color={color} />
    </Animated.View>
  );
}

function PulsingDot({
  size,
  color,
  borderColor,
  style,
}: {
  size: number;
  color: string;
  borderColor?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const pulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    pulse.setValue(1);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.35,
          duration: 750,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: Platform.OS !== "web",
        }),
        Animated.timing(pulse, {
          toValue: 1,
          duration: 750,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: Platform.OS !== "web",
        }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [pulse]);

  return (
    <Animated.View
      style={[
        style,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color,
          opacity: pulse,
        },
        borderColor ? { borderColor } : null,
      ]}
    />
  );
}

function getHostStatusColor(status: PluginHostSummary["status"], theme: PluginTheme): string {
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

type TranslateFn = ReturnType<typeof useTranslation<typeof messages.resources.en>>["t"];

function getSortModeLabel(mode: SidebarSortMode, t: TranslateFn): string {
  switch (mode) {
    case "custom":
      return t("sidebar.sort.custom");
    case "attention":
      return t("sidebar.sort.attention");
    case "recent":
      return t("sidebar.sort.recent");
    case "oldest":
      return t("sidebar.sort.oldest");
    case "name_asc":
      return t("sidebar.sort.nameAsc");
    case "name_desc":
      return t("sidebar.sort.nameDesc");
  }
}

function getHostStatusText(
  status: PluginHostSummary["status"],
  t: TranslateFn,
): string {
  switch (status) {
    case "online":
      return t("hostStatus.online");
    case "connecting":
      return t("hostStatus.connecting");
    case "error":
      return t("hostStatus.error");
    case "offline":
      return t("hostStatus.offline");
    case "idle":
      return t("hostStatus.idle");
  }
}

function formatRelativeTime(iso: string | null, t: TranslateFn): string | null {
  if (!iso) {
    return null;
  }
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) {
    return null;
  }
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) {
    return t("time.justNow");
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return t("time.minutes", { count: diffMin });
  }
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) {
    return t("time.hours", { count: diffHour });
  }
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) {
    return t("time.days", { count: diffDay });
  }
  const diffMonth = Math.floor(diffDay / 30);
  return t("time.months", { count: diffMonth });
}

function WorkspaceLeadingIcon({
  workspace,
  primaryAgentRef,
  theme,
  indicatorOverride,
}: {
  workspace: PluginWorkspaceSnapshot;
  primaryAgentRef: AgentRef | null;
  theme: PluginTheme;
  indicatorOverride?: string;
}) {
  const primaryAgent = useAgent(primaryAgentRef ?? workspace.ref.key);
  const agent = primaryAgentRef ? primaryAgent : null;
  const displayIndicator = indicatorOverride ?? (workspace.indicator as string);
  const indicatorColor = getIndicatorColor(displayIndicator, theme);

  if (agent) {
    return (
      <View style={styles.leadingIconSlot}>
        <ProviderIcon
          provider={agent.provider}
          hostId={agent.hostId}
          size={14}
          color={theme.colors.foregroundMuted}
        />
        {displayIndicator === "running" ? (
          <PulsingDot
            size={7}
            color={indicatorColor}
            borderColor={theme.colors.surface0}
            style={styles.statusOverlayDot}
          />
        ) : displayIndicator !== "done" ? (
          <View
            style={[
              styles.statusOverlayDot,
              {
                backgroundColor: indicatorColor,
                borderColor: theme.colors.surface0,
              },
            ]}
          />
        ) : null}
      </View>
    );
  }

  switch (displayIndicator) {
    case "needs_input":
      return (
        <View style={styles.leadingIconSlot}>
          <Icon name="CircleAlert" size={14} color={theme.colors.statusWarning} />
        </View>
      );
    case "failed":
      return (
        <View style={styles.leadingIconSlot}>
          <Icon name="CircleX" size={14} color={theme.colors.statusDanger} />
        </View>
      );
    case "running":
      return (
        <View style={styles.leadingIconSlot}>
          <RunningSpinner size={14} color={indicatorColor} />
        </View>
      );
    case "attention":
      return (
        <View style={styles.leadingIconSlot}>
          <Icon name="CircleDot" size={14} color={theme.colors.statusWarning} />
        </View>
      );
    case "waiting":
      return (
        <View style={styles.leadingIconSlot}>
          <Icon name="Clock" size={13} color={theme.colors.foregroundMuted} />
        </View>
      );
    case "done":
    default:
      return (
        <View style={styles.leadingIconSlot}>
          <Icon
            name={workspace.kind === "worktree" ? "GitBranch" : "Terminal"}
            size={13}
            color={theme.colors.foregroundMuted}
          />
        </View>
      );
  }
}

type OpenWorkspaceInSplit = (workspace: PluginWorkspaceSnapshot, agent: AgentRef) => boolean;

function SplitRowButton({ theme, highlighted, onPress }: {
  theme: PluginTheme;
  highlighted: boolean;
  onPress(): void;
}) {
  const { t } = useTranslation(messages);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("sidebar.openInSplit")}
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => [
        styles.rowActionBtn,
        {
          opacity: highlighted ? 1 : 0.35,
          backgroundColor: pressed ? theme.colors.surface2 : "transparent",
        },
      ]}
    >
      <Icon name="Columns2" size={14} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}

interface ActiveWorkspaceRowProps {
  workspaceRef: WorkspaceRef;
  primaryAgentRef: AgentRef | null;
  theme: PluginTheme;
  compact: boolean;
  isActive: boolean;
  hostLabel?: string | null;
  fallbackProjectName?: string | null;
  effectiveIndicator?: ActiveStatusKey | null;
  activeSubagentCount?: number;
  onPress(ref: WorkspaceRef): void;
  onOpenMenu: OpenWorkspaceMenu;
  onOpenInSplit?: OpenWorkspaceInSplit;
}

function ActiveWorkspaceRow({
  workspaceRef,
  primaryAgentRef,
  theme,
  compact,
  isActive,
  hostLabel,
  fallbackProjectName,
  effectiveIndicator,
  activeSubagentCount = 0,
  onPress,
  onOpenMenu,
  onOpenInSplit,
}: ActiveWorkspaceRowProps) {
  const { t } = useTranslation(messages);
  const workspace = useWorkspace(workspaceRef);
  const [hovered, setHovered] = useState(false);

  if (!workspace) {
    return null;
  }

  const label = workspace.title?.trim() || workspace.name;
  const indicator = workspace.indicator as string;
  const displayIndicator = effectiveIndicator ?? indicator;
  const indicatorColor = getIndicatorColor(displayIndicator, theme);
  const fallbackIndicatorLabel =
    displayIndicator === "running"
      ? t("status.running")
      : displayIndicator === "needs_input"
        ? t("status.needsInput")
        : displayIndicator === "attention"
          ? t("status.attention")
          : displayIndicator === "failed"
            ? t("status.failed")
            : "";
  const statusLabel =
    displayIndicator !== indicator
      ? fallbackIndicatorLabel
      : workspace.indicatorLabel ?? fallbackIndicatorLabel;
  const relTime = formatRelativeTime(
    workspace.lastPromptAt ?? workspace.createdAt,
    t,
  );
  const showActions = compact || hovered;
  const isHighlighted = isActive || hovered;
  const projectDisplayName =
    workspace.projectDisplayName || fallbackProjectName || "";

  return (
    <View
      {...contextMenuProps((anchor) => onOpenMenu(workspace, anchor))}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      style={[
        styles.workspaceRowOuter,
        {
          backgroundColor: isActive
            ? theme.colors.surface2
            : hovered
              ? theme.colors.surface1
              : "transparent",
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => onPress(workspace.ref)}
        onLongPress={(event) =>
          onOpenMenu(workspace, getAnchorFromPressEvent(event))
        }
        style={({ pressed }) => [
          styles.workspaceMainPress,
          { opacity: pressed ? 0.75 : 1 },
        ]}
      >
        <WorkspaceLeadingIcon
          workspace={workspace}
          primaryAgentRef={primaryAgentRef}
          theme={theme}
          indicatorOverride={displayIndicator}
        />
        <View style={styles.workspaceContent}>
          <SidebarText
            numberOfLines={1}
            style={[
              styles.workspaceTitle,
              {
                color: theme.colors.foreground,
                fontWeight: isActive ? "600" : "400",
              },
            ]}
          >
            {label}
          </SidebarText>
          <View style={styles.workspaceMetaRow}>
            {displayIndicator === "running" ? (
              <View style={styles.activeRunningStatusRow}>
                <RunningSpinner size={10} color={indicatorColor} />
                <SidebarText
                  numberOfLines={1}
                  style={[
                    styles.statusMetaText,
                    styles.runningMetaText,
                    { color: indicatorColor },
                  ]}
                >
                  {statusLabel}
                </SidebarText>
              </View>
            ) : statusLabel ? (
              <SidebarText
                numberOfLines={1}
                style={[
                  styles.statusMetaText,
                  { color: indicatorColor },
                ]}
              >
                {statusLabel}
              </SidebarText>
            ) : null}
            {activeSubagentCount > 0 ? (
              <View
                accessible
                accessibilityLabel={t("sidebar.activeSubagentsLabel", {
                  count: activeSubagentCount,
                })}
                style={[
                  styles.activeSubagentPill,
                  {
                    backgroundColor: theme.colors.surface2,
                    borderColor: theme.colors.border,
                  },
                ]}
              >
                <View style={styles.activeSubagentPillIcon}>
                  <Icon
                    name="CornerDownRight"
                    size={10}
                    color={theme.colors.foregroundMuted}
                  />
                </View>
                <SidebarText
                  style={[
                    styles.activeSubagentPillCount,
                    { color: theme.colors.foregroundMuted },
                  ]}
                >
                  {activeSubagentCount}
                </SidebarText>
              </View>
            ) : null}
            {projectDisplayName ? (
              <>
                <SidebarText
                  style={[
                    styles.activeSeparatorText,
                    { color: theme.colors.foregroundMuted },
                  ]}
                >
                  ·
                </SidebarText>
                <SidebarText
                  numberOfLines={1}
                  style={[
                    styles.activeProjectText,
                    { color: theme.colors.foregroundMuted },
                  ]}
                >
                  {projectDisplayName}
                </SidebarText>
              </>
            ) : null}
            {hostLabel ? (
              <View
                style={[
                  styles.remoteHostPill,
                  { backgroundColor: theme.colors.surface2, flexShrink: 0 },
                ]}
              >
                <View style={styles.remoteHostPillIcon}>
                  <Icon name="Server" size={9} color={theme.colors.foregroundMuted} />
                </View>
                <SidebarText
                  numberOfLines={1}
                  style={[
                    styles.remoteHostPillText,
                    { color: theme.colors.foregroundMuted },
                  ]}
                >
                  {hostLabel}
                </SidebarText>
              </View>
            ) : null}
          </View>
        </View>
      </Pressable>

      <View
        onPointerDown={(event) => {
          event.stopPropagation?.();
        }}
        style={styles.workspaceTrailing}
      >
        {!showActions && relTime ? (
          <SidebarText style={[styles.timeText, { color: theme.colors.foregroundMuted }]}>
            {relTime}
          </SidebarText>
        ) : null}
        {onOpenInSplit && !isActive && primaryAgentRef ? (
          <SplitRowButton
            theme={theme}
            highlighted={showActions}
            onPress={() => onOpenInSplit(workspace, primaryAgentRef)}
          />
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("sidebar.editWorkspaceLabel", { label })}
          hitSlop={4}
          onPress={(event) =>
            onOpenMenu(workspace, getAnchorFromPressEvent(event))
          }
          style={({ pressed }) => [
            styles.rowActionBtn,
            {
              opacity: isHighlighted || compact ? 1 : 0.35,
              backgroundColor: pressed ? theme.colors.surface2 : "transparent",
            },
          ]}
        >
          <Icon name="MoreHorizontal" size={14} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
    </View>
  );
}

interface WorkspaceRowItemProps {
  projectKey: string;
  workspaceRef: WorkspaceRef;
  orderedWorkspaceKeys: readonly string[];
  agentRefs: readonly AgentRef[];
  agentsByWorkspaceKey: ReadonlyMap<string, readonly AgentRef[]>;
  activeWorkspaceKey: string | null;
  childWorkspaceRefsByParentKey: ReadonlyMap<string, readonly WorkspaceRef[]>;
  runningChildCountByParentKey: ReadonlyMap<string, number>;
  collapsedParentWorkspaces: ReadonlySet<string>;
  onToggleParentWorkspace(workspaceKey: string): void;
  searchActive: boolean;
  theme: PluginTheme;
  compact: boolean;
  isActive: boolean;
  isNestedChild?: boolean;
  nestingDepth?: number;
  hostLabel?: string | null;
  drag: WorkspaceDragController;
  dragEnabled?: boolean;
  onPress(ref: WorkspaceRef): void;
  onOpenMenu: OpenWorkspaceMenu;
  onOpenInSplit?: OpenWorkspaceInSplit;
}

function WorkspaceRowItem({
  projectKey,
  workspaceRef,
  orderedWorkspaceKeys,
  agentRefs,
  agentsByWorkspaceKey,
  activeWorkspaceKey,
  childWorkspaceRefsByParentKey,
  runningChildCountByParentKey,
  collapsedParentWorkspaces,
  onToggleParentWorkspace,
  searchActive,
  theme,
  compact,
  isActive,
  isNestedChild = false,
  nestingDepth = 0,
  hostLabel,
  drag,
  dragEnabled = true,
  onPress,
  onOpenMenu,
  onOpenInSplit,
}: WorkspaceRowItemProps) {
  const { t } = useTranslation(messages);
  const workspace = useWorkspace(workspaceRef);
  const [hovered, setHovered] = useState(false);
  const rowHeightRef = useRef(36);

  if (!workspace) {
    return null;
  }

  const label = workspace.title?.trim() || workspace.name;
  const indicatorColor = getIndicatorColor(workspace.indicator, theme);
  const showBranch =
    Boolean(workspace.branch) &&
    workspace.branch !== label &&
    workspace.kind === "worktree";
  const hasDiff =
    workspace.diffStat !== null &&
    (workspace.diffStat.additions > 0 || workspace.diffStat.deletions > 0);
  const relTime = formatRelativeTime(workspace.lastPromptAt ?? workspace.createdAt, t);
  const showActions = compact || hovered;
  const isHighlighted = isActive || hovered;
  const primaryAgentRef = agentRefs[0];
  const hasMultipleAgents = agentRefs.length > 1;
  const childWorkspaceRefs =
    childWorkspaceRefsByParentKey.get(workspace.ref.key) ?? [];
  const hasChildWorkspaces = childWorkspaceRefs.length > 0;
  const childWorkspaceKeys = childWorkspaceRefs.map((ref) => ref.key);
  const runningChildCount =
    runningChildCountByParentKey.get(workspace.ref.key) ?? 0;
  const childWorkspacesExpanded =
    searchActive || !collapsedParentWorkspaces.has(workspace.ref.key);

  const isDraggingSelf =
    dragEnabled &&
    drag.dragState?.projectKey === projectKey &&
    drag.dragState.draggingKey === workspace.ref.key;
  const isDropTarget =
    dragEnabled &&
    drag.dragState?.projectKey === projectKey &&
    drag.dragState.targetKey === workspace.ref.key &&
    drag.dragState.draggingKey !== workspace.ref.key;
  const dropBefore = isDropTarget && drag.dragState?.position === "before";
  const dropAfter = isDropTarget && drag.dragState?.position === "after";

  const handleDragPointerOver = (event: PointerEvent) => {
    if (
      dragEnabled &&
      drag.dragState &&
      drag.dragState.projectKey === projectKey &&
      drag.dragState.draggingKey !== workspace.ref.key
    ) {
      drag.updateHoverTarget(
        projectKey,
        workspace.ref.key,
        getDropHalf(event, rowHeightRef.current),
      );
    }
  };

  return (
    <>
    <View
      {...contextMenuProps((anchor) => onOpenMenu(workspace, anchor))}
      onLayout={(event) => {
        rowHeightRef.current = event.nativeEvent.layout.height;
      }}
      onPointerDown={(event) => {
        if (!dragEnabled) {
          return;
        }
        drag.startPointerDown(
          projectKey,
          workspace.ref.key,
          orderedWorkspaceKeys,
          event,
        );
      }}
      onPointerEnter={(event) => {
        setHovered(true);
        handleDragPointerOver(event);
      }}
      onPointerMove={handleDragPointerOver}
      onPointerLeave={() => setHovered(false)}
      style={[
        styles.workspaceRowOuter,
        isNestedChild ? styles.workspaceRowOuterNested : null,
        {
          opacity: isDraggingSelf ? 0.38 : 1,
          backgroundColor: isActive
            ? theme.colors.surface2
            : hovered && !drag.dragState
              ? theme.colors.surface1
              : "transparent",
        },
      ]}
    >
      {dropBefore ? (
        <View
          pointerEvents="none"
          style={[
            styles.dropIndicatorTop,
            { backgroundColor: theme.colors.accent },
          ]}
        />
      ) : null}
      {dropAfter ? (
        <View
          pointerEvents="none"
          style={[
            styles.dropIndicatorBottom,
            { backgroundColor: theme.colors.accent },
          ]}
        />
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => {
          if (drag.shouldSuppressClick()) {
            return;
          }
          onPress(workspace.ref);
        }}
        onLongPress={(event) => {
          if (drag.dragState) {
            return;
          }
          onOpenMenu(workspace, getAnchorFromPressEvent(event));
        }}
        style={({ pressed }) => [
          styles.workspaceMainPress,
          { opacity: pressed && !drag.dragState ? 0.75 : 1 },
        ]}
      >
        {isNestedChild ? (
          <View style={styles.nestedChildMarker}>
            <Icon
              name="CornerDownRight"
              size={10}
              color={theme.colors.foregroundMuted}
            />
          </View>
        ) : null}
        <WorkspaceLeadingIcon
          workspace={workspace}
          primaryAgentRef={primaryAgentRef ?? null}
          theme={theme}
        />

        <View style={styles.workspaceContent}>
          <View style={styles.workspaceTitleRow}>
            <SidebarText
              numberOfLines={1}
              style={[
                styles.workspaceTitle,
                {
                  color: theme.colors.foreground,
                  fontWeight: isActive ? "600" : "400",
                },
              ]}
            >
              {label}
            </SidebarText>
            {hasChildWorkspaces ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("sidebar.toggleSubagentsLabel", {
                  count: childWorkspaceRefs.length,
                })}
                hitSlop={4}
                onPointerDown={(event) => {
                  event.stopPropagation?.();
                }}
                onPress={(event) => {
                  event.stopPropagation?.();
                  onToggleParentWorkspace(workspace.ref.key);
                }}
                style={({ pressed }) => [
                  styles.subagentToggle,
                  {
                    backgroundColor: pressed
                      ? theme.colors.surface2
                      : theme.colors.surface1,
                    borderColor: theme.colors.border,
                  },
                ]}
              >
                <View style={styles.subagentToggleIcon}>
                  <Icon
                    name={childWorkspacesExpanded ? "ChevronDown" : "ChevronRight"}
                    size={10}
                    color={theme.colors.foregroundMuted}
                  />
                </View>
                <View style={styles.subagentToggleIcon}>
                  <Icon
                    name="CornerDownRight"
                    size={10}
                    color={theme.colors.foregroundMuted}
                  />
                </View>
                <SidebarText
                  style={[
                    styles.subagentToggleCount,
                    { color: theme.colors.foregroundMuted },
                  ]}
                >
                  {childWorkspaceRefs.length}
                </SidebarText>
                {!childWorkspacesExpanded && runningChildCount > 0 ? (
                  <PulsingDot
                    size={5}
                    color={getRunningColor(theme)}
                    style={styles.projectRunningDot}
                  />
                ) : null}
              </Pressable>
            ) : null}
          </View>

          {showBranch ||
          hasDiff ||
          workspace.indicatorLabel ||
          hostLabel ||
          hasMultipleAgents ? (
            <View style={styles.workspaceMetaRow}>
              {workspace.indicatorLabel ? (
                workspace.indicator === "running" ? (
                  <View style={styles.runningStatusRow}>
                    <RunningSpinner size={10} color={indicatorColor} />
                    <SidebarText
                      numberOfLines={1}
                      style={[
                        styles.statusMetaText,
                        styles.runningMetaText,
                        { color: indicatorColor },
                      ]}
                    >
                      {workspace.indicatorLabel}
                    </SidebarText>
                  </View>
                ) : (
                  <SidebarText
                    numberOfLines={1}
                    style={[styles.statusMetaText, { color: indicatorColor }]}
                  >
                    {workspace.indicatorLabel}
                  </SidebarText>
                )
              ) : null}
              {hasMultipleAgents ? (
                <View style={[styles.agentCountPill, { backgroundColor: theme.colors.surface2 }]}>
                  <SidebarText style={[styles.agentCountText, { color: theme.colors.foregroundMuted }]}>
                    {agentRefs.length}
                  </SidebarText>
                </View>
              ) : null}
              {showBranch ? (
                <View style={styles.branchRow}>
                  <View style={styles.branchIcon}>
                    <Icon name="GitBranch" size={10} color={theme.colors.foregroundMuted} />
                  </View>
                  <SidebarText
                    numberOfLines={1}
                    style={[styles.metaText, { color: theme.colors.foregroundMuted }]}
                  >
                    {workspace.branch}
                  </SidebarText>
                </View>
              ) : null}
              {hasDiff && workspace.diffStat ? (
                <View style={styles.diffRow}>
                  {workspace.diffStat.additions > 0 ? (
                    <SidebarText style={[styles.diffText, { color: theme.colors.statusSuccess }]}>
                      +{workspace.diffStat.additions}
                    </SidebarText>
                  ) : null}
                  {workspace.diffStat.deletions > 0 ? (
                    <SidebarText style={[styles.diffText, { color: theme.colors.statusDanger }]}>
                      -{workspace.diffStat.deletions}
                    </SidebarText>
                  ) : null}
                </View>
              ) : null}
              {hostLabel ? (
                <View style={styles.inlineHostRow}>
                  <View style={styles.remoteHostPillIcon}>
                    <Icon name="Server" size={9} color={theme.colors.foregroundMuted} />
                  </View>
                  <SidebarText
                    numberOfLines={1}
                    style={[styles.metaText, { color: theme.colors.foregroundMuted }]}
                  >
                    {hostLabel}
                  </SidebarText>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      </Pressable>

      <View
        onPointerDown={(event) => {
          event.stopPropagation?.();
        }}
        style={styles.workspaceTrailing}
      >
        {!showActions ? (
          <View style={styles.trailingMeta}>
            {workspace.pinnedAt ? (
              <Icon name="Pin" size={10} color={theme.colors.foregroundMuted} />
            ) : null}
            {relTime ? (
              <SidebarText style={[styles.timeText, { color: theme.colors.foregroundMuted }]}>
                {relTime}
              </SidebarText>
            ) : null}
          </View>
        ) : null}
        {onOpenInSplit && !isActive && primaryAgentRef ? (
          <SplitRowButton
            theme={theme}
            highlighted={showActions}
            onPress={() => onOpenInSplit(workspace, primaryAgentRef)}
          />
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("sidebar.editWorkspaceLabel", { label })}
          hitSlop={4}
          onPress={(event) =>
            onOpenMenu(workspace, getAnchorFromPressEvent(event))
          }
          style={({ pressed }) => [
            styles.rowActionBtn,
            {
              opacity: isHighlighted || compact ? 1 : 0.35,
              backgroundColor: pressed ? theme.colors.surface2 : "transparent",
            },
          ]}
        >
          <Icon name="MoreHorizontal" size={14} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
    </View>
    {hasChildWorkspaces && childWorkspacesExpanded ? (
      <View
        style={[
          styles.nestedWorkspaceList,
          nestingDepth > 0 ? styles.nestedWorkspaceListDeep : null,
          { borderLeftColor: theme.colors.border },
        ]}
      >
        {childWorkspaceRefs.map((childRef) => (
          <WorkspaceRowItem
            key={childRef.key}
            projectKey={projectKey}
            workspaceRef={childRef}
            orderedWorkspaceKeys={childWorkspaceKeys}
            agentRefs={agentsByWorkspaceKey.get(childRef.key) ?? []}
            agentsByWorkspaceKey={agentsByWorkspaceKey}
            activeWorkspaceKey={activeWorkspaceKey}
            childWorkspaceRefsByParentKey={childWorkspaceRefsByParentKey}
            runningChildCountByParentKey={runningChildCountByParentKey}
            collapsedParentWorkspaces={collapsedParentWorkspaces}
            onToggleParentWorkspace={onToggleParentWorkspace}
            searchActive={searchActive}
            theme={theme}
            compact={compact}
            isActive={activeWorkspaceKey === childRef.key}
            isNestedChild
            nestingDepth={nestingDepth + 1}
            drag={drag}
            dragEnabled={false}
            onPress={onPress}
            onOpenMenu={onOpenMenu}
            onOpenInSplit={onOpenInSplit}
          />
        ))}
      </View>
    ) : null}
    </>
  );
}

interface StandaloneAgentRowProps {
  agentRef: AgentRef;
  theme: PluginTheme;
  compact: boolean;
  isActive: boolean;
  hostLabel?: string | null;
  onPress(ref: AgentRef): void;
  onEdit(agent: PluginAgentSnapshot): void;
  onOpenInSplit?(agent: PluginAgentSnapshot): boolean;
}

function StandaloneAgentRow({
  agentRef,
  theme,
  compact,
  isActive,
  hostLabel,
  onPress,
  onEdit,
  onOpenInSplit,
}: StandaloneAgentRowProps) {
  const { t } = useTranslation(messages);
  const agent = useAgent(agentRef);
  const [hovered, setHovered] = useState(false);

  if (!agent) {
    return null;
  }

  const label = agent.title?.trim() || agent.cwd.split("/").pop() || agent.id;
  const relTime = formatRelativeTime(agent.lastActivityAt, t);
  const isAgentRunning =
    agent.status === "running" || agent.status === "initializing";
  const dotColor = isAgentRunning
    ? getRunningColor(theme)
    : agent.status === "error"
      ? theme.colors.statusDanger
      : agent.requiresAttention
        ? theme.colors.statusWarning
        : null;
  const showActions = compact || hovered;

  return (
    <View
      {...contextMenuProps(() => onEdit(agent))}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      style={[
        styles.workspaceRowOuter,
        {
          backgroundColor: isActive
            ? theme.colors.surface2
            : hovered
              ? theme.colors.surface1
              : "transparent",
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => onPress(agent.ref)}
        onLongPress={() => onEdit(agent)}
        style={({ pressed }) => [
          styles.workspaceMainPress,
          { opacity: pressed ? 0.75 : 1 },
        ]}
      >
        <View style={styles.leadingIconSlot}>
          <ProviderIcon
            provider={agent.provider}
            hostId={agent.hostId}
            size={14}
            color={theme.colors.foregroundMuted}
          />
          {dotColor ? (
            isAgentRunning ? (
              <PulsingDot
                size={7}
                color={dotColor}
                borderColor={theme.colors.surface0}
                style={styles.statusOverlayDot}
              />
            ) : (
              <View
                style={[
                  styles.statusOverlayDot,
                  { backgroundColor: dotColor, borderColor: theme.colors.surface0 },
                ]}
              />
            )
          ) : null}
        </View>
        <View style={styles.workspaceContent}>
          <SidebarText
            numberOfLines={1}
            style={[
              styles.workspaceTitle,
              {
                color: theme.colors.foreground,
                fontWeight: isActive ? "600" : "400",
              },
            ]}
          >
            {label}
          </SidebarText>
          {hostLabel ? (
            <View style={styles.inlineHostRow}>
              <View style={styles.remoteHostPillIcon}>
                <Icon name="Server" size={9} color={theme.colors.foregroundMuted} />
              </View>
              <SidebarText style={[styles.metaText, { color: theme.colors.foregroundMuted }]}>
                {hostLabel}
              </SidebarText>
            </View>
          ) : null}
        </View>
      </Pressable>

      <View
        onPointerDown={(event) => {
          event.stopPropagation?.();
        }}
        style={styles.workspaceTrailing}
      >
        {!showActions && relTime ? (
          <SidebarText style={[styles.timeText, { color: theme.colors.foregroundMuted }]}>
            {relTime}
          </SidebarText>
        ) : null}
        {onOpenInSplit ? (
          <SplitRowButton
            theme={theme}
            highlighted={showActions}
            onPress={() => onOpenInSplit(agent)}
          />
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("sidebar.editSessionLabel", { label })}
          hitSlop={4}
          onPress={() => onEdit(agent)}
          style={({ pressed }) => [
            styles.rowActionBtn,
            {
              opacity: isActive || showActions ? 1 : 0.35,
              backgroundColor: pressed ? theme.colors.surface2 : "transparent",
            },
          ]}
        >
          <Icon name="MoreHorizontal" size={14} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
    </View>
  );
}

interface ProjectGroupItemProps {
  sectionId: string;
  projectRef: ProjectRef;
  workspaceRefs: readonly WorkspaceRef[];
  savedWorkspaceOrder?: readonly string[];
  agentsByWorkspaceKey: ReadonlyMap<string, readonly AgentRef[]>;
  childWorkspaceRefsByParentKey: ReadonlyMap<string, readonly WorkspaceRef[]>;
  runningChildCountByParentKey: ReadonlyMap<string, number>;
  collapsedParentWorkspaces: ReadonlySet<string>;
  onToggleParentWorkspace(workspaceKey: string): void;
  searchActive: boolean;
  settings: CategorySettingsValues;
  theme: PluginTheme;
  compact: boolean;
  collapsed: boolean;
  runningCount: number;
  activeWorkspaceKey: string | null;
  remoteHostLabel: string | null;
  accentColor: string;
  showTopDivider: boolean;
  sortMode: SidebarSortMode;
  drag: WorkspaceDragController;
  projectDrag: ProjectDragController;
  onToggleCollapse(projectKey: string): void;
  onOpenWorkspace(ref: WorkspaceRef): void;
  onOpenWorkspaceMenu: OpenWorkspaceMenu;
  onOpenWorkspaceInSplit?: OpenWorkspaceInSplit;
  onOpenProject(ref: ProjectRef): void;
  onManageProject(project: PluginProjectSnapshot): void;
}

function ProjectGroupItem({
  sectionId,
  projectRef,
  workspaceRefs,
  savedWorkspaceOrder,
  agentsByWorkspaceKey,
  childWorkspaceRefsByParentKey,
  runningChildCountByParentKey,
  collapsedParentWorkspaces,
  onToggleParentWorkspace,
  searchActive,
  settings,
  theme,
  compact,
  collapsed,
  runningCount,
  activeWorkspaceKey,
  remoteHostLabel,
  accentColor,
  showTopDivider,
  sortMode,
  drag,
  projectDrag,
  onToggleCollapse,
  onOpenWorkspace,
  onOpenWorkspaceMenu,
  onOpenWorkspaceInSplit,
  onOpenProject,
  onManageProject,
}: ProjectGroupItemProps) {
  const { t } = useTranslation(messages);
  const project = useProject(projectRef);
  const [hovered, setHovered] = useState(false);
  const blockHeightRef = useRef(44);

  const orderedWorkspaceRefs = useMemo(
    () =>
      sortMode === "custom"
        ? applySavedWorkspaceOrder(workspaceRefs, savedWorkspaceOrder)
        : workspaceRefs,
    [workspaceRefs, savedWorkspaceOrder, sortMode],
  );
  const orderedWorkspaceKeys = useMemo(
    () => orderedWorkspaceRefs.map((ws) => ws.key),
    [orderedWorkspaceRefs],
  );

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
  const customIcon = resolveProjectCustomIcon(
    { refKey: project.ref.key, id: project.ref.id },
    settings,
  );
  const showActions = compact || hovered;

  const isDraggingSelf = projectDrag.dragState?.draggingKey === project.ref.key;
  const isDropTarget =
    projectDrag.dragState !== null &&
    projectDrag.dragState.targetSectionId === sectionId &&
    projectDrag.dragState.targetProjectKey === project.ref.key &&
    projectDrag.dragState.draggingKey !== project.ref.key;
  const dropBefore = isDropTarget && projectDrag.dragState?.position === "before";
  const dropAfter = isDropTarget && projectDrag.dragState?.position === "after";

  const handleProjectDragOver = (event: PointerEvent) => {
    if (
      sortMode === "custom" &&
      projectDrag.dragState &&
      projectDrag.dragState.draggingKey !== project.ref.key
    ) {
      projectDrag.updateHoverProject(
        sectionId,
        project.ref.key,
        getDropHalf(event, blockHeightRef.current),
      );
    }
  };

  return (
    <View
      onLayout={(event) => {
        blockHeightRef.current = event.nativeEvent.layout.height;
      }}
      onPointerEnter={handleProjectDragOver}
      onPointerMove={handleProjectDragOver}
      style={[
        styles.projectBlock,
        { opacity: isDraggingSelf ? 0.38 : 1 },
        showTopDivider
          ? {
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: theme.colors.border,
              paddingTop: 6,
            }
          : null,
      ]}
    >
      {dropBefore ? (
        <View
          pointerEvents="none"
          style={[
            styles.dropIndicatorTop,
            { backgroundColor: theme.colors.accent },
          ]}
        />
      ) : null}
      {dropAfter ? (
        <View
          pointerEvents="none"
          style={[
            styles.dropIndicatorBottom,
            { backgroundColor: theme.colors.accent },
          ]}
        />
      ) : null}
      <View
        {...contextMenuProps(() => onManageProject(project))}
        onPointerDown={(event) => {
          if (sortMode !== "custom") {
            return;
          }
          projectDrag.startPointerDown(
            sectionId,
            project.ref.key,
            project.ref.id,
            event,
          );
        }}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        style={[
          styles.projectHeaderRow,
          {
            backgroundColor:
              hovered && !projectDrag.dragState
                ? theme.colors.surface1
                : "transparent",
          },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={project.displayName}
          onPress={() => {
            if (projectDrag.shouldSuppressClick()) {
              return;
            }
            onToggleCollapse(project.ref.key);
          }}
          onLongPress={() => {
            if (projectDrag.dragState) {
              return;
            }
            onManageProject(project);
          }}
          style={({ pressed }) => [
            styles.projectLeft,
            { opacity: pressed && !projectDrag.dragState ? 0.75 : 1 },
          ]}
        >
          <View style={styles.chevronWrap}>
            <Icon
              name={collapsed ? "ChevronRight" : "ChevronDown"}
              size={12}
              color={theme.colors.foregroundMuted}
            />
          </View>
          <ProjectIcon project={project} size={18} customIcon={customIcon} />
          <SidebarText
            numberOfLines={1}
            style={[styles.projectName, { color: theme.colors.foreground }]}
          >
            {project.displayName}
          </SidebarText>
          {collapsed && runningCount > 0 ? (
            <PulsingDot
              size={6}
              color={getRunningColor(theme)}
              style={styles.projectRunningDot}
            />
          ) : null}
          {remoteHostLabel ? (
            <View style={[styles.remoteHostPill, { backgroundColor: theme.colors.surface2 }]}>
              <View style={styles.remoteHostPillIcon}>
                <Icon name="Server" size={9} color={theme.colors.foregroundMuted} />
              </View>
              <SidebarText
                numberOfLines={1}
                style={[styles.remoteHostPillText, { color: theme.colors.foregroundMuted }]}
              >
                {remoteHostLabel}
              </SidebarText>
            </View>
          ) : null}
          {resolved.source === "auto" ? (
            <View style={[styles.autoBadge, { backgroundColor: theme.colors.surface2 }]}>
              <SidebarText style={[styles.autoBadgeText, { color: theme.colors.foregroundMuted }]}>
                {t("common.auto")}
              </SidebarText>
            </View>
          ) : null}
          {collapsed && workspaceRefs.length > 0 && !showActions ? (
            <SidebarText style={[styles.projectCount, { color: theme.colors.foregroundMuted }]}>
              {workspaceRefs.length}
            </SidebarText>
          ) : null}
        </Pressable>

        <View
          onPointerDown={(event) => {
            event.stopPropagation?.();
          }}
          style={styles.projectRight}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("sidebar.manageProjectLabel", {
              name: project.displayName,
            })}
            hitSlop={4}
            onPress={() => onManageProject(project)}
            style={({ pressed }) => [
              styles.rowActionBtn,
              {
                opacity: showActions ? 1 : 0.45,
                backgroundColor: pressed ? theme.colors.surface2 : "transparent",
              },
            ]}
          >
            <Icon name="MoreHorizontal" size={14} color={theme.colors.foregroundMuted} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("sidebar.newWorkspaceLabel", {
              name: project.displayName,
            })}
            hitSlop={4}
            onPress={() => onOpenProject(project.ref)}
            style={({ pressed }) => [
              styles.rowActionBtn,
              {
                opacity: showActions ? 1 : 0.45,
                backgroundColor: pressed ? theme.colors.surface2 : "transparent",
              },
            ]}
          >
            <Icon name="Plus" size={14} color={theme.colors.foregroundMuted} />
          </Pressable>
        </View>
      </View>

      {!collapsed ? (
        orderedWorkspaceRefs.length > 0 ? (
          <View
            style={[
              styles.workspaceList,
              { borderLeftColor: accentColor },
            ]}
          >
            {orderedWorkspaceRefs.map((wsRef) => (
              <WorkspaceRowItem
                key={wsRef.key}
                projectKey={project.ref.key}
                workspaceRef={wsRef}
                orderedWorkspaceKeys={orderedWorkspaceKeys}
                agentRefs={agentsByWorkspaceKey.get(wsRef.key) ?? []}
                agentsByWorkspaceKey={agentsByWorkspaceKey}
                activeWorkspaceKey={activeWorkspaceKey}
                childWorkspaceRefsByParentKey={childWorkspaceRefsByParentKey}
                runningChildCountByParentKey={runningChildCountByParentKey}
                collapsedParentWorkspaces={collapsedParentWorkspaces}
                onToggleParentWorkspace={onToggleParentWorkspace}
                searchActive={searchActive}
                theme={theme}
                compact={compact}
                isActive={activeWorkspaceKey === wsRef.key}
                drag={drag}
                dragEnabled={sortMode === "custom"}
                onPress={onOpenWorkspace}
                onOpenMenu={onOpenWorkspaceMenu}
                onOpenInSplit={onOpenWorkspaceInSplit}
              />
            ))}
          </View>
        ) : (
          <View
            style={[
              styles.workspaceList,
              { borderLeftColor: accentColor },
            ]}
          >
            <Pressable
              accessibilityRole="button"
              onPress={() => onOpenProject(project.ref)}
              style={styles.emptyProjectRow}
            >
              <SidebarText style={[styles.emptyProjectText, { color: theme.colors.foregroundMuted }]}>
                {t("sidebar.emptyWorkspaces")}
              </SidebarText>
            </Pressable>
          </View>
        )
      ) : null}
    </View>
  );
}

/**
 * Renders a workspace group whose project is not present in `useProjects()`
 * (for example, remote-host workspaces or standalone directory sessions).
 */
interface FallbackProjectGroupItemProps {
  sectionId: string;
  projectKey: string;
  workspaceRefs: readonly WorkspaceRef[];
  savedWorkspaceOrder?: readonly string[];
  agentsByWorkspaceKey: ReadonlyMap<string, readonly AgentRef[]>;
  childWorkspaceRefsByParentKey: ReadonlyMap<string, readonly WorkspaceRef[]>;
  runningChildCountByParentKey: ReadonlyMap<string, number>;
  collapsedParentWorkspaces: ReadonlySet<string>;
  onToggleParentWorkspace(workspaceKey: string): void;
  searchActive: boolean;
  settings: CategorySettingsValues;
  theme: PluginTheme;
  compact: boolean;
  collapsed: boolean;
  runningCount: number;
  activeWorkspaceKey: string | null;
  hostLabelById: ReadonlyMap<string, string>;
  primaryHostId: string | null;
  accentColor: string;
  showTopDivider: boolean;
  sortMode: SidebarSortMode;
  drag: WorkspaceDragController;
  projectDrag: ProjectDragController;
  onToggleCollapse(projectKey: string): void;
  onOpenWorkspace(ref: WorkspaceRef): void;
  onOpenWorkspaceMenu: OpenWorkspaceMenu;
  onOpenWorkspaceInSplit?: OpenWorkspaceInSplit;
  onOpenProject(ref: ProjectRef): void;
  onManageSyntheticProject(project: PluginProjectSnapshot): void;
}

function FallbackProjectGroupItem({
  sectionId,
  projectKey,
  workspaceRefs,
  savedWorkspaceOrder,
  agentsByWorkspaceKey,
  childWorkspaceRefsByParentKey,
  runningChildCountByParentKey,
  collapsedParentWorkspaces,
  onToggleParentWorkspace,
  searchActive,
  settings,
  theme,
  compact,
  collapsed,
  runningCount,
  activeWorkspaceKey,
  hostLabelById,
  primaryHostId,
  accentColor,
  showTopDivider,
  sortMode,
  drag,
  projectDrag,
  onToggleCollapse,
  onOpenWorkspace,
  onOpenWorkspaceMenu,
  onOpenWorkspaceInSplit,
  onOpenProject,
  onManageSyntheticProject,
}: FallbackProjectGroupItemProps) {
  const { t } = useTranslation(messages);
  const firstWorkspace = useWorkspace(workspaceRefs[0]);
  const [hovered, setHovered] = useState(false);
  const blockHeightRef = useRef(44);

  const orderedWorkspaceRefs = useMemo(
    () =>
      sortMode === "custom"
        ? applySavedWorkspaceOrder(workspaceRefs, savedWorkspaceOrder)
        : workspaceRefs,
    [workspaceRefs, savedWorkspaceOrder, sortMode],
  );
  const orderedWorkspaceKeys = useMemo(
    () => orderedWorkspaceRefs.map((ws) => ws.key),
    [orderedWorkspaceRefs],
  );

  if (!firstWorkspace) {
    return null;
  }

  const isNoProject = isNoProjectRefKey(projectKey);
  const projectRef = firstWorkspace.project?.key
    ? firstWorkspace.project
    : ({
        kind: "project",
        hostId: firstWorkspace.hostId,
        id: firstWorkspace.projectId || projectKey,
        key: projectKey,
      } as unknown as ProjectRef);
  const syntheticProject: PluginProjectSnapshot = {
    ref: projectRef,
    hostId: firstWorkspace.hostId,
    displayName: isNoProject
      ? t("common.noProject")
      : firstWorkspace.projectDisplayName ||
        firstWorkspace.title ||
        firstWorkspace.name ||
        projectKey,
    rootPath: isNoProject
      ? ""
      : firstWorkspace.projectRootPath || firstWorkspace.directory || "",
    kind: isNoProject
      ? "directory"
      : firstWorkspace.projectKind ?? "directory",
    iconRevision: null,
  };

  const remoteHostLabel =
    primaryHostId && firstWorkspace.hostId !== primaryHostId
      ? hostLabelById.get(firstWorkspace.hostId) ?? firstWorkspace.hostId
      : null;
  const customIcon = resolveProjectCustomIcon(
    { refKey: syntheticProject.ref.key, id: syntheticProject.ref.id },
    settings,
  );
  const showActions = compact || hovered;

  const isDraggingSelf = projectDrag.dragState?.draggingKey === projectKey;
  const isDropTarget =
    projectDrag.dragState !== null &&
    projectDrag.dragState.targetSectionId === sectionId &&
    projectDrag.dragState.targetProjectKey === projectKey &&
    projectDrag.dragState.draggingKey !== projectKey;
  const dropBefore = isDropTarget && projectDrag.dragState?.position === "before";
  const dropAfter = isDropTarget && projectDrag.dragState?.position === "after";

  const handleProjectDragOver = (event: PointerEvent) => {
    if (
      sortMode === "custom" &&
      projectDrag.dragState &&
      projectDrag.dragState.draggingKey !== projectKey
    ) {
      projectDrag.updateHoverProject(
        sectionId,
        projectKey,
        getDropHalf(event, blockHeightRef.current),
      );
    }
  };

  return (
    <View
      onLayout={(event) => {
        blockHeightRef.current = event.nativeEvent.layout.height;
      }}
      onPointerEnter={handleProjectDragOver}
      onPointerMove={handleProjectDragOver}
      style={[
        styles.projectBlock,
        { opacity: isDraggingSelf ? 0.38 : 1 },
        showTopDivider
          ? {
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: theme.colors.border,
              paddingTop: 6,
            }
          : null,
      ]}
    >
      {dropBefore ? (
        <View
          pointerEvents="none"
          style={[
            styles.dropIndicatorTop,
            { backgroundColor: theme.colors.accent },
          ]}
        />
      ) : null}
      {dropAfter ? (
        <View
          pointerEvents="none"
          style={[
            styles.dropIndicatorBottom,
            { backgroundColor: theme.colors.accent },
          ]}
        />
      ) : null}
      <View
        {...contextMenuProps(() => onManageSyntheticProject(syntheticProject))}
        onPointerDown={(event) => {
          if (sortMode !== "custom") {
            return;
          }
          projectDrag.startPointerDown(
            sectionId,
            projectKey,
            syntheticProject.ref.id,
            event,
          );
        }}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        style={[
          styles.projectHeaderRow,
          {
            backgroundColor:
              hovered && !projectDrag.dragState
                ? theme.colors.surface1
                : "transparent",
          },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={syntheticProject.displayName}
          onPress={() => {
            if (projectDrag.shouldSuppressClick()) {
              return;
            }
            onToggleCollapse(projectKey);
          }}
          onLongPress={() => {
            if (projectDrag.dragState) {
              return;
            }
            onManageSyntheticProject(syntheticProject);
          }}
          style={({ pressed }) => [
            styles.projectLeft,
            { opacity: pressed && !projectDrag.dragState ? 0.75 : 1 },
          ]}
        >
          <View style={styles.chevronWrap}>
            <Icon
              name={collapsed ? "ChevronRight" : "ChevronDown"}
              size={12}
              color={theme.colors.foregroundMuted}
            />
          </View>
          <ProjectIcon project={syntheticProject} size={18} customIcon={customIcon} />
          <SidebarText
            numberOfLines={1}
            style={[styles.projectName, { color: theme.colors.foreground }]}
          >
            {syntheticProject.displayName}
          </SidebarText>
          {collapsed && runningCount > 0 ? (
            <PulsingDot
              size={6}
              color={getRunningColor(theme)}
              style={styles.projectRunningDot}
            />
          ) : null}
          {remoteHostLabel ? (
            <View style={[styles.remoteHostPill, { backgroundColor: theme.colors.surface2 }]}>
              <View style={styles.remoteHostPillIcon}>
                <Icon name="Server" size={9} color={theme.colors.foregroundMuted} />
              </View>
              <SidebarText
                numberOfLines={1}
                style={[styles.remoteHostPillText, { color: theme.colors.foregroundMuted }]}
              >
                {remoteHostLabel}
              </SidebarText>
            </View>
          ) : null}
          {collapsed && workspaceRefs.length > 0 && !showActions ? (
            <SidebarText style={[styles.projectCount, { color: theme.colors.foregroundMuted }]}>
              {workspaceRefs.length}
            </SidebarText>
          ) : null}
        </Pressable>

        <View
          onPointerDown={(event) => {
            event.stopPropagation?.();
          }}
          style={styles.projectRight}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("sidebar.manageProjectLabel", {
              name: syntheticProject.displayName,
            })}
            hitSlop={4}
            onPress={() => onManageSyntheticProject(syntheticProject)}
            style={({ pressed }) => [
              styles.rowActionBtn,
              {
                opacity: showActions ? 1 : 0.45,
                backgroundColor: pressed ? theme.colors.surface2 : "transparent",
              },
            ]}
          >
            <Icon name="MoreHorizontal" size={14} color={theme.colors.foregroundMuted} />
          </Pressable>
          {firstWorkspace.project != null ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("sidebar.openProjectLabel", {
                name: syntheticProject.displayName,
              })}
              hitSlop={4}
              onPress={() => onOpenProject(syntheticProject.ref)}
              style={({ pressed }) => [
                styles.rowActionBtn,
                {
                  opacity: showActions ? 1 : 0.45,
                  backgroundColor: pressed ? theme.colors.surface2 : "transparent",
                },
              ]}
            >
              <Icon name="Plus" size={14} color={theme.colors.foregroundMuted} />
            </Pressable>
          ) : null}
        </View>
      </View>

      {!collapsed ? (
        <View
          style={[
            styles.workspaceList,
            { borderLeftColor: accentColor },
          ]}
        >
          {orderedWorkspaceRefs.map((wsRef) => (
            <WorkspaceRowItem
              key={wsRef.key}
              projectKey={projectKey}
              workspaceRef={wsRef}
              orderedWorkspaceKeys={orderedWorkspaceKeys}
              agentRefs={agentsByWorkspaceKey.get(wsRef.key) ?? []}
              agentsByWorkspaceKey={agentsByWorkspaceKey}
              activeWorkspaceKey={activeWorkspaceKey}
              childWorkspaceRefsByParentKey={childWorkspaceRefsByParentKey}
              runningChildCountByParentKey={runningChildCountByParentKey}
              collapsedParentWorkspaces={collapsedParentWorkspaces}
              onToggleParentWorkspace={onToggleParentWorkspace}
              searchActive={searchActive}
              theme={theme}
              compact={compact}
              isActive={activeWorkspaceKey === wsRef.key}
              drag={drag}
              dragEnabled={sortMode === "custom"}
              onPress={onOpenWorkspace}
              onOpenMenu={onOpenWorkspaceMenu}
              onOpenInSplit={onOpenWorkspaceInSplit}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

interface SectionHeaderProps {
  sectionId?: string;
  title: string;
  icon: string;
  iconColor: string;
  count: number;
  isCollapsed: boolean;
  hasActivity: boolean;
  theme: PluginTheme;
  compact: boolean;
  mutedTitle?: boolean;
  projectDrag?: ProjectDragController;
  onToggle(): void;
  onEdit?(): void;
  onAddProject?(): void;
}

function SectionHeader({
  sectionId,
  title,
  icon,
  iconColor,
  count,
  isCollapsed,
  hasActivity,
  theme,
  compact,
  mutedTitle = false,
  projectDrag,
  onToggle,
  onEdit,
  onAddProject,
}: SectionHeaderProps) {
  const { t } = useTranslation(messages);
  const [hovered, setHovered] = useState(false);
  const isDropHighlight =
    Boolean(sectionId) &&
    projectDrag?.dragState !== null &&
    projectDrag?.dragState?.targetSectionId === sectionId &&
    projectDrag?.dragState?.targetProjectKey === null &&
    projectDrag?.dragState?.fromSectionId !== sectionId;

  const headerBg = isDropHighlight
    ? `${theme.colors.accent}24`
    : mutedTitle
      ? hovered
        ? theme.colors.surface2
        : theme.colors.surface1
      : hovered
        ? `${iconColor}20`
        : `${iconColor}14`;

  const handleHeaderDragOver = () => {
    if (sectionId && projectDrag?.dragState) {
      projectDrag.updateHoverSection(sectionId);
    }
  };

  return (
    <View
      {...contextMenuProps(onEdit)}
      onPointerEnter={() => {
        setHovered(true);
        handleHeaderDragOver();
      }}
      onPointerMove={handleHeaderDragOver}
      onPointerLeave={() => setHovered(false)}
      style={[
        styles.sectionHeaderRow,
        {
          backgroundColor: headerBg,
          borderColor: isDropHighlight
            ? theme.colors.accent
            : mutedTitle
              ? theme.colors.border
              : `${iconColor}2E`,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("sidebar.toggleSectionLabel", { title })}
        onPress={onToggle}
        onLongPress={onEdit}
        style={({ pressed }) => [
          styles.sectionHeaderLeft,
          { opacity: pressed ? 0.75 : 1 },
        ]}
      >
        <View style={styles.chevronWrap}>
          <Icon
            name={isCollapsed ? "ChevronRight" : "ChevronDown"}
            size={12}
            color={mutedTitle ? theme.colors.foregroundMuted : iconColor}
          />
        </View>
        <View
          style={[
            styles.sectionIconBadge,
            {
              backgroundColor: mutedTitle
                ? theme.colors.surface1
                : `${iconColor}28`,
            },
          ]}
        >
          <Icon name={icon} size={12} color={iconColor} />
        </View>
        <SidebarText
          numberOfLines={1}
          style={[
            styles.sectionTitle,
            { color: mutedTitle ? theme.colors.foregroundMuted : theme.colors.foreground },
          ]}
        >
          {title}
        </SidebarText>
        <View
          style={[
            styles.sectionCountBadge,
            {
              backgroundColor: mutedTitle
                ? theme.colors.surface1
                : `${iconColor}26`,
            },
          ]}
        >
          <SidebarText
            style={[
              styles.sectionCountText,
              { color: mutedTitle ? theme.colors.foregroundMuted : iconColor },
            ]}
          >
            {count}
          </SidebarText>
        </View>
        {isCollapsed && hasActivity ? (
          <PulsingDot
            size={6}
            color={getRunningColor(theme)}
            style={styles.sectionActivityDot}
          />
        ) : null}
      </Pressable>

      {onEdit || onAddProject ? (
        <View style={styles.sectionHeaderActions}>
          {onAddProject ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("sidebar.addProjectToSectionLabel", { title })}
              hitSlop={4}
              onPress={onAddProject}
              style={({ pressed }) => [
                styles.rowActionBtn,
                {
                  opacity: compact || hovered ? 1 : 0.4,
                  backgroundColor: pressed ? theme.colors.surface2 : "transparent",
                },
              ]}
            >
              <Icon name="Plus" size={12} color={theme.colors.foregroundMuted} />
            </Pressable>
          ) : null}
          {onEdit ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("sidebar.editSectionLabel", { title })}
              hitSlop={4}
              onPress={onEdit}
              style={({ pressed }) => [
                styles.rowActionBtn,
                {
                  opacity: compact || hovered ? 1 : 0.4,
                  backgroundColor: pressed ? theme.colors.surface2 : "transparent",
                },
              ]}
            >
              <Icon name="Pencil" size={11} color={theme.colors.foregroundMuted} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

interface ActiveSessionsHeaderProps {
  title: string;
  icon: string;
  accentColor: string;
  count: number;
  counts: Readonly<Record<ActiveStatusKey, number>>;
  selectedStatus: ActiveStatusFilter;
  isCollapsed: boolean;
  theme: PluginTheme;
  onToggle(): void;
  onExpand(): void;
  onSelectStatus(status: ActiveStatusFilter): void;
}

function ActiveSessionsHeader({
  title,
  icon,
  accentColor,
  count,
  counts,
  selectedStatus,
  isCollapsed,
  theme,
  onToggle,
  onExpand,
  onSelectStatus,
}: ActiveSessionsHeaderProps) {
  const { t } = useTranslation(messages);
  const [hovered, setHovered] = useState(false);
  const headerBg = hovered ? `${accentColor}20` : `${accentColor}14`;
  const visibleStatuses = ACTIVE_STATUS_ORDER.filter(
    (status) => counts[status] > 0,
  );

  const handleAllChipPress = () => {
    if (selectedStatus === "all") {
      onToggle();
      return;
    }
    onSelectStatus("all");
    if (isCollapsed) {
      onExpand();
    }
  };

  const handleStatusChipPress = (status: ActiveStatusKey) => {
    if (selectedStatus === status) {
      onSelectStatus("all");
      return;
    }
    onSelectStatus(status);
    if (isCollapsed) {
      onExpand();
    }
  };

  return (
    <View
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      style={[
        styles.sectionHeaderRow,
        {
          backgroundColor: headerBg,
          borderColor: `${accentColor}2E`,
        },
      ]}
    >
      <View style={[styles.sectionHeaderLeft, styles.activeHeaderLeft]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("sidebar.toggleSectionLabel", { title })}
          onPress={onToggle}
          style={({ pressed }) => [
            styles.activeHeaderToggle,
            { opacity: pressed ? 0.75 : 1 },
          ]}
        >
          <View style={styles.chevronWrap}>
            <Icon
              name={isCollapsed ? "ChevronRight" : "ChevronDown"}
              size={12}
              color={accentColor}
            />
          </View>
          <View style={[styles.sectionIconBadge, { backgroundColor: `${accentColor}28` }]}>
            <Icon name={icon} size={12} color={accentColor} />
          </View>
          <SidebarText
            numberOfLines={1}
            style={[styles.sectionTitle, { color: theme.colors.foreground }]}
          >
            {title}
          </SidebarText>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${t("common.all")} ${count}`}
          onPress={handleAllChipPress}
          style={({ pressed }) => [
            styles.sectionCountBadge,
            {
              backgroundColor:
                selectedStatus === "all"
                  ? `${accentColor}26`
                  : theme.colors.surface2,
              borderColor:
                selectedStatus === "all"
                  ? `${accentColor}66`
                  : theme.colors.border,
              borderWidth: 1,
              opacity: pressed ? 0.75 : 1,
            },
          ]}
        >
          <SidebarText
            style={[
              styles.sectionCountText,
              {
                color:
                  selectedStatus === "all"
                    ? accentColor
                    : theme.colors.foregroundMuted,
              },
            ]}
          >
            {count}
          </SidebarText>
        </Pressable>

        {isCollapsed && visibleStatuses.length === 0 ? (
          <PulsingDot
            size={6}
            color={accentColor}
            style={styles.sectionActivityDot}
          />
        ) : null}
      </View>

      {visibleStatuses.length > 0 ? (
        <View style={styles.activeHeaderStatusChips}>
          {visibleStatuses.map((status) => {
            const countForStatus = counts[status];
            const selected = selectedStatus === status;
            const statusColor = getIndicatorColor(status, theme);
            const statusLabel =
              status === "needs_input"
                ? t("status.needsInput")
                : status === "failed"
                  ? t("status.failed")
                  : status === "attention"
                    ? t("status.attention")
                    : t("status.running");
            const chipLabel = `${statusLabel} ${countForStatus}`;
            return (
              <Pressable
                key={status}
                accessibilityRole="button"
                accessibilityLabel={chipLabel}
                {...(Platform.OS === "web"
                  ? ({ title: chipLabel } as unknown as Record<string, never>)
                  : {})}
                onPress={() => handleStatusChipPress(status)}
                style={({ pressed }) => [
                  styles.activeHeaderStatusChip,
                  {
                    backgroundColor: selected
                      ? `${statusColor}28`
                      : `${statusColor}14`,
                    borderColor: selected ? statusColor : `${statusColor}38`,
                    opacity: pressed ? 0.75 : 1,
                  },
                ]}
              >
                {status === "running" ? (
                  <RunningSpinner size={9} color={statusColor} />
                ) : (
                  <View
                    style={[
                      styles.activeHeaderStatusDot,
                      { backgroundColor: statusColor },
                    ]}
                  />
                )}
                <SidebarText
                  style={[
                    styles.activeHeaderStatusCount,
                    {
                      color: statusColor,
                      opacity: selected ? 1 : 0.85,
                    },
                  ]}
                >
                  {countForStatus}
                </SidebarText>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

function firstLines(text: string, maxLines: number): string {
  const lines = text.split("\n");
  if (lines.length <= maxLines) {
    return text;
  }
  return `${lines.slice(0, maxLines).join("\n")}\n…`;
}

class SidebarErrorBoundary extends Component<
  {
    theme: PluginTheme;
    children: ReactNode;
  },
  {
    error: unknown;
    errorMessage: string;
    errorStack: string;
    componentStack: string;
  }
> {
  state = {
    error: null as unknown,
    errorMessage: "",
    errorStack: "",
    componentStack: "",
  };

  static getDerivedStateFromError(error: unknown) {
    return {
      error,
      errorMessage:
        error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    this.setState({
      error,
      errorMessage:
        error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      errorStack: error instanceof Error && error.stack ? error.stack : "",
      componentStack: info.componentStack ?? "",
    });
  }

  private handleRetry = () => {
    this.setState({
      error: null,
      errorMessage: "",
      errorStack: "",
      componentStack: "",
    });
  };

  private handleCopy = () => {
    const { errorMessage, componentStack, errorStack } = this.state;
    const text = [errorMessage, componentStack, errorStack]
      .filter((part) => part.length > 0)
      .join("\n\n");
    try {
      void copyText(text).catch(() => {});
    } catch {
      // Clipboard access can fail on some platforms; keep the error UI usable.
    }
  };

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    const { theme } = this.props;
    return (
      <NativeScrollView
        style={[styles.errorBoundaryScroll, { backgroundColor: theme.colors.surface0 }]}
        contentContainerStyle={styles.errorBoundaryContent}
      >
        <Text
          selectable
          style={[styles.errorBoundaryTitle, { color: theme.colors.foreground }]}
        >
          Section Sidebar render error
        </Text>
        <Text
          selectable
          style={[styles.errorBoundaryMessage, { color: theme.colors.statusDanger }]}
        >
          {this.state.errorMessage}
        </Text>
        {this.state.componentStack ? (
          <>
            <Text
              style={[styles.errorBoundaryLabel, { color: theme.colors.foregroundMuted }]}
            >
              Component stack
            </Text>
            <Text
              selectable
              style={[styles.errorBoundaryStack, { color: theme.colors.foregroundMuted }]}
            >
              {firstLines(this.state.componentStack, 20)}
            </Text>
          </>
        ) : null}
        {this.state.errorStack ? (
          <>
            <Text
              style={[styles.errorBoundaryLabel, { color: theme.colors.foregroundMuted }]}
            >
              Error stack
            </Text>
            <Text
              selectable
              style={[styles.errorBoundaryStack, { color: theme.colors.foregroundMuted }]}
            >
              {firstLines(this.state.errorStack, 20)}
            </Text>
          </>
        ) : null}
        <View style={styles.errorBoundaryButtons}>
          <Pressable
            accessibilityRole="button"
            onPress={this.handleCopy}
            style={({ pressed }) => [
              styles.errorBoundaryButton,
              {
                backgroundColor: pressed
                  ? theme.colors.surface2
                  : theme.colors.surface1,
                borderColor: theme.colors.border,
              },
            ]}
          >
            <Text
              style={[styles.errorBoundaryButtonText, { color: theme.colors.foreground }]}
            >
              Copy error
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={this.handleRetry}
            style={({ pressed }) => [
              styles.errorBoundaryButton,
              {
                backgroundColor: pressed
                  ? theme.colors.surface2
                  : theme.colors.surface1,
                borderColor: theme.colors.border,
              },
            ]}
          >
            <Text
              style={[styles.errorBoundaryButtonText, { color: theme.colors.foreground }]}
            >
              Retry
            </Text>
          </Pressable>
        </View>
      </NativeScrollView>
    );
  }
}

export function createSectionedSidebarView(openCategoriesSettings: () => void) {
  function SectionedSidebarViewInner({
    theme,
    layout,
    active,
    navigation,
    dismiss,
  }: PluginSidebarViewProps) {
    const { t } = useTranslation(messages);
    const hosts = useHosts();
    const category = useCategorySettings();
    const createProjectRpc = useRpc(projectCreateRpc);
    const deleteProjectRpc = useRpc(projectDeleteRpc);
    const setProjectIconRpc = useRpc(projectIconSetRpc);
    const clearProjectIconRpc = useRpc(projectIconClearRpc);
    const allProjectRefs = useProjects();
    const toast = useToast();
    const paseo = usePaseo();
    const splitBridge = useSplitBridge();
    const sidebarRootRef = useRef<View | null>(null);
    const [deletingProject, setDeletingProject] = useState(false);
    const [workspaceMenuTarget, setWorkspaceMenuTarget] =
      useState<WorkspaceContextMenuTarget | null>(null);
    const {
      collapsedSections,
      collapsedProjects,
      collapsedParentWorkspaces,
      toggleSection,
      toggleProject,
      toggleParentWorkspace,
      sortMode,
      setSortMode,
    } = useSidebarCollapseState();

    const [selectedHostId, setSelectedHostId] = useState<string | null>(null);
    const [searchOpen, setSearchOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState("");
    const [searchInputKey, setSearchInputKey] = useState(0);
    const [sortOpen, setSortOpen] = useState(false);
    const [hoveredSortMode, setHoveredSortMode] = useState<SidebarSortMode | null>(
      null,
    );
    const [hoveredSortTrigger, setHoveredSortTrigger] = useState(false);
    const [activeStatusFilter, setActiveStatusFilter] =
      useState<ActiveStatusFilter>("all");

    const [sectionModalOpen, setSectionModalOpen] = useState(false);
    const [editingSection, setEditingSection] = useState<CategorySection | null>(null);
    const [pendingAssignProject, setPendingAssignProject] =
      useState<PluginProjectSnapshot | null>(null);
    const [pendingQuickAssignRef, setPendingQuickAssignRef] =
      useState<ProjectRef | null>(null);
    const [addProjectModalOpen, setAddProjectModalOpen] = useState(false);
    const [addProjectInitialSectionId, setAddProjectInitialSectionId] =
      useState<string | null>(null);
    const [creatingProject, setCreatingProject] = useState(false);
    const [quickAssignQueue, setQuickAssignQueue] = useState<readonly ProjectRef[]>([]);
    const [assigningQuickProject, setAssigningQuickProject] = useState(false);
    const [assignModalProject, setAssignModalProject] =
      useState<PluginProjectSnapshot | null>(null);
    const [projectIconModalProject, setProjectIconModalProject] =
      useState<PluginProjectSnapshot | null>(null);
    const [renamingProject, setRenamingProject] =
      useState<PluginProjectSnapshot | null>(null);
    const [editingWorkspace, setEditingWorkspace] =
      useState<PluginWorkspaceSnapshot | null>(null);
    const [editingAgent, setEditingAgent] =
      useState<PluginAgentSnapshot | null>(null);
    const [optimisticWorkspaceOrder, setOptimisticWorkspaceOrder] = useState<
      Record<string, string[]>
    >({});
    const [optimisticProjectOrder, setOptimisticProjectOrder] = useState<
      Record<string, string[]>
    >({});

    useEffect(() => {
      if (!sortOpen) {
        setHoveredSortMode(null);
      }
    }, [sortOpen]);

    const baselineInitializedRef = useRef(false);
    const seenProjectKeysRef = useRef<Set<string>>(new Set());
    const seenHostIdsRef = useRef<Set<string>>(new Set());
    const suppressedProjectIdsRef = useRef<Set<string>>(new Set());
    const quickAssignQueueRef = useRef<readonly ProjectRef[]>([]);

    const updateQuickAssignQueue = useCallback(
      (updater: (queue: readonly ProjectRef[]) => readonly ProjectRef[]) => {
        const next = updater(quickAssignQueueRef.current);
        if (next === quickAssignQueueRef.current) {
          return;
        }
        quickAssignQueueRef.current = next;
        setQuickAssignQueue(next);
      },
      [],
    );

    useEffect(() => {
      if (!category.isReady) {
        return;
      }
      const result = detectNewProjectRefs({
        ready: category.isReady,
        projectRefs: allProjectRefs,
        hosts,
        queue: quickAssignQueueRef.current,
        baselineInitialized: baselineInitializedRef.current,
        seenProjectKeys: seenProjectKeysRef.current,
        seenHostIds: seenHostIdsRef.current,
        suppressedProjectIds: suppressedProjectIdsRef.current,
      });
      baselineInitializedRef.current = result.baselineInitialized;
      seenProjectKeysRef.current = result.seenProjectKeys;
      seenHostIdsRef.current = result.seenHostIds;
      if (result.queue !== quickAssignQueueRef.current) {
        quickAssignQueueRef.current = result.queue;
        setQuickAssignQueue(result.queue);
      }
    }, [category.isReady, allProjectRefs, hosts]);

    useEffect(() => {
      if (category.isReady) {
        setOptimisticWorkspaceOrder({});
      }
    }, [category.isReady, category.values.workspaceOrderByProject]);

    useEffect(() => {
      if (category.isReady) {
        setOptimisticProjectOrder({});
      }
    }, [category.isReady, category.values.projectOrderBySection]);

    const handleCommitWorkspaceOrder = useCallback(
      (projectKey: string, nextKeys: string[]) => {
        setOptimisticWorkspaceOrder((prev) => ({
          ...prev,
          [projectKey]: nextKeys,
        }));
        void category.setWorkspaceOrder(projectKey, nextKeys);
      },
      [category],
    );

    const workspaceDrag = useWorkspaceDragController(handleCommitWorkspaceOrder);

    const getSavedWorkspaceOrder = (projectKey: string): readonly string[] | undefined =>
      optimisticWorkspaceOrder[projectKey] ??
      category.values.workspaceOrderByProject[projectKey];

    const getSavedProjectOrder = useCallback(
      (sectionId: string): readonly string[] | undefined =>
        optimisticProjectOrder[sectionId] ??
        category.values.projectOrderBySection[sectionId],
      [optimisticProjectOrder, category.values.projectOrderBySection],
    );

    const primaryHostId = hosts[0]?.serverId ?? null;
    const activeHostFilter = useMemo(
      () =>
        selectedHostId && hosts.some((host) => host.serverId === selectedHostId)
          ? [selectedHostId]
          : undefined,
      [hosts, selectedHostId],
    );

    const hostLabelById = useMemo(() => {
      const map = new Map<string, string>();
      for (const host of hosts) {
        map.set(host.serverId, host.label);
      }
      return map;
    }, [hosts]);

    const baseDirectoryGroups = useProjects({
      groupBy: (project) =>
        `${project.hostId}\u0000${extractParentDirectory(project.rootPath)}`,
    });

    const projectIconGroups = useProjects({
      groupBy: (project) =>
        JSON.stringify([
          project.hostId,
          project.ref.id,
          project.ref.key,
          project.rootPath,
          project.iconRevision ?? "",
        ]),
    });

    const projectIconDescriptors = useMemo<ProjectIconDescriptor[]>(() => {
      const descriptors: ProjectIconDescriptor[] = [];
      for (const group of projectIconGroups) {
        try {
          const parsed: unknown = JSON.parse(group.key);
          if (!Array.isArray(parsed) || parsed.length < 5) {
            continue;
          }
          const [hostId, projectId, refKey, rootPath, iconRevision] = parsed;
          if (
            typeof hostId !== "string" ||
            typeof projectId !== "string" ||
            typeof refKey !== "string" ||
            typeof rootPath !== "string"
          ) {
            continue;
          }
          const customIcon = resolveProjectCustomIcon(
            { refKey, id: projectId },
            category.values,
          );
          if (customIcon && customIcon.kind !== "image") {
            continue;
          }
          descriptors.push({
            hostId,
            projectId,
            rootPath,
            iconRevision:
              typeof iconRevision === "string" && iconRevision.length > 0
                ? iconRevision
                : null,
            customIconRevision:
              customIcon?.kind === "image" ? customIcon.revision : null,
          });
        } catch {
          // Ignore malformed group keys.
        }
      }
      return descriptors;
    }, [projectIconGroups, category.values]);

    const basePathSuggestionsByHost = useMemo(
      () =>
        deriveBaseDirectorySuggestionsFromGroups(
          baseDirectoryGroups.map((group) => {
            const separatorIndex = group.key.indexOf("\u0000");
            return {
              hostId:
                separatorIndex >= 0 ? group.key.slice(0, separatorIndex) : "",
              parentDirectory:
                separatorIndex >= 0 ? group.key.slice(separatorIndex + 1) : group.key,
              count: group.items.length,
            };
          }),
        ),
      [baseDirectoryGroups],
    );

    const normalizedQuery = searchQuery.trim().toLowerCase();
    const onlineHostIds = useMemo(() => getOnlineHostIdSet(hosts), [hosts]);
    const workspaceOriginGroups = useWorkspaces({
      groupBy: (workspace) =>
        JSON.stringify([
          workspace.ref.key,
          workspace.project?.key ?? null,
          workspace.projectId ?? null,
          workspace.projectDisplayName ?? null,
          workspace.projectRootPath ?? null,
          workspace.parentWorkspace?.key ?? null,
        ]),
    });
    const workspaceOriginByKey = useMemo<Map<string, WorkspaceProjectOrigin>>(
      () => {
        const map = new Map<string, WorkspaceProjectOrigin>();
        for (const group of workspaceOriginGroups) {
          try {
            const parsed: unknown = JSON.parse(group.key);
            if (!Array.isArray(parsed) || parsed.length < 6) {
              continue;
            }
            const [
              workspaceKey,
              projectRefKey,
              projectId,
              projectDisplayName,
              projectRootPath,
              parentWorkspaceKey,
            ] = parsed;
            if (typeof workspaceKey !== "string" || workspaceKey.length === 0) {
              continue;
            }
            map.set(workspaceKey, {
              workspaceKey,
              projectRefKey:
                typeof projectRefKey === "string" ? projectRefKey : null,
              projectId: typeof projectId === "string" ? projectId : null,
              projectDisplayName:
                typeof projectDisplayName === "string"
                  ? projectDisplayName
                  : null,
              projectRootPath:
                typeof projectRootPath === "string" ? projectRootPath : null,
              parentWorkspaceKey:
                typeof parentWorkspaceKey === "string"
                  ? parentWorkspaceKey
                  : null,
            });
          } catch {
            // Ignore malformed group keys.
          }
        }
        return map;
      },
      [workspaceOriginGroups],
    );

    const compareWorkspaceForMode = useCallback(
      (a: PluginWorkspaceSnapshot, b: PluginWorkspaceSnapshot) =>
        compareWorkspacesByMode(
          a,
          b,
          sortMode,
          onlineHostIds,
          hosts.length,
        ),
      [sortMode, onlineHostIds, hosts.length],
    );

    const projectNameMetaGroups = useProjects({
      hosts: activeHostFilter,
      groupBy: (project) =>
        JSON.stringify([project.ref.key, project.displayName]),
    });

    const workspaceSortMetaGroups = useWorkspaces({
      hosts: activeHostFilter,
      where: (workspace) => !workspace.background,
      groupBy: (workspace) => {
        const effective = resolveEffectiveWorkspaceProject(
          workspace,
          workspaceOriginByKey,
        );
        return JSON.stringify([
          effective.refKey,
          effective.displayName,
          workspace.hostId,
          workspace.indicator,
          workspace.lastPromptAt ?? workspace.createdAt ?? "",
        ]);
      },
    });

    const projectSortMetaByKey = useMemo<Map<string, ProjectSortMeta>>(() => {
      const meta = new Map<string, ProjectSortMeta>();

      for (const group of projectNameMetaGroups) {
        try {
          const parsed: unknown = JSON.parse(group.key);
          if (!Array.isArray(parsed) || parsed.length < 2) {
            continue;
          }
          const [projectKey, displayName] = parsed;
          if (
            typeof projectKey !== "string" ||
            typeof displayName !== "string"
          ) {
            continue;
          }
          const existing = meta.get(projectKey);
          meta.set(projectKey, {
            displayName,
            latestActivityAt: existing?.latestActivityAt ?? null,
            attentionPriority: existing?.attentionPriority ?? 5,
          });
        } catch {
          // Ignore malformed group keys.
        }
      }

      for (const group of workspaceSortMetaGroups) {
        try {
          const parsed: unknown = JSON.parse(group.key);
          if (!Array.isArray(parsed) || parsed.length < 5) {
            continue;
          }
          const [
            projectKey,
            projectDisplayName,
            hostId,
            indicator,
            timestamp,
          ] = parsed;
          if (
            typeof projectKey !== "string" ||
            typeof projectDisplayName !== "string" ||
            typeof hostId !== "string" ||
            typeof indicator !== "string"
          ) {
            continue;
          }
          const existing = meta.get(projectKey);
          const timestampValue =
            typeof timestamp === "string" && timestamp.length > 0
              ? timestamp
              : null;
          const latestActivityAt =
            existing?.latestActivityAt && timestampValue
              ? timestampValue > existing.latestActivityAt
                ? timestampValue
                : existing.latestActivityAt
              : existing?.latestActivityAt ?? timestampValue;
          const workspacePriority = isHostOnline(
            hostId,
            onlineHostIds,
            hosts.length,
          )
            ? WORKSPACE_ATTENTION_PRIORITY[indicator] ?? 6
            : 5;
          const attentionPriority = Math.min(
            existing?.attentionPriority ?? 5,
            workspacePriority,
          );
          meta.set(projectKey, {
            displayName:
              existing?.displayName ??
              (projectDisplayName || projectKey),
            latestActivityAt,
            attentionPriority,
          });
        } catch {
          // Ignore malformed group keys.
        }
      }

      return meta;
    }, [
      projectNameMetaGroups,
      workspaceSortMetaGroups,
      onlineHostIds,
      hosts.length,
    ]);

    // Count non-background workspaces per host (unfiltered by host selection) for host pills.
    const workspaceGroupsByHost = useWorkspaces({
      where: (workspace) => !workspace.background,
      groupBy: (workspace) => workspace.hostId,
    });

    const workspaceCountByHost = useMemo(() => {
      const map = new Map<string, number>();
      for (const group of workspaceGroupsByHost) {
        map.set(group.key, group.items.length);
      }
      return map;
    }, [workspaceGroupsByHost]);

    // All non-background agents across selected host(s), grouped by workspace key.
    const agentGroupsByWorkspace = useAgents({
      hosts: activeHostFilter,
      where: (agent) => !agent.background,
      groupBy: (agent) =>
        agent.workspace?.key ?? agent.workspaceId ?? agent.id,
      orderBy: compareAgents,
    });

    const agentsByWorkspaceKey = useMemo(() => {
      const map = new Map<string, readonly AgentRef[]>();
      for (const group of agentGroupsByWorkspace) {
        map.set(group.key, group.items);
      }
      return map;
    }, [agentGroupsByWorkspace]);

    const rootAgentWorkspaceGroups = useAgents({
      hosts: activeHostFilter,
      where: (agent) => !agent.background && agent.parentAgent === null,
      groupBy: (agent) =>
        agent.workspace?.key ?? agent.workspaceId ?? agent.id,
    });
    const subagentWorkspaceGroups = useAgents({
      hosts: activeHostFilter,
      where: (agent) => !agent.background && agent.parentAgent !== null,
      groupBy: (agent) =>
        agent.workspace?.key ?? agent.workspaceId ?? agent.id,
    });
    const rootAgentWorkspaceKeySet = useMemo(
      () => new Set(rootAgentWorkspaceGroups.map((group) => group.key)),
      [rootAgentWorkspaceGroups],
    );
    const subagentWorkspaceKeySet = useMemo(
      () => new Set(subagentWorkspaceGroups.map((group) => group.key)),
      [subagentWorkspaceGroups],
    );

    const visibleWorkspaceRefs = useWorkspaces({
      hosts: activeHostFilter,
      where: (workspace) => !workspace.background,
      orderBy: compareWorkspaceForMode,
    });
    const visibleWorkspaceRefByKey = useMemo(() => {
      const map = new Map<string, WorkspaceRef>();
      for (const ref of visibleWorkspaceRefs) {
        map.set(ref.key, ref);
      }
      return map;
    }, [visibleWorkspaceRefs]);

    const workspaceNestMetaGroups = useWorkspaces({
      hosts: activeHostFilter,
      where: (workspace) => !workspace.background,
      groupBy: (workspace) => {
        const effective = resolveEffectiveWorkspaceProject(
          workspace,
          workspaceOriginByKey,
        );
        return JSON.stringify({
          key: workspace.ref.key,
          hostId: workspace.hostId,
          parentWorkspaceKey: workspace.parentWorkspace?.key ?? null,
          hasParentAgent: workspace.parentAgent != null,
          isProjectless: !workspace.project && !workspace.projectId,
          title: workspace.title ?? "",
          name: workspace.name,
          branch: workspace.branch ?? "",
          displayName: effective.displayName,
          indicator: workspace.indicator as string,
        });
      },
    });

    const workspaceNestMetaByKey = useMemo<Map<string, WorkspaceNestMeta>>(
      () => {
        const map = new Map<string, WorkspaceNestMeta>();
        for (const group of workspaceNestMetaGroups) {
          try {
            const parsed: unknown = JSON.parse(group.key);
            if (!parsed || typeof parsed !== "object") {
              continue;
            }
            const value = parsed as Record<string, unknown>;
            if (typeof value.key !== "string" || value.key.length === 0) {
              continue;
            }
            map.set(value.key, {
              key: value.key,
              hostId: typeof value.hostId === "string" ? value.hostId : "",
              parentWorkspaceKey:
                typeof value.parentWorkspaceKey === "string"
                  ? value.parentWorkspaceKey
                  : null,
              hasParentAgent: value.hasParentAgent === true,
              isProjectless: value.isProjectless === true,
              title: typeof value.title === "string" ? value.title : "",
              name: typeof value.name === "string" ? value.name : "",
              branch: typeof value.branch === "string" ? value.branch : "",
              displayName:
                typeof value.displayName === "string" ? value.displayName : "",
              indicator:
                typeof value.indicator === "string" ? value.indicator : "",
            });
          } catch {
            // Ignore malformed group keys.
          }
        }
        return map;
      },
      [workspaceNestMetaGroups],
    );

    const allOnlineWorkspaceStateGroups = useWorkspaces({
      where: (workspace) =>
        !workspace.background &&
        isHostOnline(workspace.hostId, onlineHostIds, hosts.length),
      groupBy: (workspace) =>
        JSON.stringify([
          workspace.ref.key,
          workspace.hostId,
          workspace.indicator,
        ]),
    });
    const allOnlineWorkspaceState = useMemo(() => {
      const refByKey = new Map<string, WorkspaceRef>();
      const indicatorByKey = new Map<string, string>();
      for (const group of allOnlineWorkspaceStateGroups) {
        try {
          const parsed: unknown = JSON.parse(group.key);
          if (!Array.isArray(parsed) || parsed.length < 3) {
            continue;
          }
          const [workspaceKey, , indicator] = parsed;
          if (
            typeof workspaceKey !== "string" ||
            workspaceKey.length === 0 ||
            typeof indicator !== "string"
          ) {
            continue;
          }
          const ref = group.items[0];
          if (!ref) {
            continue;
          }
          refByKey.set(workspaceKey, ref);
          indicatorByKey.set(workspaceKey, indicator);
        } catch {
          // Ignore malformed group keys.
        }
      }
      return { refByKey, indicatorByKey };
    }, [allOnlineWorkspaceStateGroups]);

    const clearableAllWorkspaceKeys = useMemo(
      () =>
        collectClearableWorkspaceKeys(
          Array.from(allOnlineWorkspaceState.refByKey.keys()),
          allOnlineWorkspaceState.indicatorByKey,
        ),
      [allOnlineWorkspaceState],
    );

    const clearableOrphanAgentRefs = useAgents({
      where: (agent) => {
        if (agent.background || agent.parentAgent !== null) {
          return false;
        }
        if (!isHostOnline(agent.hostId, onlineHostIds, hosts.length)) {
          return false;
        }
        if (!agent.requiresAttention) {
          return false;
        }
        if (
          agent.attentionReason !== "finished" &&
          agent.attentionReason !== "error"
        ) {
          return false;
        }
        const workspaceKey =
          agent.workspace?.key ?? agent.workspaceId ?? agent.id;
        return !allOnlineWorkspaceState.refByKey.has(workspaceKey);
      },
    });
    const clearableAllCount =
      clearableAllWorkspaceKeys.length + clearableOrphanAgentRefs.length;

    const nestableWorkspaces = useMemo(
      () =>
        visibleWorkspaceRefs.map((ref) => {
          const meta = workspaceNestMetaByKey.get(ref.key);
          const isSubagentWorkspace =
            meta !== undefined &&
            (meta.hasParentAgent ||
              (subagentWorkspaceKeySet.has(ref.key) &&
                !rootAgentWorkspaceKeySet.has(ref.key)) ||
              meta.isProjectless);
          return {
            key: ref.key,
            parentWorkspaceKey:
              meta?.parentWorkspaceKey ??
              workspaceOriginByKey.get(ref.key)?.parentWorkspaceKey ??
              null,
            isSubagentWorkspace,
          };
        }),
      [
        visibleWorkspaceRefs,
        workspaceNestMetaByKey,
        workspaceOriginByKey,
        rootAgentWorkspaceKeySet,
        subagentWorkspaceKeySet,
      ],
    );

    const nestedWorkspacePartition = useMemo(
      () => partitionNestedWorkspaces(nestableWorkspaces),
      [nestableWorkspaces],
    );
    const nestedChildKeys = nestedWorkspacePartition.nestedChildKeys;
    const childKeysByParentKey =
      nestedWorkspacePartition.childKeysByParentKey;
    const activeDescendantRollupByParentKey = useMemo(() => {
      const indicatorByWorkspaceKey = new Map<string, string>();
      for (const [key, meta] of workspaceNestMetaByKey) {
        indicatorByWorkspaceKey.set(key, meta.indicator);
      }
      return computeActiveDescendantRollup(
        childKeysByParentKey,
        indicatorByWorkspaceKey,
      );
    }, [childKeysByParentKey, workspaceNestMetaByKey]);
    const descendantActiveIndicatorByParentKey = useMemo(() => {
      const map = new Map<string, ActiveStatusKey>();
      for (const [parentKey, rollup] of activeDescendantRollupByParentKey) {
        if (rollup.highestIndicator !== null) {
          map.set(parentKey, rollup.highestIndicator);
        }
      }
      return map;
    }, [activeDescendantRollupByParentKey]);
    const excludedActiveWorkspaceKeys = useMemo(() => {
      const set = new Set<string>();
      for (const key of nestedChildKeys) {
        set.add(key);
      }
      for (const key of subagentWorkspaceKeySet) {
        if (!rootAgentWorkspaceKeySet.has(key)) {
          set.add(key);
        }
      }
      return set;
    }, [
      nestedChildKeys,
      subagentWorkspaceKeySet,
      rootAgentWorkspaceKeySet,
    ]);
    const matchesActiveWorkspace = useCallback(
      (workspace: PluginWorkspaceSnapshot) => {
        if (
          !isActiveSessionWorkspace(
            workspace,
            excludedActiveWorkspaceKeys,
            descendantActiveIndicatorByParentKey,
          )
        ) {
          return false;
        }
        if (!isHostOnline(workspace.hostId, onlineHostIds, hosts.length)) {
          return false;
        }
        if (!normalizedQuery) {
          return true;
        }
        const effective = resolveEffectiveWorkspaceProject(
          workspace,
          workspaceOriginByKey,
        );
        const hostName = hostLabelById.get(workspace.hostId) ?? "";
        const hay = [
          workspace.title ?? "",
          workspace.name,
          workspace.branch ?? "",
          effective.displayName,
          hostName,
        ]
          .join(" ")
          .toLowerCase();
        return hay.includes(normalizedQuery);
      },
      [
        hostLabelById,
        hosts.length,
        normalizedQuery,
        onlineHostIds,
        workspaceOriginByKey,
        excludedActiveWorkspaceKeys,
        descendantActiveIndicatorByParentKey,
      ],
    );
    const compareActiveWorkspaceByEffectiveIndicator = useCallback(
      (a: PluginWorkspaceSnapshot, b: PluginWorkspaceSnapshot) => {
        const aEffective =
          resolveEffectiveActiveIndicator(
            a.indicator as string,
            descendantActiveIndicatorByParentKey.get(a.ref.key),
          ) ?? (a.indicator as string);
        const bEffective =
          resolveEffectiveActiveIndicator(
            b.indicator as string,
            descendantActiveIndicatorByParentKey.get(b.ref.key),
          ) ?? (b.indicator as string);
        return compareActiveWorkspaces(
          {
            indicator: a.indicator,
            effectiveIndicator: aEffective,
            title: a.title,
            name: a.name,
            lastPromptAt: a.lastPromptAt,
            createdAt: a.createdAt,
          },
          {
            indicator: b.indicator,
            effectiveIndicator: bEffective,
            title: b.title,
            name: b.name,
            lastPromptAt: b.lastPromptAt,
            createdAt: b.createdAt,
          },
        );
      },
      [descendantActiveIndicatorByParentKey],
    );

    const matchingWorkspaceKeys = useMemo(() => {
      const set = new Set<string>();
      if (!normalizedQuery) {
        return set;
      }
      for (const meta of workspaceNestMetaByKey.values()) {
        const hostName = hostLabelById.get(meta.hostId) ?? "";
        const hay = [
          meta.title,
          meta.name,
          meta.branch,
          meta.displayName,
          hostName,
        ]
          .join(" ")
          .toLowerCase();
        if (hay.includes(normalizedQuery)) {
          set.add(meta.key);
        }
      }
      return set;
    }, [workspaceNestMetaByKey, normalizedQuery, hostLabelById]);

    const workspaceSubtreeMatchKeySet = useMemo(() => {
      const matched = new Set<string>();
      if (!normalizedQuery) {
        return matched;
      }
      const memo = new Map<string, boolean>();
      const visit = (key: string, stack: Set<string>): boolean => {
        if (memo.has(key)) {
          return memo.get(key) ?? false;
        }
        if (stack.has(key)) {
          return false;
        }
        stack.add(key);
        let hasMatch = matchingWorkspaceKeys.has(key);
        for (const childKey of childKeysByParentKey.get(key) ?? []) {
          if (visit(childKey, stack)) {
            hasMatch = true;
          }
        }
        stack.delete(key);
        memo.set(key, hasMatch);
        if (hasMatch) {
          matched.add(key);
        }
        return hasMatch;
      };
      for (const ref of visibleWorkspaceRefs) {
        visit(ref.key, new Set());
      }
      return matched;
    }, [
      normalizedQuery,
      matchingWorkspaceKeys,
      childKeysByParentKey,
      visibleWorkspaceRefs,
    ]);

    const childWorkspaceRefsByParentKey = useMemo(() => {
      const refByKey = new Map(
        visibleWorkspaceRefs.map((ref) => [ref.key, ref]),
      );
      const map = new Map<string, readonly WorkspaceRef[]>();
      for (const [parentKey, childKeys] of childKeysByParentKey) {
        const refs: WorkspaceRef[] = [];
        for (const childKey of childKeys) {
          if (
            normalizedQuery &&
            !workspaceSubtreeMatchKeySet.has(childKey)
          ) {
            continue;
          }
          const ref = refByKey.get(childKey);
          if (ref) {
            refs.push(ref);
          }
        }
        if (refs.length > 0 || normalizedQuery.length === 0) {
          map.set(parentKey, refs);
        }
      }
      return map;
    }, [
      visibleWorkspaceRefs,
      childKeysByParentKey,
      normalizedQuery,
      workspaceSubtreeMatchKeySet,
    ]);

    const runningChildCountByParentKey = useMemo(() => {
      const counts = new Map<string, number>();
      for (const [parentKey, rollup] of activeDescendantRollupByParentKey) {
        counts.set(parentKey, rollup.runningCount);
      }
      return counts;
    }, [activeDescendantRollupByParentKey]);

    // All non-background workspaces across selected host(s), grouped by project key.
    const workspaceGroupsByProject = useWorkspaces({
      hosts: activeHostFilter,
      where: (workspace) => {
        if (workspace.background) {
          return false;
        }
        if (nestedChildKeys.has(workspace.ref.key)) {
          return false;
        }
        if (!normalizedQuery) {
          return true;
        }
        return workspaceSubtreeMatchKeySet.has(workspace.ref.key);
      },
      groupBy: (workspace) =>
        resolveEffectiveWorkspaceProject(workspace, workspaceOriginByKey).refKey,
      orderBy: compareWorkspaceForMode,
    });

    const workspacesByProjectKey = useMemo(() => {
      const map = new Map<string, readonly WorkspaceRef[]>();
      for (const group of workspaceGroupsByProject) {
        map.set(group.key, group.items);
      }
      return map;
    }, [workspaceGroupsByProject]);

    const visibleWorkspaceKeySet = useMemo(() => {
      const set = new Set<string>();
      for (const ref of visibleWorkspaceRefs) {
        set.add(ref.key);
      }
      for (const key of nestedChildKeys) {
        set.add(key);
      }
      return set;
    }, [visibleWorkspaceRefs, nestedChildKeys]);

    // Any agent whose workspace isn't in the visible workspace list (e.g. standalone remote sessions).
    const orphanAgents = useAgents({
      hosts: activeHostFilter,
      where: (agent) =>
        !agent.background &&
        !visibleWorkspaceKeySet.has(
          agent.workspace?.key ?? agent.workspaceId ?? agent.id,
        ),
      orderBy: (a, b) => compareAgentsByMode(a, b, sortMode),
    });

    const activeWorkspaceRefs = useWorkspaces({
      hosts: activeHostFilter,
      where: matchesActiveWorkspace,
      orderBy: compareActiveWorkspaceByEffectiveIndicator,
    });

    const activeWorkspaceIndicatorGroups = useWorkspaces({
      hosts: activeHostFilter,
      where: matchesActiveWorkspace,
      groupBy: (workspace) =>
        resolveEffectiveActiveIndicator(
          workspace.indicator as string,
          descendantActiveIndicatorByParentKey.get(workspace.ref.key),
        ) ?? (workspace.indicator as string),
      orderBy: compareActiveWorkspaceByEffectiveIndicator,
    });

    const activeOrphanAgentGroups = useAgents({
      hosts: activeHostFilter,
      where: (agent) =>
        isActiveOrAttentionAgent(agent) &&
        agent.parentAgent === null &&
        isHostOnline(agent.hostId, onlineHostIds, hosts.length) &&
        !visibleWorkspaceKeySet.has(
          agent.workspace?.key ?? agent.workspaceId ?? agent.id,
        ),
      groupBy: (agent) => classifyActiveAgentStatus(agent),
      orderBy: compareAgents,
    });

    const activeWorkspacesByStatus = useMemo(() => {
      const map = new Map<ActiveStatusKey, readonly WorkspaceRef[]>();
      for (const group of activeWorkspaceIndicatorGroups) {
        map.set(group.key as ActiveStatusKey, group.items);
      }
      return map;
    }, [activeWorkspaceIndicatorGroups]);

    const activeOrphansByStatus = useMemo(() => {
      const map = new Map<ActiveStatusKey, readonly AgentRef[]>();
      for (const group of activeOrphanAgentGroups) {
        map.set(group.key as ActiveStatusKey, group.items);
      }
      return map;
    }, [activeOrphanAgentGroups]);

    const activeCountsByStatus = useMemo(() => {
      const counts: Record<ActiveStatusKey, number> = {
        needs_input: 0,
        failed: 0,
        attention: 0,
        running: 0,
      };
      for (const group of activeWorkspaceIndicatorGroups) {
        const status = group.key as ActiveStatusKey;
        if (status in counts) {
          counts[status] += group.items.length;
        }
      }
      for (const group of activeOrphanAgentGroups) {
        const status = group.key as ActiveStatusKey;
        if (status in counts) {
          counts[status] += group.items.length;
        }
      }
      return counts;
    }, [activeWorkspaceIndicatorGroups, activeOrphanAgentGroups]);

    const effectiveActiveStatusFilter = resolveActiveStatusFilter(
      activeStatusFilter,
      activeCountsByStatus,
    );

    useEffect(() => {
      if (effectiveActiveStatusFilter !== activeStatusFilter) {
        setActiveStatusFilter("all");
      }
    }, [effectiveActiveStatusFilter, activeStatusFilter]);

    const activeOrphanAgentRefs = useMemo(() => {
      const refs: AgentRef[] = [];
      for (const group of activeOrphanAgentGroups) {
        for (const agentRef of group.items) {
          refs.push(agentRef);
        }
      }
      return refs;
    }, [activeOrphanAgentGroups]);

    const filteredActiveWorkspaceRefs =
      effectiveActiveStatusFilter === "all"
        ? activeWorkspaceRefs
        : activeWorkspacesByStatus.get(effectiveActiveStatusFilter) ?? [];
    const filteredActiveOrphanAgentRefs =
      effectiveActiveStatusFilter === "all"
        ? activeOrphanAgentRefs
        : activeOrphansByStatus.get(effectiveActiveStatusFilter) ?? [];

    const activeSummary = useMemo(() => {
      const indicators: string[] = [];
      for (const group of activeWorkspaceIndicatorGroups) {
        for (let index = 0; index < group.items.length; index += 1) {
          indicators.push(group.key);
        }
      }
      for (const group of activeOrphanAgentGroups) {
        for (let index = 0; index < group.items.length; index += 1) {
          indicators.push(group.key);
        }
      }
      return summarizeActiveIndicators(indicators);
    }, [activeWorkspaceIndicatorGroups, activeOrphanAgentGroups]);

    const activeAttentionBySection = useWorkspaces({
      hosts: activeHostFilter,
      where: (workspace) => {
        if (workspace.background) {
          return false;
        }
        if (!isHostOnline(workspace.hostId, onlineHostIds, hosts.length)) {
          return false;
        }
        const indicator = workspace.indicator as string;
        return indicator !== "done" && indicator !== "waiting";
      },
      groupBy: (workspace) => {
        const effective = resolveEffectiveWorkspaceProject(
          workspace,
          workspaceOriginByKey,
        );
        const resolved = resolveProjectSection(
          {
            refKey: effective.refKey,
            id: effective.id,
            rootPath: effective.rootPath,
          },
          category.values,
        );
        return resolved.sectionId ?? UNASSIGNED_SECTION_ID;
      },
    });

    const attentionCountBySection = useMemo(() => {
      const map = new Map<string, number>();
      for (const group of activeAttentionBySection) {
        map.set(group.key, group.items.length);
      }
      return map;
    }, [activeAttentionBySection]);

    const runningByProject = useWorkspaces({
      hosts: activeHostFilter,
      where: (workspace) =>
        !workspace.background &&
        isHostOnline(workspace.hostId, onlineHostIds, hosts.length) &&
        workspace.indicator === "running",
      groupBy: (workspace) =>
        resolveEffectiveWorkspaceProject(workspace, workspaceOriginByKey).refKey,
    });

    const runningCountByProjectKey = useMemo(() => {
      const map = new Map<string, number>();
      for (const group of runningByProject) {
        map.set(group.key, group.items.length);
      }
      return map;
    }, [runningByProject]);

    const projectGroupsBySection = useProjects({
      hosts: activeHostFilter,
      where: (project) => {
        if (!normalizedQuery) {
          return true;
        }
        const hostName = hostLabelById.get(project.hostId) ?? "";
        const matchesProject =
          project.displayName.toLowerCase().includes(normalizedQuery) ||
          project.rootPath.toLowerCase().includes(normalizedQuery) ||
          hostName.toLowerCase().includes(normalizedQuery);
        if (matchesProject) {
          return true;
        }
        return (workspacesByProjectKey.get(project.ref.key)?.length ?? 0) > 0;
      },
      groupBy: (project) => {
        const resolved = resolveProjectSection(
          {
            refKey: project.ref.key,
            id: project.ref.id,
            rootPath: project.rootPath,
          },
          category.values,
        );
        return resolved.sectionId ?? UNASSIGNED_SECTION_ID;
      },
      orderBy: ["displayName", "asc"],
    });

    const projectsBySectionId = useMemo(() => {
      const map = new Map<string, readonly ProjectRef[]>();
      for (const group of projectGroupsBySection) {
        map.set(group.key, group.items);
      }
      return map;
    }, [projectGroupsBySection]);

    const knownProjectKeys = useMemo(() => {
      const set = new Set<string>();
      for (const group of projectGroupsBySection) {
        for (const projectRef of group.items) {
          set.add(projectRef.key);
        }
      }
      return set;
    }, [projectGroupsBySection]);

    // Workspaces from other hosts / directories whose project is not in `useProjects()`.
    const fallbackGroupsBySection = useWorkspaces({
      hosts: activeHostFilter,
      where: (workspace) =>
        !workspace.background &&
        !nestedChildKeys.has(workspace.ref.key) &&
        !knownProjectKeys.has(
          resolveEffectiveWorkspaceProject(workspace, workspaceOriginByKey).refKey,
        ),
      groupBy: (workspace) => {
        const effective = resolveEffectiveWorkspaceProject(
          workspace,
          workspaceOriginByKey,
        );
        const resolved = resolveProjectSection(
          {
            refKey: effective.refKey,
            id: effective.id,
            rootPath: effective.rootPath,
          },
          category.values,
        );
        return resolved.sectionId ?? UNASSIGNED_SECTION_ID;
      },
      orderBy: compareWorkspaceForMode,
    });

    const fallbackProjectKeysBySectionId = useMemo(() => {
      const map = new Map<string, string[]>();
      for (const group of fallbackGroupsBySection) {
        const seen = new Set<string>();
        const projectKeys: string[] = [];
        for (const wsRef of group.items) {
          // Locate which project group contains this workspace ref.
          for (const projGroup of workspaceGroupsByProject) {
            if (
              !seen.has(projGroup.key) &&
              projGroup.items.some((item) => item.key === wsRef.key)
            ) {
              seen.add(projGroup.key);
              projectKeys.push(projGroup.key);
              break;
            }
          }
        }
        map.set(group.key, projectKeys);
      }
      return map;
    }, [fallbackGroupsBySection, workspaceGroupsByProject]);

    const getOrderedSectionItems = useCallback(
      (sectionId: string) => {
        const rawProjects = projectsBySectionId.get(sectionId) ?? [];
        const rawFallbacks = fallbackProjectKeysBySectionId.get(sectionId) ?? [];
        const savedOrder = getSavedProjectOrder(sectionId);
        const orderedProjects = sortProjectsByMode(
          rawProjects,
          sortMode,
          savedOrder,
          projectSortMetaByKey,
        );
        const orderedFallbacks = sortProjectsByMode(
          rawFallbacks.map((key) => ({ key })),
          sortMode,
          savedOrder,
          projectSortMetaByKey,
        ).map((item) => item.key);
        const allKeys = [
          ...orderedProjects.map((p) => p.key),
          ...orderedFallbacks,
        ];
        return { orderedProjects, orderedFallbacks, allKeys };
      },
      [
        projectsBySectionId,
        fallbackProjectKeysBySectionId,
        getSavedProjectOrder,
        sortMode,
        projectSortMetaByKey,
      ],
    );

    const handleCommitProjectMove = useCallback(
      (input: {
        fromSectionId: string;
        toSectionId: string;
        projectKey: string;
        projectId: string;
        targetProjectKey: string | null;
        position: DropPosition;
      }) => {
        const targetItems = getOrderedSectionItems(input.toSectionId);
        const nextTargetOrder = insertKeyRelative(
          targetItems.allKeys,
          input.projectKey,
          input.targetProjectKey,
          input.position,
        );
        const sourceItems = getOrderedSectionItems(input.fromSectionId);
        const nextSourceOrder =
          input.fromSectionId === input.toSectionId
            ? undefined
            : sourceItems.allKeys.filter((key) => key !== input.projectKey);

        if (
          input.fromSectionId === input.toSectionId &&
          nextTargetOrder.length === targetItems.allKeys.length &&
          nextTargetOrder.every((key, idx) => key === targetItems.allKeys[idx])
        ) {
          return;
        }

        setOptimisticProjectOrder((prev) => ({
          ...prev,
          [input.toSectionId]: nextTargetOrder,
          ...(nextSourceOrder !== undefined
            ? { [input.fromSectionId]: nextSourceOrder }
            : {}),
        }));

        void category.reorderOrMoveProject({
          projectKey: input.projectKey,
          projectId: input.projectId,
          fromSectionId: input.fromSectionId,
          toSectionId: input.toSectionId,
          nextTargetOrder,
          nextSourceOrder,
        });
      },
      [category, getOrderedSectionItems],
    );

    const projectDrag = useProjectDragController(handleCommitProjectMove);

    const handleOpenWorkspace = (ref: WorkspaceRef) => {
      navigation.openWorkspace(ref);
      if (layout.compact) {
        dismiss();
      }
    };

    const handleOpenAgent = (ref: AgentRef) => {
      navigation.openAgent(ref);
      if (layout.compact) {
        dismiss();
      }
    };

    const handleOpenProject = (ref: ProjectRef) => {
      navigation.openProject(ref);
      if (layout.compact) {
        dismiss();
      }
    };

    const handleOpenAddSection = () => {
      setEditingSection(null);
      setPendingAssignProject(null);
      setPendingQuickAssignRef(null);
      setSectionModalOpen(true);
    };

    const handleOpenEditSection = (section: CategorySection) => {
      setEditingSection(section);
      setPendingAssignProject(null);
      setPendingQuickAssignRef(null);
      setSectionModalOpen(true);
    };

    const handleOpenAddProject = (initialSectionId: string | null) => {
      setAddProjectInitialSectionId(initialSectionId);
      setAddProjectModalOpen(true);
    };

    const handleCreateProject = async (input: {
      path: string;
      hostId: string | undefined;
      sectionId: string | null;
    }): Promise<boolean> => {
      if (creatingProject) {
        return false;
      }
      setCreatingProject(true);
      try {
        const res = await createProjectRpc({
          path: input.path,
          hostId: input.hostId,
        });
        if (!res.ok || !res.projectId) {
          if (res.error === "REMOTE_UNSUPPORTED") {
            toast.error(t("toast.remoteProjectCreateUnsupported"));
          } else if (res.error === "EMPTY_PATH") {
            toast.error(t("toast.projectPathRequired"));
          } else {
            toast.error(res.error ?? t("toast.projectCreateFailed"));
          }
          return false;
        }

        const createdId = res.projectId;
        const effectiveHostId =
          input.hostId ?? primaryHostId ?? hosts[0]?.serverId ?? "";
        const refKey = effectiveHostId
          ? JSON.stringify([effectiveHostId, createdId])
          : createdId;
        // Suppress the quick-assign toast before any await so stock-UI detection
        // cannot enqueue a project created through this modal.
        suppressedProjectIdsRef.current.add(createdId);
        suppressedProjectIdsRef.current.add(refKey);
        updateQuickAssignQueue((queue) => {
          const next = queue.filter(
            (item) => item.key !== refKey && item.id !== createdId,
          );
          return next.length === queue.length ? queue : next;
        });

        if (input.sectionId !== null) {
          await category.assignProject(
            { refKey, id: createdId },
            { kind: "section", sectionId: input.sectionId },
          );
        } else if (category.values.autoCategorizeEnabled && res.rootPath) {
          const autoPreview = resolveProjectSection(
            { refKey, id: createdId, rootPath: res.rootPath },
            { ...category.values, projectAssignments: {} },
          );
          if (autoPreview.sectionId !== null) {
            await category.assignProject(
              { refKey, id: createdId },
              { kind: "explicit-unassigned" },
            );
          }
        }

        toast.show(
          t("toast.projectAdded", { name: res.displayName ?? input.path }),
          { variant: "success", durationMs: 2500 },
        );
        return true;
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : t("toast.projectCreateFailed"),
        );
        return false;
      } finally {
        setCreatingProject(false);
      }
    };

    const handleQuickAssign = useCallback(
      async (project: PluginProjectSnapshot, sectionId: string) => {
        setAssigningQuickProject(true);
        try {
          const ok = await category.assignProject(
            { refKey: project.ref.key, id: project.ref.id },
            { kind: "section", sectionId },
          );
          if (ok) {
            updateQuickAssignQueue((queue) =>
              queue.filter((item) => item.key !== project.ref.key),
            );
          }
        } finally {
          setAssigningQuickProject(false);
        }
      },
      [category, updateQuickAssignQueue],
    );

    const handleDismissQuickAssign = useCallback(
      (projectKey: string) => {
        updateQuickAssignQueue((queue) =>
          queue.filter((item) => item.key !== projectKey),
        );
      },
      [updateQuickAssignQueue],
    );

    const handleRequestNewSectionForQuickAssign = useCallback(() => {
      const head = quickAssignQueueRef.current[0];
      if (!head) {
        return;
      }
      setPendingQuickAssignRef(head);
      setPendingAssignProject(null);
      setEditingSection(null);
      setSectionModalOpen(true);
    }, []);

    const unassignedItems = getOrderedSectionItems(UNASSIGNED_SECTION_ID);
    const unassignedProjects = unassignedItems.orderedProjects;
    const unassignedFallbackKeys = unassignedItems.orderedFallbacks;
    const activeWorkspaceKey = active.workspace?.key ?? null;
    const splitTarget = active.workspace;
    const openInSplit = splitBridge !== null && splitTarget !== null
      ? (agent: AgentRef, title?: string, projectName?: string) => {
          const result = splitBridge.openAgentBeside({
            targetWorkspaceId: splitTarget.id,
            agentId: agent.id,
            hostId: agent.hostId,
            title,
            projectName,
          });
          if (!result.ok) {
            toast.error(t(result.errorCode === "WORKSPACE_UNAVAILABLE"
              ? "toast.splitWorkspaceUnavailable"
              : "toast.splitOpenFailed"));
          } else if (layout.compact) {
            dismiss();
          }
          return result.ok;
        }
      : undefined;
    const onOpenWorkspaceInSplit: OpenWorkspaceInSplit | undefined = openInSplit
      ? (workspace, agent) => {
          const effective = resolveEffectiveWorkspaceProject(
            workspace,
            workspaceOriginByKey,
          );
          return openInSplit(
            agent,
            workspace.title ?? undefined,
            effective.displayName || undefined,
          );
        }
      : undefined;
    const onOpenAgentInSplit = openInSplit
      ? (agent: PluginAgentSnapshot) => openInSplit(agent.ref, agent.title ?? undefined)
      : undefined;

    const openWorkspaceMenu = useCallback<OpenWorkspaceMenu>(
      (workspace, clientAnchor) => {
        const rootNode = sidebarRootRef.current as unknown as {
          getBoundingClientRect?: () => {
            left: number;
            top: number;
            width: number;
            height: number;
          };
        } | null;
        const rect =
          Platform.OS === "web"
            ? rootNode?.getBoundingClientRect?.()
            : undefined;
        if (rect) {
          const containerSize: WorkspaceMenuContainer = {
            width: rect.width,
            height: rect.height,
          };
          const anchor: WorkspaceMenuAnchor = clientAnchor
            ? {
                x: clientAnchor.clientX - rect.left,
                y: clientAnchor.clientY - rect.top,
              }
            : { x: rect.width - 16, y: 72 };
          setWorkspaceMenuTarget({ workspace, anchor, containerSize });
        } else {
          setWorkspaceMenuTarget({
            workspace,
            anchor: null,
            containerSize: null,
          });
        }
      },
      [],
    );

    useEffect(() => {
      if (!workspaceMenuTarget) {
        return;
      }
      if (!workspaceOriginByKey.has(workspaceMenuTarget.workspace.ref.key)) {
        setWorkspaceMenuTarget(null);
      }
    }, [workspaceMenuTarget, workspaceOriginByKey]);

    const workspaceMenuHasClearableAttention = useMemo(() => {
      if (!workspaceMenuTarget) {
        return false;
      }
      const targetKey = workspaceMenuTarget.workspace.ref.key;
      const indicatorByWorkspaceKey = new Map<string, string>();
      for (const [key, meta] of workspaceNestMetaByKey) {
        indicatorByWorkspaceKey.set(key, meta.indicator);
      }
      indicatorByWorkspaceKey.set(
        targetKey,
        workspaceNestMetaByKey.get(targetKey)?.indicator ??
          (workspaceMenuTarget.workspace.indicator as string),
      );
      return hasClearableAttentionInSubtree(
        targetKey,
        childKeysByParentKey,
        indicatorByWorkspaceKey,
      );
    }, [
      workspaceMenuTarget,
      workspaceNestMetaByKey,
      childKeysByParentKey,
    ]);

    const handleMarkWorkspaceRead = useCallback(
      async (workspace: PluginWorkspaceSnapshot) => {
        try {
          const indicatorByWorkspaceKey = new Map<string, string>();
          for (const [key, meta] of workspaceNestMetaByKey) {
            indicatorByWorkspaceKey.set(key, meta.indicator);
          }
          indicatorByWorkspaceKey.set(
            workspace.ref.key,
            workspace.indicator as string,
          );
          const clearableKeys = collectClearableWorkspaceKeys(
            collectSubtreeWorkspaceKeys(
              workspace.ref.key,
              childKeysByParentKey,
            ),
            indicatorByWorkspaceKey,
          );
          const refs: WorkspaceRef[] = [];
          for (const key of clearableKeys) {
            const ref =
              visibleWorkspaceRefByKey.get(key) ??
              (key === workspace.ref.key ? workspace.ref : undefined);
            if (ref) {
              refs.push(ref);
            }
          }
          if (refs.length === 0) {
            toast.show(t("toast.nothingToMarkRead"), { durationMs: 2000 });
            return;
          }
          const results = await Promise.allSettled(
            refs.map((ref) => clearWorkspaceAttention(paseo, ref)),
          );
          const { cleared, unsupported } =
            summarizeReadStateResults(results);
          if (cleared > 0) {
            toast.show(t("toast.workspaceMarkedRead"), {
              variant: "success",
              durationMs: 2000,
            });
          } else if (unsupported > 0) {
            toast.show(t("toast.markReadUnsupported"), {
              variant: "warning",
              durationMs: 2500,
            });
          } else {
            toast.error(t("toast.markReadFailed"));
          }
        } catch {
          toast.error(t("toast.markReadFailed"));
        }
      },
      [
        childKeysByParentKey,
        visibleWorkspaceRefByKey,
        workspaceNestMetaByKey,
        paseo,
        toast,
        t,
      ],
    );

    const handleMarkWorkspaceUnread = useCallback(
      async (workspace: PluginWorkspaceSnapshot) => {
        try {
          const result = await markWorkspaceUnreadAction(
            paseo,
            workspace.ref,
          );
          if (result === "cleared") {
            toast.show(t("toast.workspaceMarkedUnread"), {
              variant: "success",
              durationMs: 2000,
            });
          } else if (result === "unsupported") {
            toast.show(t("toast.markReadUnsupported"), {
              variant: "warning",
              durationMs: 2500,
            });
          } else {
            toast.error(t("toast.markReadFailed"));
          }
        } catch {
          toast.error(t("toast.markReadFailed"));
        }
      },
      [paseo, toast, t],
    );

    const handleMarkAllRead = useCallback(async () => {
      try {
        const workspaceRefs: WorkspaceRef[] = [];
        for (const key of clearableAllWorkspaceKeys) {
          const ref = allOnlineWorkspaceState.refByKey.get(key);
          if (ref) {
            workspaceRefs.push(ref);
          }
        }
        const agentRefs = clearableOrphanAgentRefs;
        if (workspaceRefs.length === 0 && agentRefs.length === 0) {
          toast.show(t("toast.nothingToMarkRead"), { durationMs: 2000 });
          return;
        }
        const results = await Promise.allSettled([
          ...workspaceRefs.map((ref) => clearWorkspaceAttention(paseo, ref)),
          ...agentRefs.map((ref) => clearAgentAttention(paseo, ref)),
        ]);
        const { cleared, unsupported } = summarizeReadStateResults(results);
        if (cleared > 0) {
          toast.show(t("toast.allMarkedRead", { count: cleared }), {
            variant: "success",
            durationMs: 2500,
          });
        } else if (unsupported > 0) {
          toast.show(t("toast.markReadUnsupported"), {
            variant: "warning",
            durationMs: 2500,
          });
        } else {
          toast.error(t("toast.markReadFailed"));
        }
      } catch {
        toast.error(t("toast.markReadFailed"));
      }
    }, [
      clearableAllWorkspaceKeys,
      allOnlineWorkspaceState,
      clearableOrphanAgentRefs,
      paseo,
      toast,
      t,
    ]);

    const workspaceMenuOnOpenInSplit =
      workspaceMenuTarget &&
      onOpenWorkspaceInSplit &&
      (agentsByWorkspaceKey.get(workspaceMenuTarget.workspace.ref.key)?.length ??
        0) > 0
        ? (workspace: PluginWorkspaceSnapshot) => {
            const agentRef = agentsByWorkspaceKey.get(workspace.ref.key)?.[0];
            if (!agentRef) {
              return false;
            }
            return onOpenWorkspaceInSplit(workspace, agentRef);
          }
        : undefined;

    const editingWorkspaceAgent = editingWorkspace && editingWorkspace.ref.key !== activeWorkspaceKey
      ? agentsByWorkspaceKey.get(editingWorkspace.ref.key)?.[0]
      : undefined;
    const activeAgentKey = active.agent?.key ?? null;
    const showRemoteBadges = hosts.length > 1 && selectedHostId === null;
    const activeTotalCount =
      activeWorkspaceRefs.length + activeOrphanAgentRefs.length;
    const activeSessionsCollapsed = collapsedSections.has(ACTIVE_SESSIONS_SECTION_ID);
    const activeSessionsAccentColor = activeSummary.hasNeedsInput
      ? theme.colors.statusWarning
      : activeSummary.hasFailed
        ? theme.colors.statusDanger
        : getRunningColor(theme);
    const activeSessionsIcon = activeSummary.hasNeedsInput
      ? "BellRing"
      : activeSummary.hasFailed
        ? "AlertCircle"
        : "Activity";
    const activeSortLabel = getSortModeLabel(sortMode, t);
    const assignModalIsNoProject =
      assignModalProject !== null &&
      (isNoProjectRefKey(assignModalProject.ref.key) ||
        isNoProjectRefKey(assignModalProject.ref.id));
    const sortTriggerLabel =
      sortMode === "custom"
        ? t("sidebar.sortLabel")
        : `${t("sidebar.sortLabel")}: ${activeSortLabel}`;
    const sortTriggerIcon =
      sortMode === "custom" ? "ArrowUpDown" : SORT_MODE_ICONS[sortMode];

    const inactiveHostsToShow = useMemo(() => {
      if (hosts.length <= 1) {
        return [];
      }
      if (selectedHostId) {
        const chosen = hosts.find((h) => h.serverId === selectedHostId);
        if (chosen && chosen.status !== "online" && (workspaceCountByHost.get(chosen.serverId) ?? 0) === 0) {
          return [chosen];
        }
        return [];
      }
      return hosts.filter(
        (h) => h.status !== "online" && (workspaceCountByHost.get(h.serverId) ?? 0) === 0,
      );
    }, [hosts, selectedHostId, workspaceCountByHost]);

    return (
      <ProjectIconsProvider projects={projectIconDescriptors}>
        <View ref={sidebarRootRef} style={styles.root}>
        {hosts.length > 1 ? (
          <View style={[styles.hostBar, { borderBottomColor: theme.colors.border }]}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.hostBarContent}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("sidebar.allHostsLabel")}
                onPress={() => setSelectedHostId(null)}
                style={[
                  styles.hostChip,
                  {
                    backgroundColor:
                      selectedHostId === null ? theme.colors.surface2 : "transparent",
                    borderColor:
                      selectedHostId === null ? theme.colors.border : "transparent",
                  },
                ]}
              >
                <SidebarText
                  style={[
                    styles.hostChipText,
                    {
                      color:
                        selectedHostId === null
                          ? theme.colors.foreground
                          : theme.colors.foregroundMuted,
                      fontWeight: selectedHostId === null ? "600" : "500",
                    },
                  ]}
                >
                  {t("common.all")}
                </SidebarText>
              </Pressable>

              {hosts.map((host) => {
                const selected = selectedHostId === host.serverId;
                const count = workspaceCountByHost.get(host.serverId) ?? 0;
                const statusColor = getHostStatusColor(host.status, theme);
                return (
                  <Pressable
                    key={host.serverId}
                    accessibilityRole="button"
                    accessibilityLabel={t("sidebar.hostLabel", { label: host.label })}
                    onPress={() =>
                      setSelectedHostId((prev) =>
                        prev === host.serverId ? null : host.serverId,
                      )
                    }
                    style={[
                      styles.hostChip,
                      {
                        backgroundColor: selected ? theme.colors.surface2 : "transparent",
                        borderColor: selected ? theme.colors.border : "transparent",
                        opacity: host.status === "offline" && count === 0 ? 0.65 : 1,
                      },
                    ]}
                  >
                    <View
                      style={[styles.hostStatusDot, { backgroundColor: statusColor }]}
                    />
                    <SidebarText
                      numberOfLines={1}
                      style={[
                        styles.hostChipText,
                        {
                          color: selected
                            ? theme.colors.foreground
                            : theme.colors.foregroundMuted,
                          fontWeight: selected ? "600" : "500",
                        },
                      ]}
                    >
                      {host.label}
                    </SidebarText>
                    {count > 0 ? (
                      <SidebarText
                        style={[
                          styles.hostChipCount,
                          { color: theme.colors.foregroundMuted },
                        ]}
                      >
                        {count}
                      </SidebarText>
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}

        {activeTotalCount > 0 ? (
          <View
            style={[
              styles.activeSessionsPinned,
              {
                borderBottomColor: theme.colors.border,
              },
            ]}
          >
            <ActiveSessionsHeader
              title={t("sidebar.activeSessionsTitle")}
              icon={activeSessionsIcon}
              accentColor={activeSessionsAccentColor}
              count={activeTotalCount}
              counts={activeCountsByStatus}
              selectedStatus={effectiveActiveStatusFilter}
              isCollapsed={activeSessionsCollapsed}
              theme={theme}
              onToggle={() => toggleSection(ACTIVE_SESSIONS_SECTION_ID)}
              onExpand={() => toggleSection(ACTIVE_SESSIONS_SECTION_ID)}
              onSelectStatus={setActiveStatusFilter}
            />
            {!activeSessionsCollapsed ? (
              <ScrollView
                style={[
                  styles.activeSessionsScroll,
                  { maxHeight: layout.compact ? 180 : 220 },
                ]}
                contentContainerStyle={styles.sectionBody}
                nestedScrollEnabled
                keyboardShouldPersistTaps="handled"
              >
                  {filteredActiveWorkspaceRefs.map((workspaceRef) => {
                    const origin = workspaceOriginByKey.get(workspaceRef.key);
                    const ownIndicator =
                      workspaceNestMetaByKey.get(workspaceRef.key)?.indicator ??
                      "";
                    const effectiveIndicator = resolveEffectiveActiveIndicator(
                      ownIndicator,
                      descendantActiveIndicatorByParentKey.get(workspaceRef.key),
                    );
                    const effectiveProject = resolveEffectiveWorkspaceProject(
                      {
                        hostId: workspaceRef.hostId,
                        ref: { key: workspaceRef.key },
                        project: origin?.projectRefKey
                          ? { key: origin.projectRefKey }
                          : null,
                        projectId: origin?.projectId ?? null,
                        projectDisplayName: origin?.projectDisplayName ?? null,
                        projectRootPath: origin?.projectRootPath ?? null,
                        parentWorkspace: origin?.parentWorkspaceKey
                          ? { key: origin.parentWorkspaceKey }
                          : null,
                      },
                      workspaceOriginByKey,
                    );
                    return (
                      <ActiveWorkspaceRow
                        key={workspaceRef.key}
                        workspaceRef={workspaceRef}
                        primaryAgentRef={
                          agentsByWorkspaceKey.get(workspaceRef.key)?.[0] ?? null
                        }
                        theme={theme}
                        compact={layout.compact}
                        isActive={activeWorkspaceKey === workspaceRef.key}
                        hostLabel={
                          showRemoteBadges &&
                          primaryHostId &&
                          workspaceRef.hostId !== primaryHostId
                            ? hostLabelById.get(workspaceRef.hostId) ??
                              workspaceRef.hostId
                            : null
                        }
                        fallbackProjectName={
                          effectiveProject.displayName || null
                        }
                        effectiveIndicator={effectiveIndicator}
                        activeSubagentCount={
                          activeDescendantRollupByParentKey.get(
                            workspaceRef.key,
                          )?.activeCount ?? 0
                        }
                        onPress={handleOpenWorkspace}
                        onOpenMenu={openWorkspaceMenu}
                        onOpenInSplit={onOpenWorkspaceInSplit}
                      />
                    );
                  })}
                  {filteredActiveOrphanAgentRefs.map((agentRef) => (
                    <StandaloneAgentRow
                      key={agentRef.key}
                      agentRef={agentRef}
                      theme={theme}
                      compact={layout.compact}
                      isActive={activeAgentKey === agentRef.key}
                      hostLabel={
                        hosts.length > 1
                          ? hostLabelById.get(agentRef.hostId) ??
                            agentRef.hostId
                          : null
                      }
                      onPress={handleOpenAgent}
                      onEdit={setEditingAgent}
                      onOpenInSplit={onOpenAgentInSplit}
                    />
                  ))}
              </ScrollView>
            ) : null}
          </View>
        ) : null}

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {category.values.sections.map((section) => {
            const sectionItems = getOrderedSectionItems(section.id);
            const sectionProjects = sectionItems.orderedProjects;
            const sectionFallbacks = sectionItems.orderedFallbacks;
            const totalItems = sectionProjects.length + sectionFallbacks.length;

            if (
              totalItems === 0 &&
              (normalizedQuery.length > 0 || !category.values.showEmptySections)
            ) {
              return null;
            }

            const isCollapsed =
              normalizedQuery.length === 0 && collapsedSections.has(section.id);
            const colorHex = getSectionColorHex(section.color);
            const attentionCount = attentionCountBySection.get(section.id) ?? 0;

            return (
              <View key={section.id} style={styles.sectionBlock}>
                <SectionHeader
                  sectionId={section.id}
                  title={section.name}
                  icon={section.icon}
                  iconColor={colorHex}
                  count={totalItems}
                  isCollapsed={isCollapsed}
                  hasActivity={attentionCount > 0}
                  theme={theme}
                  compact={layout.compact}
                  projectDrag={projectDrag}
                  onToggle={() => toggleSection(section.id)}
                  onEdit={() => handleOpenEditSection(section)}
                  onAddProject={() => handleOpenAddProject(section.id)}
                />

                {!isCollapsed ? (
                  totalItems > 0 ? (
                    <View style={styles.sectionBody}>
                      {sectionProjects.map((projectRef, projIdx) => (
                        <ProjectGroupItem
                          key={projectRef.key}
                          sectionId={section.id}
                          projectRef={projectRef}
                          workspaceRefs={
                            workspacesByProjectKey.get(projectRef.key) ?? []
                          }
                          savedWorkspaceOrder={getSavedWorkspaceOrder(projectRef.key)}
                          agentsByWorkspaceKey={agentsByWorkspaceKey}
                          childWorkspaceRefsByParentKey={childWorkspaceRefsByParentKey}
                          runningChildCountByParentKey={runningChildCountByParentKey}
                          collapsedParentWorkspaces={collapsedParentWorkspaces}
                          onToggleParentWorkspace={toggleParentWorkspace}
                          searchActive={normalizedQuery.length > 0}
                          settings={category.values}
                          theme={theme}
                          compact={layout.compact}
                          collapsed={
                            normalizedQuery.length === 0 &&
                            collapsedProjects.has(projectRef.key)
                          }
                          runningCount={runningCountByProjectKey.get(projectRef.key) ?? 0}
                          activeWorkspaceKey={activeWorkspaceKey}
                          remoteHostLabel={
                            showRemoteBadges &&
                            primaryHostId &&
                            projectRef.hostId !== primaryHostId
                              ? hostLabelById.get(projectRef.hostId) ?? projectRef.hostId
                              : null
                          }
                          accentColor={theme.colors.border}
                          showTopDivider={projIdx > 0}
                          sortMode={sortMode}
                          drag={workspaceDrag}
                          projectDrag={projectDrag}
                          onToggleCollapse={toggleProject}
                          onOpenWorkspace={handleOpenWorkspace}
                          onOpenWorkspaceMenu={openWorkspaceMenu}
                          onOpenWorkspaceInSplit={onOpenWorkspaceInSplit}
                          onOpenProject={handleOpenProject}
                          onManageProject={setAssignModalProject}
                        />
                      ))}

                      {sectionFallbacks.map((projectKey, fbIdx) => (
                        <FallbackProjectGroupItem
                          key={projectKey}
                          sectionId={section.id}
                          projectKey={projectKey}
                          workspaceRefs={workspacesByProjectKey.get(projectKey) ?? []}
                          savedWorkspaceOrder={getSavedWorkspaceOrder(projectKey)}
                          agentsByWorkspaceKey={agentsByWorkspaceKey}
                          childWorkspaceRefsByParentKey={childWorkspaceRefsByParentKey}
                          runningChildCountByParentKey={runningChildCountByParentKey}
                          collapsedParentWorkspaces={collapsedParentWorkspaces}
                          onToggleParentWorkspace={toggleParentWorkspace}
                          searchActive={normalizedQuery.length > 0}
                          settings={category.values}
                          theme={theme}
                          compact={layout.compact}
                          collapsed={
                            normalizedQuery.length === 0 &&
                            collapsedProjects.has(projectKey)
                          }
                          runningCount={runningCountByProjectKey.get(projectKey) ?? 0}
                          activeWorkspaceKey={activeWorkspaceKey}
                          hostLabelById={hostLabelById}
                          primaryHostId={showRemoteBadges ? primaryHostId : null}
                          accentColor={theme.colors.border}
                          showTopDivider={sectionProjects.length + fbIdx > 0}
                          sortMode={sortMode}
                          drag={workspaceDrag}
                          projectDrag={projectDrag}
                          onToggleCollapse={toggleProject}
                          onOpenWorkspace={handleOpenWorkspace}
                          onOpenWorkspaceMenu={openWorkspaceMenu}
                          onOpenWorkspaceInSplit={onOpenWorkspaceInSplit}
                          onOpenProject={handleOpenProject}
                          onManageSyntheticProject={setAssignModalProject}
                        />
                      ))}
                    </View>
                  ) : (
                    <View
                      onPointerEnter={() => {
                        if (projectDrag.dragState) {
                          projectDrag.updateHoverSection(section.id);
                        }
                      }}
                      style={styles.emptySectionBox}
                    >
                      <SidebarText
                        style={[
                          styles.emptySectionText,
                          { color: theme.colors.foregroundMuted },
                        ]}
                      >
                        {t("sidebar.emptySectionHint")}
                      </SidebarText>
                    </View>
                  )
                ) : null}
              </View>
            );
          })}

          {unassignedProjects.length + unassignedFallbackKeys.length > 0 ? (
            <View style={styles.sectionBlock}>
              <SectionHeader
                sectionId={UNASSIGNED_SECTION_ID}
                title={t("common.unassigned")}
                icon="Inbox"
                iconColor={theme.colors.foregroundMuted}
                count={unassignedProjects.length + unassignedFallbackKeys.length}
                isCollapsed={
                  normalizedQuery.length === 0 &&
                  collapsedSections.has(UNASSIGNED_SECTION_ID)
                }
                hasActivity={
                  (attentionCountBySection.get(UNASSIGNED_SECTION_ID) ?? 0) > 0
                }
                theme={theme}
                compact={layout.compact}
                mutedTitle
                projectDrag={projectDrag}
                onToggle={() => toggleSection(UNASSIGNED_SECTION_ID)}
              />

              {!(
                normalizedQuery.length === 0 &&
                collapsedSections.has(UNASSIGNED_SECTION_ID)
              ) ? (
                <View style={styles.sectionBody}>
                  {unassignedProjects.map((projectRef, projIdx) => (
                    <ProjectGroupItem
                      key={projectRef.key}
                      sectionId={UNASSIGNED_SECTION_ID}
                      projectRef={projectRef}
                      workspaceRefs={
                        workspacesByProjectKey.get(projectRef.key) ?? []
                      }
                      savedWorkspaceOrder={getSavedWorkspaceOrder(projectRef.key)}
                      agentsByWorkspaceKey={agentsByWorkspaceKey}
                      childWorkspaceRefsByParentKey={childWorkspaceRefsByParentKey}
                      runningChildCountByParentKey={runningChildCountByParentKey}
                      collapsedParentWorkspaces={collapsedParentWorkspaces}
                      onToggleParentWorkspace={toggleParentWorkspace}
                      searchActive={normalizedQuery.length > 0}
                      settings={category.values}
                      theme={theme}
                      compact={layout.compact}
                      collapsed={
                        normalizedQuery.length === 0 &&
                        collapsedProjects.has(projectRef.key)
                      }
                      runningCount={runningCountByProjectKey.get(projectRef.key) ?? 0}
                      activeWorkspaceKey={activeWorkspaceKey}
                      remoteHostLabel={
                        showRemoteBadges &&
                        primaryHostId &&
                        projectRef.hostId !== primaryHostId
                          ? hostLabelById.get(projectRef.hostId) ?? projectRef.hostId
                          : null
                      }
                      accentColor={theme.colors.border}
                      showTopDivider={projIdx > 0}
                      sortMode={sortMode}
                      drag={workspaceDrag}
                      projectDrag={projectDrag}
                      onToggleCollapse={toggleProject}
                      onOpenWorkspace={handleOpenWorkspace}
                      onOpenWorkspaceMenu={openWorkspaceMenu}
                      onOpenWorkspaceInSplit={onOpenWorkspaceInSplit}
                      onOpenProject={handleOpenProject}
                      onManageProject={setAssignModalProject}
                    />
                  ))}

                  {unassignedFallbackKeys.map((projectKey, fbIdx) => (
                    <FallbackProjectGroupItem
                      key={projectKey}
                      sectionId={UNASSIGNED_SECTION_ID}
                      projectKey={projectKey}
                      workspaceRefs={workspacesByProjectKey.get(projectKey) ?? []}
                      savedWorkspaceOrder={getSavedWorkspaceOrder(projectKey)}
                      agentsByWorkspaceKey={agentsByWorkspaceKey}
                      childWorkspaceRefsByParentKey={childWorkspaceRefsByParentKey}
                      runningChildCountByParentKey={runningChildCountByParentKey}
                      collapsedParentWorkspaces={collapsedParentWorkspaces}
                      onToggleParentWorkspace={toggleParentWorkspace}
                      searchActive={normalizedQuery.length > 0}
                      settings={category.values}
                      theme={theme}
                      compact={layout.compact}
                      collapsed={
                        normalizedQuery.length === 0 &&
                        collapsedProjects.has(projectKey)
                      }
                      runningCount={runningCountByProjectKey.get(projectKey) ?? 0}
                      activeWorkspaceKey={activeWorkspaceKey}
                      hostLabelById={hostLabelById}
                      primaryHostId={showRemoteBadges ? primaryHostId : null}
                      accentColor={theme.colors.border}
                      showTopDivider={unassignedProjects.length + fbIdx > 0}
                      sortMode={sortMode}
                      drag={workspaceDrag}
                      projectDrag={projectDrag}
                      onToggleCollapse={toggleProject}
                      onOpenWorkspace={handleOpenWorkspace}
                      onOpenWorkspaceMenu={openWorkspaceMenu}
                      onOpenWorkspaceInSplit={onOpenWorkspaceInSplit}
                      onOpenProject={handleOpenProject}
                      onManageSyntheticProject={setAssignModalProject}
                    />
                  ))}
                </View>
              ) : null}
            </View>
          ) : null}

          {orphanAgents.length > 0 ? (
            <View style={styles.sectionBlock}>
              <SectionHeader
                title={t("common.otherSessions")}
                icon="Server"
                iconColor={theme.colors.foregroundMuted}
                count={orphanAgents.length}
                isCollapsed={
                  normalizedQuery.length === 0 &&
                  collapsedSections.has("__orphan_agents__")
                }
                hasActivity={false}
                theme={theme}
                compact={layout.compact}
                mutedTitle
                onToggle={() => toggleSection("__orphan_agents__")}
              />
              {!(
                normalizedQuery.length === 0 &&
                collapsedSections.has("__orphan_agents__")
              ) ? (
                <View style={styles.sectionBody}>
                  {orphanAgents.map((agentRef) => (
                    <StandaloneAgentRow
                      key={agentRef.key}
                      agentRef={agentRef}
                      theme={theme}
                      compact={layout.compact}
                      isActive={activeAgentKey === agentRef.key}
                      hostLabel={
                        hosts.length > 1
                          ? hostLabelById.get(agentRef.hostId) ?? agentRef.hostId
                          : null
                      }
                      onPress={handleOpenAgent}
                      onEdit={setEditingAgent}
                      onOpenInSplit={onOpenAgentInSplit}
                    />
                  ))}
                </View>
              ) : null}
            </View>
          ) : null}

          {inactiveHostsToShow.length > 0 ? (
            <View style={styles.offlineHostsBlock}>
              {inactiveHostsToShow.map((host) => (
                <View
                  key={host.serverId}
                  style={[
                    styles.offlineHostRow,
                    {
                      backgroundColor: theme.colors.surface1,
                      borderColor: theme.colors.border,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.hostStatusDot,
                      { backgroundColor: getHostStatusColor(host.status, theme) },
                    ]}
                  />
                  <View style={styles.offlineHostIcon}>
                    <Icon name="Server" size={12} color={theme.colors.foregroundMuted} />
                  </View>
                  <SidebarText
                    numberOfLines={1}
                    style={[styles.offlineHostName, { color: theme.colors.foregroundMuted }]}
                  >
                    {host.label}
                  </SidebarText>
                  <SidebarText
                    style={[
                      styles.offlineHostStatus,
                      { color: theme.colors.foregroundMuted },
                    ]}
                  >
                    {getHostStatusText(host.status, t)}
                  </SidebarText>
                </View>
              ))}
            </View>
          ) : null}
        </ScrollView>

        {quickAssignQueue[0] ? (
          <QuickAssignToast
            projectRef={quickAssignQueue[0]}
            queueLength={quickAssignQueue.length}
            sections={category.values.sections}
            settings={category.values}
            hostLabel={
              hosts.length > 1
                ? hostLabelById.get(quickAssignQueue[0].hostId) ??
                  quickAssignQueue[0].hostId
                : null
            }
            theme={theme}
            saving={category.isSaving || assigningQuickProject}
            onAssign={handleQuickAssign}
            onDismiss={handleDismissQuickAssign}
            onRequestNewSection={handleRequestNewSectionForQuickAssign}
          />
        ) : null}

        {sortOpen ? (
          <View style={[styles.sortContainer, { borderTopColor: theme.colors.border }]}>
            <View style={styles.sortHeaderRow}>
              <SidebarText
                style={[
                  styles.sortHeaderPrefix,
                  { color: theme.colors.foregroundMuted },
                ]}
              >
                {t("sidebar.sortLabel")}
              </SidebarText>
              <SidebarText
                numberOfLines={1}
                style={[
                  styles.sortHeaderMode,
                  { color: theme.colors.accent },
                ]}
              >
                {getSortModeLabel(hoveredSortMode ?? sortMode, t)}
              </SidebarText>
            </View>
            <View style={styles.sortBar}>
              {SIDEBAR_SORT_MODES.map((mode) => {
                const selected = sortMode === mode;
                const hovered = hoveredSortMode === mode;
                const label = getSortModeLabel(mode, t);
                return (
                  <Pressable
                    key={mode}
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    accessibilityState={{ selected }}
                    onHoverIn={() => setHoveredSortMode(mode)}
                    onHoverOut={() =>
                      setHoveredSortMode((prev) => (prev === mode ? null : prev))
                    }
                    onPress={() => setSortMode(mode)}
                    style={({ pressed }) => [
                      styles.sortOption,
                      {
                        backgroundColor: selected
                          ? theme.colors.surface2
                          : hovered || pressed
                            ? theme.colors.surface1
                            : "transparent",
                        borderColor: selected
                          ? theme.colors.accent
                          : theme.colors.border,
                      },
                    ]}
                  >
                    <Icon
                      name={SORT_MODE_ICONS[mode]}
                      size={15}
                      color={
                        selected
                          ? theme.colors.accent
                          : hovered
                            ? theme.colors.foreground
                            : theme.colors.foregroundMuted
                      }
                    />
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        {searchOpen ? (
          <View style={[styles.searchContainer, { borderTopColor: theme.colors.border }]}>
            <TextInput
              key={searchInputKey}
              defaultValue=""
              onChangeText={setSearchQuery}
              placeholder={t("sidebar.searchPlaceholder")}
              placeholderTextColor={theme.colors.foregroundMuted}
              autoFocus
              style={[
                styles.searchInput,
                {
                  color: theme.colors.foreground,
                  backgroundColor: theme.colors.surface1,
                  borderColor: theme.colors.border,
                },
              ]}
            />
          </View>
        ) : null}

        <View style={[styles.toolbar, { borderTopColor: theme.colors.border }]}>
          <View style={styles.toolbarLeft}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("sidebar.addSectionLabel")}
              onPress={handleOpenAddSection}
              style={({ pressed }) => [
                styles.addSectionGhost,
                { backgroundColor: pressed ? theme.colors.surface1 : "transparent" },
              ]}
            >
              <View style={styles.toolbarGhostIcon}>
                <Icon name="FolderPlus" size={14} color={theme.colors.foregroundMuted} />
              </View>
              <SidebarText
                numberOfLines={1}
                style={[styles.addSectionText, { color: theme.colors.foregroundMuted }]}
              >
                {t("sidebar.addSection")}
              </SidebarText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("sidebar.addProjectLabel")}
              onPress={() => handleOpenAddProject(null)}
              style={({ pressed }) => [
                styles.addSectionGhost,
                { backgroundColor: pressed ? theme.colors.surface1 : "transparent" },
              ]}
            >
              <View style={styles.toolbarGhostIcon}>
                <Icon name="Plus" size={14} color={theme.colors.foregroundMuted} />
              </View>
              <SidebarText
                numberOfLines={1}
                style={[styles.addSectionText, { color: theme.colors.foregroundMuted }]}
              >
                {t("sidebar.addProject")}
              </SidebarText>
            </Pressable>
          </View>

          <View style={styles.toolbarRight}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("sidebar.searchLabel")}
              onPress={() => {
                if (searchOpen) {
                  setSearchOpen(false);
                  setSearchQuery("");
                } else {
                  setSortOpen(false);
                  setSearchInputKey((key) => key + 1);
                  setSearchOpen(true);
                }
              }}
              style={({ pressed }) => [
                styles.toolbarIconBtn,
                {
                  backgroundColor:
                    searchOpen || pressed ? theme.colors.surface1 : "transparent",
                },
              ]}
            >
              <Icon
                name={searchOpen ? "X" : "Search"}
                size={14}
                color={
                  searchOpen ? theme.colors.accent : theme.colors.foregroundMuted
                }
              />
            </Pressable>
            <View style={styles.sortTriggerWrap}>
              {!sortOpen && hoveredSortTrigger ? (
                <View
                  pointerEvents="none"
                  style={[
                    styles.sortTriggerTooltip,
                    {
                      backgroundColor: theme.colors.surface2,
                      borderColor: theme.colors.border,
                    },
                  ]}
                >
                  <SidebarText
                    numberOfLines={1}
                    style={[
                      styles.sortTriggerTooltipText,
                      { color: theme.colors.foreground },
                    ]}
                  >
                    {sortTriggerLabel}
                  </SidebarText>
                </View>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={sortTriggerLabel}
                onHoverIn={() => setHoveredSortTrigger(true)}
                onHoverOut={() => setHoveredSortTrigger(false)}
                onPress={() => {
                  if (sortOpen) {
                    setSortOpen(false);
                  } else {
                    setSearchOpen(false);
                    setSearchQuery("");
                    setSortOpen(true);
                  }
                }}
                style={({ pressed }) => [
                  styles.toolbarIconBtn,
                  {
                    backgroundColor:
                      sortOpen || pressed ? theme.colors.surface1 : "transparent",
                  },
                ]}
              >
                <Icon
                  name={sortTriggerIcon}
                  size={14}
                  color={
                    sortOpen || sortMode !== "custom"
                      ? theme.colors.accent
                      : theme.colors.foregroundMuted
                  }
                />
              </Pressable>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("sidebar.openSettingsLabel")}
              onPress={openCategoriesSettings}
              style={({ pressed }) => [
                styles.toolbarIconBtn,
                { backgroundColor: pressed ? theme.colors.surface1 : "transparent" },
              ]}
            >
              <Icon name="SlidersHorizontal" size={14} color={theme.colors.foregroundMuted} />
            </Pressable>
          </View>
        </View>

        <SectionModal
          open={sectionModalOpen}
          onOpenChange={(open) => {
            setSectionModalOpen(open);
            if (!open) {
              setEditingSection(null);
              setPendingAssignProject(null);
              setPendingQuickAssignRef(null);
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
              if (pendingQuickAssignRef) {
                const ok = await category.assignProject(
                  {
                    refKey: pendingQuickAssignRef.key,
                    id: pendingQuickAssignRef.id,
                  },
                  { kind: "section", sectionId: createdId },
                );
                if (ok) {
                  updateQuickAssignQueue((queue) =>
                    queue.filter((item) => item.key !== pendingQuickAssignRef.key),
                  );
                }
                setPendingQuickAssignRef(null);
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
          hostLabel={
            assignModalProject &&
            hosts.length > 1 &&
            primaryHostId &&
            assignModalProject.hostId !== primaryHostId
              ? hostLabelById.get(assignModalProject.hostId) ?? assignModalProject.hostId
              : null
          }
          settings={category.values}
          saving={category.isSaving || deletingProject}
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
            setPendingQuickAssignRef(null);
            setSectionModalOpen(true);
          }}
          onRequestRename={
            assignModalProject && !assignModalIsNoProject
              ? () => {
                  const target = assignModalProject;
                  setAssignModalProject(null);
                  setRenamingProject(target);
                }
              : undefined
          }
          onRequestEditIcon={
            assignModalProject
              ? () => {
                  const target = assignModalProject;
                  setAssignModalProject(null);
                  setProjectIconModalProject(target);
                }
              : undefined
          }
          onDeleteProject={
            assignModalProject && !assignModalIsNoProject
              ? async () => {
                  const target = assignModalProject;
                  setDeletingProject(true);
                  try {
                    const res = await deleteProjectRpc({
                      projectId: target.ref.id,
                      hostId: target.hostId,
                    });
                    if (!res.ok) {
                      toast.error(
                        res.error === "REMOTE_UNSUPPORTED"
                          ? t("toast.remoteProjectDeleteUnsupported")
                          : res.error ?? t("toast.projectRemoveFailed"),
                      );
                      return;
                    }
                    await category.assignProject(
                      { refKey: target.ref.key, id: target.ref.id },
                      { kind: "clear" },
                    );
                    toast.show(
                      t("toast.projectRemoved", { name: target.displayName }),
                      {
                        variant: "success",
                        durationMs: 2500,
                      },
                    );
                    setAssignModalProject(null);
                  } catch (err) {
                    toast.error(
                      err instanceof Error
                        ? err.message
                        : t("toast.projectRemoveFailed"),
                    );
                  } finally {
                    setDeletingProject(false);
                  }
                }
              : undefined
          }
        />

        <ProjectIconModal
          open={projectIconModalProject !== null}
          onOpenChange={(open) => {
            if (!open) {
              setProjectIconModalProject(null);
            }
          }}
          theme={theme}
          project={projectIconModalProject}
          currentIcon={
            projectIconModalProject
              ? resolveProjectCustomIcon(
                  {
                    refKey: projectIconModalProject.ref.key,
                    id: projectIconModalProject.ref.id,
                  },
                  category.values,
                )
              : null
          }
          hostLabel={
            projectIconModalProject &&
            hosts.length > 1 &&
            primaryHostId &&
            projectIconModalProject.hostId !== primaryHostId
              ? hostLabelById.get(projectIconModalProject.hostId) ??
                projectIconModalProject.hostId
              : null
          }
          isRemoteHost={Boolean(
            primaryHostId &&
              projectIconModalProject &&
              projectIconModalProject.hostId !== primaryHostId,
          )}
          saving={category.isSaving}
          onSaveIcon={async (icon: ProjectCustomIcon) => {
            if (!projectIconModalProject) {
              return { ok: false };
            }
            const ok = await category.setProjectCustomIcon(
              {
                refKey: projectIconModalProject.ref.key,
                id: projectIconModalProject.ref.id,
              },
              icon,
            );
            return { ok };
          }}
          onSaveImage={async ({ dataUri, sourcePath }) => {
            if (!projectIconModalProject) {
              return { ok: false };
            }
            try {
              const res = await setProjectIconRpc({
                projectId: projectIconModalProject.ref.id,
                hostId: projectIconModalProject.hostId,
                dataUri,
                sourcePath,
              });
              if (!res.ok || !res.revision) {
                return { ok: false, error: res.error };
              }
              const ok = await category.setProjectCustomIcon(
                {
                  refKey: projectIconModalProject.ref.key,
                  id: projectIconModalProject.ref.id,
                },
                { kind: "image", revision: res.revision },
              );
              return ok ? { ok: true } : { ok: false };
            } catch (err) {
              return {
                ok: false,
                error: err instanceof Error ? err.message : null,
              };
            }
          }}
          onRestoreDefault={async () => {
            if (!projectIconModalProject) {
              return { ok: false };
            }
            try {
              const res = await clearProjectIconRpc({
                projectId: projectIconModalProject.ref.id,
                hostId: projectIconModalProject.hostId,
              });
              if (!res.ok && res.error !== "REMOTE_UNSUPPORTED") {
                return { ok: false, error: res.error };
              }
              const ok = await category.setProjectCustomIcon(
                {
                  refKey: projectIconModalProject.ref.key,
                  id: projectIconModalProject.ref.id,
                },
                null,
              );
              return ok ? { ok: true } : { ok: false };
            } catch (err) {
              return {
                ok: false,
                error: err instanceof Error ? err.message : null,
              };
            }
          }}
        />

        <AddProjectModal
          open={addProjectModalOpen}
          onOpenChange={(open) => {
            setAddProjectModalOpen(open);
            if (!open) {
              setAddProjectInitialSectionId(null);
            }
          }}
          theme={theme}
          hosts={hosts}
          defaultHostId={selectedHostId ?? primaryHostId}
          initialSectionId={addProjectInitialSectionId}
          sections={category.values.sections}
          basePathSuggestionsByHost={basePathSuggestionsByHost}
          saving={creatingProject}
          compact={layout.compact}
          onSubmit={handleCreateProject}
        />

        <ProjectRenameModal
          open={renamingProject !== null}
          onOpenChange={(open) => {
            if (!open) {
              setRenamingProject(null);
            }
          }}
          theme={theme}
          project={renamingProject}
        />

        <WorkspaceActionsModal
          open={editingWorkspace !== null}
          onOpenChange={(open) => {
            if (!open) {
              setEditingWorkspace(null);
            }
          }}
          theme={theme}
          workspace={editingWorkspace}
          onOpenInSplit={editingWorkspace && editingWorkspaceAgent && onOpenWorkspaceInSplit
            ? () => onOpenWorkspaceInSplit(editingWorkspace, editingWorkspaceAgent)
            : undefined}
        />

        <AgentActionsModal
          open={editingAgent !== null}
          onOpenChange={(open) => {
            if (!open) {
              setEditingAgent(null);
            }
          }}
          theme={theme}
          agent={editingAgent}
          onOpenInSplit={editingAgent && onOpenAgentInSplit
            ? () => onOpenAgentInSplit(editingAgent)
            : undefined}
          canRename
        />

        <WorkspaceContextMenu
          open={workspaceMenuTarget !== null}
          workspace={workspaceMenuTarget?.workspace ?? null}
          theme={theme}
          compact={layout.compact}
          anchor={workspaceMenuTarget?.anchor ?? null}
          containerSize={workspaceMenuTarget?.containerSize ?? null}
          hasClearableAttention={workspaceMenuHasClearableAttention}
          clearableAllCount={clearableAllCount}
          onClose={() => setWorkspaceMenuTarget(null)}
          onMarkRead={handleMarkWorkspaceRead}
          onMarkUnread={handleMarkWorkspaceUnread}
          onMarkAllRead={handleMarkAllRead}
          onRenameEdit={(workspace) => setEditingWorkspace(workspace)}
          onOpenInSplit={workspaceMenuOnOpenInSplit}
        />
        </View>
      </ProjectIconsProvider>
    );
  }

  return function SectionedSidebarView(props: PluginSidebarViewProps) {
    return (
      <SidebarErrorBoundary theme={props.theme}>
        <SectionedSidebarViewInner {...props} />
      </SidebarErrorBoundary>
    );
  };
}

const styles = StyleSheet.create({
  errorBoundaryScroll: {
    flex: 1,
  },
  errorBoundaryContent: {
    padding: 16,
    gap: 8,
  },
  errorBoundaryTitle: {
    fontSize: 16,
    fontWeight: "700",
  },
  errorBoundaryMessage: {
    fontSize: 13,
    fontWeight: "600",
  },
  errorBoundaryLabel: {
    fontSize: 11,
    fontWeight: "700",
    marginTop: 4,
  },
  errorBoundaryStack: {
    fontSize: 10,
    fontFamily: Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" }),
    lineHeight: 14,
  },
  errorBoundaryButtons: {
    flexDirection: "row",
    gap: 8,
    marginTop: 8,
  },
  errorBoundaryButton: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  errorBoundaryButtonText: {
    fontSize: 12,
    fontWeight: "600",
  },
  noSelect: {
    userSelect: "none",
  },
  root: {
    flex: 1,
    position: "relative",
  },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  toolbarLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flex: 1,
    minWidth: 0,
  },
  addSectionGhost: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 6,
    paddingVertical: 5,
    gap: 4,
    flexShrink: 1,
    minWidth: 0,
    borderRadius: 6,
  },
  addSectionText: {
    fontSize: 12,
    fontWeight: "500",
    flexShrink: 1,
    minWidth: 0,
  },
  toolbarRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    flexShrink: 0,
  },
  toolbarIconBtn: {
    width: 26,
    height: 26,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  toolbarGhostIcon: {
    width: 14,
    height: 14,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  chevronWrap: {
    width: 12,
    height: 12,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  hostBar: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  hostBarContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  hostChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
  },
  hostStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  hostChipText: {
    fontSize: 11,
    lineHeight: 14,
    maxWidth: 110,
    flexShrink: 1,
    minWidth: 0,
  },
  hostChipCount: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: "500",
    opacity: 0.7,
    fontVariant: ["tabular-nums"],
    flexShrink: 0,
  },
  searchContainer: {
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  sortContainer: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  sortHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    paddingHorizontal: 2,
    marginHorizontal: 6,
    marginTop: 6,
    marginBottom: 4,
  },
  sortHeaderPrefix: {
    fontSize: 11,
    fontWeight: "500",
    flexShrink: 0,
  },
  sortHeaderMode: {
    fontSize: 11,
    fontWeight: "600",
    flexShrink: 1,
    minWidth: 0,
    textAlign: "right",
  },
  sortBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  sortOption: {
    flex: 1,
    height: 28,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  sortTriggerWrap: {
    position: "relative",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  sortTriggerTooltip: {
    position: "absolute",
    bottom: 30,
    right: 0,
    maxWidth: 200,
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    zIndex: 20,
    elevation: 4,
    shadowColor: "#000",
    shadowOpacity: 0.18,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  sortTriggerTooltipText: {
    fontSize: 11,
    fontWeight: "500",
  },
  searchInput: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    fontSize: 12,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 8,
    paddingVertical: 8,
    gap: 12,
  },
  sectionBlock: {
    gap: 6,
  },
  activeSessionsPinned: {
    paddingHorizontal: 8,
    paddingTop: 8,
    paddingBottom: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  activeSessionsScroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  activeHeaderLeft: {
    minWidth: 0,
  },
  activeHeaderToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  activeHeaderStatusChips: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 4,
    flexShrink: 0,
  },
  activeHeaderStatusChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
    flexShrink: 0,
  },
  activeHeaderStatusCount: {
    fontSize: 10,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
    flexShrink: 0,
  },
  activeHeaderStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  activeRunningStatusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexShrink: 0,
  },
  activeSeparatorText: {
    fontSize: 11,
    flexShrink: 0,
  },
  activeProjectText: {
    fontSize: 11,
    flexShrink: 1,
    minWidth: 0,
  },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  sectionHeaderLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minWidth: 0,
  },
  sectionHeaderActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 1,
    flexShrink: 0,
  },
  sectionIconBadge: {
    width: 19,
    height: 19,
    borderRadius: 5,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.2,
    flexShrink: 1,
    minWidth: 0,
  },
  sectionCountBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
    flexShrink: 0,
  },
  sectionCountText: {
    fontSize: 10,
    fontWeight: "700",
  },
  sectionActivityDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  sectionBody: {
    paddingLeft: 4,
    gap: 6,
  },
  emptySectionBox: {
    paddingLeft: 14,
    paddingRight: 8,
    paddingVertical: 4,
  },
  emptySectionText: {
    fontSize: 11,
  },
  projectBlock: {
    gap: 2,
    position: "relative",
  },
  projectHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: 6,
    gap: 4,
  },
  projectLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    minWidth: 0,
  },
  projectName: {
    fontSize: 13,
    fontWeight: "600",
    flexShrink: 1,
    minWidth: 0,
  },
  remoteHostPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    maxWidth: 92,
    flexShrink: 0,
  },
  remoteHostPillIcon: {
    width: 9,
    height: 9,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  remoteHostPillText: {
    fontSize: 9.5,
    fontWeight: "500",
    flexShrink: 1,
    minWidth: 0,
    maxWidth: 92,
  },
  autoBadge: {
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    flexShrink: 0,
  },
  autoBadgeText: {
    fontSize: 9,
    fontWeight: "600",
  },
  projectRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 1,
    flexShrink: 0,
  },
  projectCount: {
    fontSize: 10.5,
    paddingHorizontal: 4,
    flexShrink: 0,
  },
  projectRunningDot: {
    flexShrink: 0,
  },
  rowActionBtn: {
    width: 22,
    height: 22,
    borderRadius: 5,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  workspaceList: {
    marginLeft: 11.5,
    paddingLeft: 11,
    borderLeftWidth: 1,
    gap: 2,
  },
  workspaceRowOuter: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 3.5,
    borderRadius: 6,
    position: "relative",
  },
  workspaceRowOuterNested: {
    paddingVertical: 2.5,
    paddingLeft: 4,
  },
  nestedWorkspaceList: {
    marginLeft: 18,
    paddingLeft: 9,
    borderLeftWidth: 1,
    gap: 2,
    marginTop: 2,
    marginBottom: 2,
  },
  nestedWorkspaceListDeep: {
    marginLeft: 8,
    paddingLeft: 7,
  },
  nestedChildMarker: {
    width: 10,
    height: 10,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  subagentToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
  },
  subagentToggleIcon: {
    width: 10,
    height: 10,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  subagentToggleCount: {
    fontSize: 9.5,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
    flexShrink: 0,
  },
  activeSubagentPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
  },
  activeSubagentPillIcon: {
    width: 10,
    height: 10,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  activeSubagentPillCount: {
    fontSize: 9.5,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
    flexShrink: 0,
  },
  dropIndicatorTop: {
    position: "absolute",
    top: -1,
    left: 6,
    right: 6,
    height: 2,
    borderRadius: 1,
    zIndex: 10,
  },
  dropIndicatorBottom: {
    position: "absolute",
    bottom: -1,
    left: 6,
    right: 6,
    height: 2,
    borderRadius: 1,
    zIndex: 10,
  },
  workspaceMainPress: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    minWidth: 0,
    paddingVertical: 2,
  },
  leadingIconSlot: {
    width: 15,
    height: 15,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
    flexShrink: 0,
  },
  statusOverlayDot: {
    position: "absolute",
    right: -2,
    bottom: -2,
    width: 7,
    height: 7,
    borderRadius: 3.5,
    borderWidth: 1.5,
  },
  workspaceContent: {
    flex: 1,
    minWidth: 0,
    gap: 1.5,
  },
  workspaceTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minWidth: 0,
  },
  workspaceTitle: {
    fontSize: 12.5,
    flexShrink: 1,
    minWidth: 0,
  },
  agentCountPill: {
    paddingHorizontal: 4,
    paddingVertical: 0.5,
    borderRadius: 4,
    flexShrink: 0,
  },
  agentCountText: {
    fontSize: 9.5,
    fontWeight: "600",
  },
  workspaceMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minWidth: 0,
    overflow: "hidden",
  },
  branchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    flexShrink: 1,
    minWidth: 0,
  },
  branchIcon: {
    width: 10,
    height: 10,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  inlineHostRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    flexShrink: 1,
    minWidth: 0,
  },
  metaText: {
    fontSize: 11,
    flexShrink: 1,
    minWidth: 0,
  },
  statusMetaText: {
    fontSize: 11,
    flexShrink: 0,
  },
  runningStatusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexShrink: 0,
  },
  runningMetaText: {
    fontWeight: "600",
  },
  diffRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexShrink: 0,
  },
  diffText: {
    fontSize: 10.5,
    fontWeight: "600",
  },
  workspaceTrailing: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 2,
    flexShrink: 0,
  },
  trailingMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexShrink: 0,
  },
  timeText: {
    fontSize: 10.5,
    flexShrink: 0,
  },
  emptyProjectRow: {
    paddingLeft: 6,
    paddingVertical: 4,
  },
  emptyProjectText: {
    fontSize: 11,
  },
  offlineHostsBlock: {
    paddingTop: 6,
    paddingHorizontal: 4,
    gap: 4,
  },
  offlineHostRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  offlineHostIcon: {
    width: 12,
    height: 12,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  offlineHostName: {
    flex: 1,
    fontSize: 11.5,
    fontWeight: "500",
    minWidth: 0,
  },
  offlineHostStatus: {
    fontSize: 10.5,
    flexShrink: 0,
  },
});

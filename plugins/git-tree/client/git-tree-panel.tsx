import type { PluginTheme, PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import {
  useRpc,
  useSettings,
  useTranslation,
  useWorkspace,
} from "@getpaseo/plugin/client";
import {
  Icon,
  ScrollView,
  TextInput,
  copyText,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import {
  Component,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ErrorInfo,
  type ReactNode,
} from "react";
import type { TextInput as NativeTextInput } from "react-native";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView as NativeScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  DEFAULT_GIT_TREE_SETTINGS,
  gitTreeCommitDetailRpc,
  gitTreeCommitFileDiffRpc,
  gitTreeOverviewRpc,
  gitTreeSettings,
  type DiscoveredRepo,
  type GitBranch,
  type GitCommit,
  type GitCommitDetail,
  type GitCommitFile,
  type GitStash,
  type GitTag,
  type GitTreeOverview,
  type GitTreeScope,
  type GitWorktree,
  type GitWorkingTree,
} from "../shared/contracts";
import {
  GIT_GRAPH_ROW_HEIGHT,
  buildBranchHierarchyTree,
  computeCommitGraphLayout,
  graphWidthForLaneCount,
  parseUnifiedDiffLines,
  renderGraphRowSvg,
  type BranchHierarchyNode,
  type UnifiedDiffLineKind,
} from "../shared/git-graph";
import { messages } from "./i18n";

type TranslateFn = ReturnType<
  typeof useTranslation<typeof messages.resources.en>
>["t"];

type NativeTextInputHandle = NativeTextInput | null;

const WIDE_BREAKPOINT = 680;
const LOAD_MORE_STEP = 100;
const MAX_CLIENT_LIMIT = 5000;
const MONO_FONT = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "monospace",
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function errorMessageOf(caught: unknown, fallback: string): string {
  return caught instanceof Error && caught.message ? caught.message : fallback;
}

function basenameOf(value: string): string {
  const trimmed = value.replace(/[\\/]+$/, "");
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed || value;
}

function formatRelativeTime(iso: string, t: TranslateFn): string {
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return t("time.justNow");
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return t("time.minutes", { count: diffMin });
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return t("time.hours", { count: diffHour });
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return t("time.days", { count: diffDay });
  const diffMonth = Math.floor(diffDay / 30);
  if (diffMonth < 12) return t("time.months", { count: diffMonth });
  return t("time.years", { count: Math.floor(diffMonth / 12) });
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function readWorkspaceDirectory(
  workspace: PluginWorkspaceSnapshot | null,
): string | null {
  if (!workspace) return null;
  if (typeof workspace.directory === "string") {
    const directory = workspace.directory.trim();
    if (directory) return directory;
  }
  if (typeof workspace.projectRootPath === "string") {
    const root = workspace.projectRootPath.trim();
    if (root) return root;
  }
  return null;
}

function readWorkspaceBranch(
  workspace: PluginWorkspaceSnapshot | null,
): string | null {
  if (!workspace) return null;
  return typeof workspace.branch === "string" && workspace.branch.trim()
    ? workspace.branch.trim()
    : null;
}

function readWorkspaceName(
  workspace: PluginWorkspaceSnapshot | null,
): string | null {
  if (!workspace) return null;
  return typeof workspace.name === "string" && workspace.name.trim()
    ? workspace.name.trim()
    : null;
}

function firstLines(text: string, maxLines: number): string {
  const lines = text.split("\n");
  if (lines.length <= maxLines) return text;
  return `${lines.slice(0, maxLines).join("\n")}\n…`;
}

// ---------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------

function FixedIcon({
  name,
  size,
  color,
  label,
}: {
  name: string;
  size: number;
  color: string;
  label?: string;
}) {
  return (
    <View
      style={styles.iconFixed}
      accessible={label ? true : undefined}
      accessibilityLabel={label}
    >
      <Icon name={name} size={size} color={color} />
    </View>
  );
}

function HeaderIconButton({
  theme,
  icon,
  label,
  active,
  busy,
  onPress,
}: {
  theme: PluginTheme;
  icon: string;
  label: string;
  active?: boolean;
  busy?: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={
        active === undefined ? undefined : { selected: active }
      }
      disabled={busy}
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => [
        styles.headerButton,
        {
          backgroundColor:
            active || pressed ? theme.colors.surface2 : theme.colors.surface0,
          borderColor: active ? theme.colors.accent : theme.colors.border,
          opacity: busy ? 0.6 : 1,
        },
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={theme.colors.foregroundMuted} />
      ) : (
        <FixedIcon
          name={icon}
          size={14}
          color={active ? theme.colors.accent : theme.colors.foregroundMuted}
        />
      )}
    </Pressable>
  );
}

function ActionButton({
  theme,
  label,
  onPress,
  busy,
  disabled,
}: {
  theme: PluginTheme;
  label: string;
  onPress(): void;
  busy?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionButton,
        {
          backgroundColor: pressed
            ? theme.colors.surface2
            : theme.colors.surface1,
          borderColor: theme.colors.border,
          opacity: disabled ? 0.5 : 1,
        },
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={theme.colors.foregroundMuted} />
      ) : null}
      <Text
        selectable={false}
        style={[styles.actionButtonText, { color: theme.colors.foreground }]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function EmptyState({
  theme,
  icon,
  title,
  hint,
  actionLabel,
  onAction,
  busy,
}: {
  theme: PluginTheme;
  icon: string;
  title: string;
  hint: string;
  actionLabel?: string;
  onAction?(): void;
  busy?: boolean;
}) {
  return (
    <View style={styles.emptyState}>
      <View
        style={[
          styles.emptyIcon,
          {
            backgroundColor: theme.colors.surface1,
            borderColor: theme.colors.border,
          },
        ]}
      >
        <FixedIcon name={icon} size={22} color={theme.colors.foregroundMuted} />
      </View>
      <Text
        selectable={false}
        style={[styles.emptyTitle, { color: theme.colors.foreground }]}
      >
        {title}
      </Text>
      <Text
        selectable={false}
        style={[styles.emptyHint, { color: theme.colors.foregroundMuted }]}
      >
        {hint}
      </Text>
      {actionLabel && onAction ? (
        <ActionButton
          theme={theme}
          label={actionLabel}
          onPress={onAction}
          busy={busy}
        />
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Ref badges
// ---------------------------------------------------------------------------

type RefBadgeKind = "head" | "branch" | "remote" | "tag" | "other";

interface RefSets {
  local: Set<string>;
  remote: Set<string>;
}

function refBadgeColor(kind: RefBadgeKind, theme: PluginTheme): string {
  switch (kind) {
    case "head":
      return "#FB923C";
    case "branch":
      return theme.colors.accent;
    case "remote":
      return "#A78BFA";
    case "tag":
      return theme.colors.statusWarning;
    default:
      return theme.colors.foregroundMuted;
  }
}

function RefBadge({
  label,
  kind,
  theme,
}: {
  label: string;
  kind: RefBadgeKind;
  theme: PluginTheme;
}) {
  const color = refBadgeColor(kind, theme);
  return (
    <View
      style={[
        styles.refBadge,
        { borderColor: color, backgroundColor: theme.colors.surface1 },
      ]}
    >
      <Text
        selectable={false}
        numberOfLines={1}
        style={[styles.refBadgeText, { color }]}
      >
        {label}
      </Text>
    </View>
  );
}

function classifyRefTokens(
  refs: readonly string[],
  sets: RefSets,
): Array<{ label: string; kind: RefBadgeKind }> {
  const result: Array<{ label: string; kind: RefBadgeKind }> = [];
  const seen = new Set<string>();
  for (const token of refs) {
    let label = token;
    let kind: RefBadgeKind = "other";
    if (token.startsWith("tag: ")) {
      label = token.slice(5);
      kind = "tag";
    } else if (token === "HEAD" || token.startsWith("HEAD -> ")) {
      label = "HEAD";
      kind = "head";
    } else if (sets.remote.has(token)) {
      kind = "remote";
    } else if (sets.local.has(token)) {
      kind = "branch";
    }
    const key = `${kind}:${label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ label, kind });
  }
  return result;
}

function RefBadgeList({
  refs,
  sets,
  theme,
  max,
}: {
  refs: readonly string[];
  sets: RefSets;
  theme: PluginTheme;
  max?: number;
}) {
  const badges = classifyRefTokens(refs, sets);
  if (badges.length === 0) return null;
  const visible = max !== undefined ? badges.slice(0, max) : badges;
  const hidden = badges.length - visible.length;
  return (
    <>
      {visible.map((badge, index) => (
        <RefBadge
          key={`${badge.kind}:${badge.label}:${index}`}
          label={badge.label}
          kind={badge.kind}
          theme={theme}
        />
      ))}
      {hidden > 0 ? (
        <Text
          selectable={false}
          style={[
            styles.moreBadgeText,
            { color: theme.colors.foregroundMuted },
          ]}
        >{`+${hidden}`}</Text>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// Error boundary
// ---------------------------------------------------------------------------

class GitTreeErrorBoundary extends Component<
  {
    theme: PluginTheme;
    labels: { title: string; copy: string; retry: string };
    children: ReactNode;
  },
  {
    hasError: boolean;
    errorMessage: string;
    errorStack: string;
    componentStack: string;
  }
> {
  state = {
    hasError: false,
    errorMessage: "",
    errorStack: "",
    componentStack: "",
  };

  static getDerivedStateFromError(error: unknown) {
    return {
      hasError: true,
      errorMessage:
        error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    this.setState({
      hasError: true,
      errorMessage:
        error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      errorStack: error instanceof Error && error.stack ? error.stack : "",
      componentStack: info.componentStack ?? "",
    });
  }

  private handleRetry = () => {
    this.setState({
      hasError: false,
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
    if (!this.state.hasError) return this.props.children;
    const { theme, labels } = this.props;
    return (
      <NativeScrollView
        style={[styles.errorBoundaryScroll, { backgroundColor: theme.colors.surface0 }]}
        contentContainerStyle={styles.errorBoundaryContent}
      >
        <Text
          selectable
          style={[styles.errorBoundaryTitle, { color: theme.colors.foreground }]}
        >
          {labels.title}
        </Text>
        <Text
          selectable
          style={[
            styles.errorBoundaryMessage,
            { color: theme.colors.statusDanger },
          ]}
        >
          {this.state.errorMessage}
        </Text>
        {this.state.componentStack ? (
          <>
            <Text
              style={[
                styles.errorBoundaryLabel,
                { color: theme.colors.foregroundMuted },
              ]}
            >
              Component stack
            </Text>
            <Text
              selectable
              style={[
                styles.errorBoundaryStack,
                { color: theme.colors.foregroundMuted },
              ]}
            >
              {firstLines(this.state.componentStack, 20)}
            </Text>
          </>
        ) : null}
        {this.state.errorStack ? (
          <>
            <Text
              style={[
                styles.errorBoundaryLabel,
                { color: theme.colors.foregroundMuted },
              ]}
            >
              Error stack
            </Text>
            <Text
              selectable
              style={[
                styles.errorBoundaryStack,
                { color: theme.colors.foregroundMuted },
              ]}
            >
              {firstLines(this.state.errorStack, 20)}
            </Text>
          </>
        ) : null}
        <View style={styles.errorBoundaryButtons}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={labels.copy}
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
              selectable={false}
              style={[
                styles.errorBoundaryButtonText,
                { color: theme.colors.foreground },
              ]}
            >
              {labels.copy}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={labels.retry}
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
              selectable={false}
              style={[
                styles.errorBoundaryButtonText,
                { color: theme.colors.foreground },
              ]}
            >
              {labels.retry}
            </Text>
          </Pressable>
        </View>
      </NativeScrollView>
    );
  }
}

// ---------------------------------------------------------------------------
// Working tree & filter pills
// ---------------------------------------------------------------------------

function WorkingTreeBadge({
  workingTree,
  theme,
  t,
}: {
  workingTree: GitWorkingTree | null;
  theme: PluginTheme;
  t: TranslateFn;
}) {
  if (!workingTree) return null;
  if (workingTree.clean) {
    return (
      <View
        style={[
          styles.treeBadge,
          {
            backgroundColor: theme.colors.surface0,
            borderColor: theme.colors.border,
          },
        ]}
        accessible
        accessibilityLabel={t("header.clean")}
      >
        <View
          style={[styles.cleanDot, { backgroundColor: theme.colors.statusSuccess }]}
        />
      </View>
    );
  }
  return (
    <View
      style={[
        styles.treeBadge,
        {
          backgroundColor: theme.colors.surface0,
          borderColor: theme.colors.border,
        },
      ]}
      accessible
      accessibilityLabel={t("header.changes")}
    >
      <Text
        selectable={false}
        style={[styles.treeBadgeText, { color: theme.colors.statusSuccess }]}
      >{`+${workingTree.staged}`}</Text>
      <Text
        selectable={false}
        style={[styles.treeBadgeText, { color: theme.colors.statusWarning }]}
      >{`~${workingTree.unstaged}`}</Text>
      <Text
        selectable={false}
        style={[styles.treeBadgeText, { color: theme.colors.accent }]}
      >{`?${workingTree.untracked}`}</Text>
      {workingTree.conflicted > 0 ? (
        <Text
          selectable={false}
          style={[styles.treeBadgeText, { color: theme.colors.statusDanger }]}
        >{`!${workingTree.conflicted}`}</Text>
      ) : null}
    </View>
  );
}

function FilterPill({
  theme,
  label,
  accessibilityLabel,
  active,
  onPress,
  trailing,
}: {
  theme: PluginTheme;
  label: string;
  accessibilityLabel: string;
  active: boolean;
  onPress(): void;
  trailing?: ReactNode;
}) {
  const pillStyle = [
    styles.filterPill,
    {
      backgroundColor: active ? theme.colors.surface2 : theme.colors.surface1,
      borderColor: active ? theme.colors.accent : theme.colors.border,
    },
  ];
  const labelNode = (
    <Text
      selectable={false}
      numberOfLines={1}
      style={[styles.filterPillText, { color: theme.colors.foreground }]}
    >
      {label}
    </Text>
  );
  if (trailing) {
    return (
      <View style={pillStyle}>
        {labelNode}
        {trailing}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => [pillStyle, { opacity: pressed ? 0.8 : 1 }]}
    >
      {labelNode}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Refs & worktrees drawer
// ---------------------------------------------------------------------------

type DrawerTab = "local" | "remote" | "worktrees" | "tags" | "stashes";

function RefsDrawer({
  overview,
  theme,
  t,
  selectedRef,
  selectedWorktreePath,
  selectedCommitHash,
  onSelectBranch,
  onSelectWorktree,
  onSelectTag,
  onSelectStash,
}: {
  overview: GitTreeOverview;
  theme: PluginTheme;
  t: TranslateFn;
  selectedRef: string | null;
  selectedWorktreePath: string | null;
  selectedCommitHash: string | null;
  onSelectBranch(branch: GitBranch): void;
  onSelectWorktree(worktree: GitWorktree): void;
  onSelectTag(tag: GitTag): void;
  onSelectStash(stash: GitStash): void;
}) {
  const [tab, setTab] = useState<DrawerTab>("local");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const toggleFolder = (key: string) => {
    setCollapsed((previous) => ({ ...previous, [key]: !previous[key] }));
  };

  const tabs: Array<{ id: DrawerTab; label: string; count: number }> = [
    { id: "local", label: t("tabs.local"), count: overview.branches.local.length },
    { id: "remote", label: t("tabs.remote"), count: overview.branches.remote.length },
    { id: "worktrees", label: t("tabs.worktrees"), count: overview.worktrees.length },
    { id: "tags", label: t("tabs.tags"), count: overview.tags.length },
    { id: "stashes", label: t("tabs.stashes"), count: overview.stashes.length },
  ];

  const renderBranchNodes = (
    nodes: BranchHierarchyNode<GitBranch>[],
    depth: number,
    prefix: string,
  ): ReactNode =>
    nodes.map((node) => {
      const key = `${prefix}:${node.path}`;
      const indent = 8 + depth * 14;
      if (node.branch === null) {
        const folderKey = `folder:${key}`;
        const isCollapsed = collapsed[folderKey] ?? false;
        return (
          <View key={key}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("tree.folderA11y", { name: node.name })}
              accessibilityState={{ expanded: !isCollapsed }}
              onPress={() => toggleFolder(folderKey)}
              style={({ pressed }) => [
                styles.treeRow,
                {
                  paddingLeft: indent,
                  backgroundColor: pressed ? theme.colors.surface2 : "transparent",
                },
              ]}
            >
              <FixedIcon
                name={isCollapsed ? "ChevronRight" : "ChevronDown"}
                size={12}
                color={theme.colors.foregroundMuted}
              />
              <FixedIcon
                name={isCollapsed ? "Folder" : "FolderOpen"}
                size={12}
                color={theme.colors.foregroundMuted}
              />
              <Text
                selectable={false}
                numberOfLines={1}
                style={[styles.treeRowText, { color: theme.colors.foreground }]}
              >
                {node.name}
              </Text>
            </Pressable>
            {!isCollapsed
              ? renderBranchNodes(node.children, depth + 1, prefix)
              : null}
          </View>
        );
      }

      const branch = node.branch;
      const hasChildren = node.children.length > 0;
      const folderKey = `leaf:${key}`;
      const isCollapsed = collapsed[folderKey] ?? false;
      const selected = selectedRef === branch.fullName;
      return (
        <View key={key}>
          <View
            style={[
              styles.treeRow,
              {
                paddingLeft: indent,
                backgroundColor: selected ? theme.colors.surface2 : "transparent",
                borderColor: selected ? theme.colors.accent : "transparent",
              },
            ]}
          >
            {hasChildren ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("tree.folderA11y", { name: node.name })}
                accessibilityState={{ expanded: !isCollapsed }}
                hitSlop={6}
                onPress={() => toggleFolder(folderKey)}
                style={styles.treeToggle}
              >
                <FixedIcon
                  name={isCollapsed ? "ChevronRight" : "ChevronDown"}
                  size={12}
                  color={theme.colors.foregroundMuted}
                />
              </Pressable>
            ) : (
              <View style={styles.treeToggleSpacer} />
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={branch.name}
              accessibilityState={{ selected }}
              onPress={() => onSelectBranch(branch)}
              style={styles.treeBranchMain}
            >
              <FixedIcon
                name={branch.isRemote ? "Cloud" : "GitBranch"}
                size={12}
                color={
                  branch.isCurrent
                    ? theme.colors.statusSuccess
                    : theme.colors.foregroundMuted
                }
              />
              <Text
                selectable={false}
                numberOfLines={1}
                style={[
                  styles.treeRowText,
                  {
                    color: theme.colors.foreground,
                    fontWeight: selected ? "600" : "500",
                  },
                ]}
              >
                {node.name}
              </Text>
              {branch.isCurrent ? (
                <FixedIcon
                  name="Check"
                  size={12}
                  label={t("tree.current")}
                  color={theme.colors.statusSuccess}
                />
              ) : null}
              {branch.ahead > 0 ? (
                <Text
                  selectable={false}
                  style={[styles.trackBadge, { color: theme.colors.statusSuccess }]}
                >
                  {t("tree.aheadShort", { count: branch.ahead })}
                </Text>
              ) : null}
              {branch.behind > 0 ? (
                <Text
                  selectable={false}
                  style={[styles.trackBadge, { color: theme.colors.statusDanger }]}
                >
                  {t("tree.behindShort", { count: branch.behind })}
                </Text>
              ) : null}
            </Pressable>
          </View>
          {hasChildren && !isCollapsed
            ? renderBranchNodes(node.children, depth + 1, prefix)
            : null}
        </View>
      );
    });

  const localTree = useMemo(
    () => buildBranchHierarchyTree(overview.branches.local),
    [overview.branches.local],
  );
  const remoteTree = useMemo(
    () => buildBranchHierarchyTree(overview.branches.remote),
    [overview.branches.remote],
  );

  return (
    <View
      style={[
        styles.drawer,
        {
          backgroundColor: theme.colors.surface0,
          borderBottomColor: theme.colors.border,
        },
      ]}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.drawerTabs}
      >
        {tabs.map((entry) => {
          const active = entry.id === tab;
          return (
            <Pressable
              key={entry.id}
              accessibilityRole="button"
              accessibilityLabel={entry.label}
              accessibilityState={{ selected: active }}
              onPress={() => setTab(entry.id)}
              style={({ pressed }) => [
                styles.drawerTab,
                {
                  backgroundColor:
                    active || pressed
                      ? theme.colors.surface2
                      : theme.colors.surface1,
                  borderColor: active ? theme.colors.accent : theme.colors.border,
                },
              ]}
            >
              <Text
                selectable={false}
                style={[
                  styles.drawerTabText,
                  {
                    color: active
                      ? theme.colors.foreground
                      : theme.colors.foregroundMuted,
                  },
                ]}
              >
                {entry.label}
              </Text>
              <Text
                selectable={false}
                style={[
                  styles.drawerTabCount,
                  { color: theme.colors.foregroundMuted },
                ]}
              >
                {String(entry.count)}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <ScrollView
        style={styles.drawerScroll}
        contentContainerStyle={styles.drawerContent}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
      >
        {tab === "local" ? (
          overview.branches.local.length > 0 ? (
            renderBranchNodes(localTree, 0, "local")
          ) : (
            <Text
              selectable={false}
              style={[styles.drawerEmpty, { color: theme.colors.foregroundMuted }]}
            >
              {t("tree.emptyLocal")}
            </Text>
          )
        ) : null}

        {tab === "remote" ? (
          overview.branches.remote.length > 0 ? (
            renderBranchNodes(remoteTree, 0, "remote")
          ) : (
            <Text
              selectable={false}
              style={[styles.drawerEmpty, { color: theme.colors.foregroundMuted }]}
            >
              {t("tree.emptyRemote")}
            </Text>
          )
        ) : null}

        {tab === "worktrees" ? (
          overview.worktrees.length > 0 ? (
            overview.worktrees.map((worktree) => {
              const selected = selectedWorktreePath === worktree.path;
              return (
                <Pressable
                  key={worktree.path}
                  accessibilityRole="button"
                  accessibilityLabel={worktree.branch ?? t("tree.detached")}
                  accessibilityState={{ selected }}
                  onPress={() => onSelectWorktree(worktree)}
                  style={({ pressed }) => [
                    styles.worktreeRow,
                    {
                      backgroundColor:
                        selected || pressed
                          ? theme.colors.surface2
                          : "transparent",
                      borderColor: selected
                        ? theme.colors.accent
                        : "transparent",
                    },
                  ]}
                >
                  <FixedIcon
                    name="FolderGit2"
                    size={13}
                    color={
                      worktree.isCurrent
                        ? theme.colors.statusSuccess
                        : theme.colors.foregroundMuted
                    }
                  />
                  <View style={styles.worktreeText}>
                    <View style={styles.worktreeTitleRow}>
                      <Text
                        selectable={false}
                        numberOfLines={1}
                        style={[
                          styles.worktreeBranch,
                          { color: theme.colors.foreground },
                        ]}
                      >
                        {worktree.branch ?? t("tree.detached")}
                      </Text>
                      {worktree.isCurrent ? (
                        <FixedIcon
                          name="Check"
                          size={11}
                          label={t("tree.current")}
                          color={theme.colors.statusSuccess}
                        />
                      ) : null}
                    </View>
                    <Text
                      selectable={false}
                      numberOfLines={1}
                      style={[
                        styles.worktreePath,
                        { color: theme.colors.foregroundMuted },
                      ]}
                    >
                      {worktree.path}
                    </Text>
                  </View>
                </Pressable>
              );
            })
          ) : (
            <Text
              selectable={false}
              style={[styles.drawerEmpty, { color: theme.colors.foregroundMuted }]}
            >
              {t("tree.emptyWorktrees")}
            </Text>
          )
        ) : null}

        {tab === "tags" ? (
          overview.tags.length > 0 ? (
            overview.tags.map((tag) => {
              const fullRef = `refs/tags/${tag.name}`;
              const selected = selectedRef === fullRef;
              return (
                <Pressable
                  key={tag.name}
                  accessibilityRole="button"
                  accessibilityLabel={tag.name}
                  accessibilityState={{ selected }}
                  onPress={() => onSelectTag(tag)}
                  style={({ pressed }) => [
                    styles.treeRow,
                    {
                      backgroundColor:
                        selected || pressed
                          ? theme.colors.surface2
                          : "transparent",
                      borderColor: selected
                        ? theme.colors.accent
                        : "transparent",
                    },
                  ]}
                >
                  <FixedIcon
                    name="Tag"
                    size={12}
                    color={theme.colors.statusWarning}
                  />
                  <Text
                    selectable={false}
                    numberOfLines={1}
                    style={[styles.treeRowText, { color: theme.colors.foreground }]}
                  >
                    {tag.name}
                  </Text>
                  <Text
                    selectable={false}
                    style={[
                      styles.tagHash,
                      { color: theme.colors.foregroundMuted },
                    ]}
                  >
                    {tag.shortHash}
                  </Text>
                </Pressable>
              );
            })
          ) : (
            <Text
              selectable={false}
              style={[styles.drawerEmpty, { color: theme.colors.foregroundMuted }]}
            >
              {t("tree.emptyTags")}
            </Text>
          )
        ) : null}

        {tab === "stashes" ? (
          overview.stashes.length > 0 ? (
            overview.stashes.map((stash) => {
              const selected = selectedCommitHash === stash.hash;
              return (
                <Pressable
                  key={stash.selector}
                  accessibilityRole="button"
                  accessibilityLabel={`${stash.selector} ${stash.message}`}
                  accessibilityState={{ selected }}
                  onPress={() => onSelectStash(stash)}
                  style={({ pressed }) => [
                    styles.stashRow,
                    {
                      backgroundColor:
                        selected || pressed
                          ? theme.colors.surface2
                          : "transparent",
                      borderColor: selected
                        ? theme.colors.accent
                        : "transparent",
                    },
                  ]}
                >
                  <FixedIcon
                    name="Archive"
                    size={12}
                    color={theme.colors.foregroundMuted}
                  />
                  <View style={styles.stashText}>
                    <Text
                      selectable={false}
                      numberOfLines={1}
                      style={[
                        styles.stashMessage,
                        { color: theme.colors.foreground },
                      ]}
                    >
                      {stash.message || stash.selector}
                    </Text>
                    <Text
                      selectable={false}
                      numberOfLines={1}
                      style={[
                        styles.stashMeta,
                        { color: theme.colors.foregroundMuted },
                      ]}
                    >
                      {`${stash.selector} · ${stash.shortHash}`}
                    </Text>
                  </View>
                </Pressable>
              );
            })
          ) : (
            <Text
              selectable={false}
              style={[styles.drawerEmpty, { color: theme.colors.foregroundMuted }]}
            >
              {t("tree.emptyStashes")}
            </Text>
          )
        ) : null}
      </ScrollView>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Commit graph row
// ---------------------------------------------------------------------------

function CommitRow({
  commit,
  svgIcon,
  graphWidth,
  squareSize,
  selected,
  theme,
  t,
  refSets,
  onPress,
}: {
  commit: GitCommit;
  svgIcon: { svg: string };
  graphWidth: number;
  squareSize: number;
  selected: boolean;
  theme: PluginTheme;
  t: TranslateFn;
  refSets: RefSets;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={commit.subject || commit.shortHash}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.commitRow,
        {
          height: GIT_GRAPH_ROW_HEIGHT,
          backgroundColor: selected
            ? theme.colors.surface2
            : pressed
              ? theme.colors.surface1
              : "transparent",
        },
      ]}
    >
      <View
        style={{
          width: graphWidth,
          height: GIT_GRAPH_ROW_HEIGHT,
          overflow: "hidden",
          alignItems: "flex-start",
          justifyContent: "flex-start",
          flexShrink: 0,
        }}
      >
        <Icon icon={svgIcon} size={squareSize} />
      </View>
      <View style={styles.commitText}>
        <View style={styles.commitLineOne}>
          <RefBadgeList
            refs={commit.refs}
            sets={refSets}
            theme={theme}
            max={2}
          />
          <Text
            selectable={false}
            numberOfLines={1}
            style={[styles.commitSubject, { color: theme.colors.foreground }]}
          >
            {commit.subject || commit.shortHash}
          </Text>
        </View>
        <View style={styles.commitLineTwo}>
          <Text
            selectable={false}
            style={[styles.commitHash, { color: theme.colors.foregroundMuted }]}
          >
            {commit.shortHash}
          </Text>
          <Text
            selectable={false}
            numberOfLines={1}
            style={[styles.commitMeta, { color: theme.colors.foregroundMuted }]}
          >
            {commit.authorName}
          </Text>
          <Text
            selectable={false}
            style={[styles.commitMeta, { color: theme.colors.foregroundMuted }]}
          >
            {formatRelativeTime(commit.authorDate, t)}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Diff viewer & commit inspector
// ---------------------------------------------------------------------------

function fileStatusColor(
  status: GitCommitFile["status"],
  theme: PluginTheme,
): string {
  switch (status) {
    case "A":
      return theme.colors.statusSuccess;
    case "M":
      return "#38BDF8";
    case "D":
      return theme.colors.statusDanger;
    case "R":
    case "C":
      return "#A78BFA";
    case "T":
      return theme.colors.foregroundMuted;
    case "U":
      return theme.colors.statusWarning;
  }
}

function diffLineColor(kind: UnifiedDiffLineKind, theme: PluginTheme): string {
  switch (kind) {
    case "added":
      return theme.colors.statusSuccess;
    case "removed":
      return theme.colors.statusDanger;
    case "hunk":
      return theme.colors.accent;
    case "file":
      return theme.colors.foreground;
    case "meta":
      return theme.colors.foregroundMuted;
    case "context":
    default:
      return theme.colors.foreground;
  }
}

function FileDiffView({
  theme,
  t,
  hostId,
  workspaceId,
  directory,
  commitHash,
  file,
}: {
  theme: PluginTheme;
  t: TranslateFn;
  hostId: string;
  workspaceId: string;
  directory: string | null;
  commitHash: string;
  file: GitCommitFile;
}) {
  const diffRpc = useRpc(gitTreeCommitFileDiffRpc);
  const query = useQuery({
    queryKey: [
      "git-tree",
      "file-diff",
      hostId,
      workspaceId,
      directory ?? "",
      commitHash,
      file.path,
      file.oldPath ?? "",
    ],
    queryFn: () =>
      diffRpc({
        workspaceId,
        directory: directory ?? undefined,
        hash: commitHash,
        path: file.path,
        oldPath: file.oldPath,
      }),
    staleTime: 30_000,
  });
  const lines = useMemo(
    () => (query.data ? parseUnifiedDiffLines(query.data.diff) : []),
    [query.data],
  );

  return (
    <View
      style={[
        styles.diffBox,
        {
          borderTopColor: theme.colors.border,
          backgroundColor: theme.colors.surface0,
        },
      ]}
    >
      {query.isLoading ? (
        <View style={styles.diffNoticeRow}>
          <ActivityIndicator size="small" color={theme.colors.foregroundMuted} />
          <Text
            selectable={false}
            style={[styles.diffNoticeText, { color: theme.colors.foregroundMuted }]}
          >
            {t("detail.diffLoading")}
          </Text>
        </View>
      ) : query.isError ? (
        <View style={styles.diffErrorBox}>
          <Text
            selectable={false}
            style={[styles.diffNoticeText, { color: theme.colors.statusDanger }]}
          >
            {t("detail.diffError")}
          </Text>
          <ActionButton
            theme={theme}
            label={t("detail.retry")}
            onPress={() => {
              void query.refetch();
            }}
          />
        </View>
      ) : query.data ? (
        <>
          {query.data.binary ? (
            <View style={styles.diffNoticeRow}>
              <Text
                selectable={false}
                style={[
                  styles.diffNoticeText,
                  { color: theme.colors.foregroundMuted },
                ]}
              >
                {t("detail.diffBinary")}
              </Text>
            </View>
          ) : lines.length === 0 ? (
            <View style={styles.diffNoticeRow}>
              <Text
                selectable={false}
                style={[
                  styles.diffNoticeText,
                  { color: theme.colors.foregroundMuted },
                ]}
              >
                {t("detail.diffEmpty")}
              </Text>
            </View>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.diffScrollContent}
            >
              <View style={styles.diffLines}>
                {lines.map((line, index) => (
                  <Text
                    key={index}
                    selectable
                    style={[
                      styles.diffLine,
                      {
                        color: diffLineColor(line.kind, theme),
                      },
                      line.kind === "hunk" ? styles.diffLineStrong : null,
                      line.kind === "file" ? styles.diffLineFile : null,
                    ]}
                  >
                    {line.text.length > 0 ? line.text : " "}
                  </Text>
                ))}
              </View>
            </ScrollView>
          )}
          {query.data.truncated ? (
            <View
              style={[
                styles.diffTruncatedRow,
                { borderTopColor: theme.colors.border },
              ]}
            >
              <Text
                selectable={false}
                style={[
                  styles.diffNoticeText,
                  { color: theme.colors.statusWarning },
                ]}
              >
                {t("detail.diffTruncated")}
              </Text>
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

function CommitInspector({
  theme,
  t,
  hostId,
  workspaceId,
  directory,
  commitHash,
  refreshTick,
  refSets,
  onClose,
  onSelectParent,
}: {
  theme: PluginTheme;
  t: TranslateFn;
  hostId: string;
  workspaceId: string;
  directory: string | null;
  commitHash: string;
  refreshTick: number;
  refSets: RefSets;
  onClose(): void;
  onSelectParent(parentHash: string): void;
}) {
  const detailRpc = useRpc(gitTreeCommitDetailRpc);
  const toast = useToast();
  const [expandedFileKey, setExpandedFileKey] = useState<string | null>(null);

  const detailQuery = useQuery({
    queryKey: [
      "git-tree",
      "commit-detail",
      hostId,
      workspaceId,
      directory ?? "",
      commitHash,
      refreshTick,
    ],
    queryFn: () =>
      detailRpc({
        workspaceId,
        directory: directory ?? undefined,
        hash: commitHash,
      }),
  });
  const detail: GitCommitDetail | undefined = detailQuery.data;

  function handleCopyHash() {
    if (!detail) return;
    void copyText(detail.hash)
      .then(() => {
        toast.show(t("toast.hashCopied"), {
          variant: "success",
          durationMs: 1600,
        });
      })
      .catch(() => {
        toast.error(t("toast.copyFailed"));
      });
  }

  return (
    <View style={[styles.inspector, { backgroundColor: theme.colors.surface0 }]}>
      <View
        style={[
          styles.inspectorHeader,
          {
            backgroundColor: theme.colors.surface1,
            borderBottomColor: theme.colors.border,
          },
        ]}
      >
        <View style={styles.inspectorTitleBlock}>
          <Text
            selectable={false}
            numberOfLines={1}
            style={[styles.inspectorTitle, { color: theme.colors.foreground }]}
          >
            {t("detail.title")}
          </Text>
          <Text
            selectable={false}
            numberOfLines={1}
            style={[
              styles.inspectorSubtitle,
              { color: theme.colors.foregroundMuted },
            ]}
          >
            {detail?.shortHash ?? commitHash.slice(0, 7)}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("detail.close")}
          hitSlop={6}
          onPress={onClose}
          style={({ pressed }) => [
            styles.inspectorClose,
            {
              backgroundColor: pressed
                ? theme.colors.surface2
                : theme.colors.surface0,
              borderColor: theme.colors.border,
            },
          ]}
        >
          <FixedIcon name="X" size={13} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>

      {detailQuery.isLoading ? (
        <View style={styles.inspectorCenter}>
          <ActivityIndicator size="small" color={theme.colors.foregroundMuted} />
          <Text
            selectable={false}
            style={[styles.centerText, { color: theme.colors.foregroundMuted }]}
          >
            {t("detail.loading")}
          </Text>
        </View>
      ) : detailQuery.isError ? (
        <View style={styles.inspectorCenter}>
          <Text
            selectable={false}
            style={[styles.errorTitle, { color: theme.colors.foreground }]}
          >
            {t("detail.errorTitle")}
          </Text>
          <Text
            selectable
            style={[styles.errorMessage, { color: theme.colors.statusDanger }]}
          >
            {errorMessageOf(detailQuery.error, t("detail.errorTitle"))}
          </Text>
          <ActionButton
            theme={theme}
            label={t("detail.retry")}
            onPress={() => {
              void detailQuery.refetch();
            }}
          />
        </View>
      ) : detail ? (
        <ScrollView
          style={styles.inspectorScroll}
          contentContainerStyle={styles.inspectorContent}
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
        >
          <Text
            selectable
            style={[styles.detailSubject, { color: theme.colors.foreground }]}
          >
            {detail.subject || detail.shortHash}
          </Text>
          {detail.body.length > 0 ? (
            <Text
              selectable
              style={[styles.detailBody, { color: theme.colors.foreground }]}
            >
              {detail.body}
            </Text>
          ) : null}

          {detail.refs.length > 0 ? (
            <View style={styles.detailBadges}>
              <RefBadgeList refs={detail.refs} sets={refSets} theme={theme} />
            </View>
          ) : null}

          <View style={styles.detailHashRow}>
            <Text
              selectable
              style={[styles.detailHash, { color: theme.colors.foreground }]}
            >
              {detail.hash}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("detail.copyHash")}
              onPress={handleCopyHash}
              style={({ pressed }) => [
                styles.copyButton,
                {
                  backgroundColor: pressed
                    ? theme.colors.surface2
                    : theme.colors.surface1,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <FixedIcon name="Copy" size={12} color={theme.colors.foreground} />
              <Text
                selectable={false}
                style={[
                  styles.copyButtonText,
                  { color: theme.colors.foreground },
                ]}
              >
                {t("detail.copyHash")}
              </Text>
            </Pressable>
          </View>

          <View style={styles.detailParentsRow}>
            <Text
              selectable={false}
              style={[
                styles.detailLabel,
                { color: theme.colors.foregroundMuted },
              ]}
            >
              {t("detail.parents")}
            </Text>
            {detail.parents.length === 0 ? (
              <Text
                selectable={false}
                style={[
                  styles.detailParentRoot,
                  { color: theme.colors.foregroundMuted },
                ]}
              >
                {t("detail.rootCommit")}
              </Text>
            ) : (
              detail.parents.map((parent) => (
                <Pressable
                  key={parent}
                  accessibilityRole="button"
                  accessibilityLabel={parent.slice(
                    0,
                    Math.max(7, detail.shortHash.length),
                  )}
                  onPress={() => onSelectParent(parent)}
                  style={({ pressed }) => [
                    styles.parentChip,
                    {
                      backgroundColor: pressed
                        ? theme.colors.surface2
                        : theme.colors.surface1,
                      borderColor: theme.colors.border,
                    },
                  ]}
                >
                  <Text
                    selectable={false}
                    style={[
                      styles.parentChipText,
                      { color: theme.colors.accent },
                    ]}
                  >
                    {parent.slice(0, Math.max(7, detail.shortHash.length))}
                  </Text>
                </Pressable>
              ))
            )}
          </View>

          <View style={styles.detailAuthorBlock}>
            <Text
              selectable
              style={[styles.detailAuthor, { color: theme.colors.foreground }]}
            >
              {`${detail.authorName} <${detail.authorEmail}>`}
            </Text>
            <Text
              selectable={false}
              style={[
                styles.detailTimestamp,
                { color: theme.colors.foregroundMuted },
              ]}
            >
              {formatTimestamp(detail.authorDate)}
            </Text>
          </View>

          <View style={styles.detailStatsRow}>
            <Text
              selectable={false}
              style={[
                styles.detailStatText,
                { color: theme.colors.foregroundMuted },
              ]}
            >
              {t("detail.statsFiles", { count: detail.stats.filesChanged })}
            </Text>
            <Text
              selectable={false}
              style={[
                styles.detailStatSeparator,
                { color: theme.colors.foregroundMuted },
              ]}
            >
              {"·"}
            </Text>
            <Text
              selectable={false}
              style={[
                styles.detailStatText,
                { color: theme.colors.statusSuccess },
              ]}
            >
              {t("detail.insertions", { count: detail.stats.insertions })}
            </Text>
            <Text
              selectable={false}
              style={[
                styles.detailStatSeparator,
                { color: theme.colors.foregroundMuted },
              ]}
            >
              {"·"}
            </Text>
            <Text
              selectable={false}
              style={[
                styles.detailStatText,
                { color: theme.colors.statusDanger },
              ]}
            >
              {t("detail.deletions", { count: detail.stats.deletions })}
            </Text>
          </View>

          <View style={styles.filesHeaderRow}>
            <Text
              selectable={false}
              style={[styles.filesTitle, { color: theme.colors.foreground }]}
            >
              {t("detail.filesTitle", { count: detail.files.length })}
            </Text>
          </View>

          {detail.files.length === 0 ? (
            <Text
              selectable={false}
              style={[styles.noFilesText, { color: theme.colors.foregroundMuted }]}
            >
              {t("detail.noFiles")}
            </Text>
          ) : (
            detail.files.map((file) => {
              const fileKey = `${file.status}:${file.oldPath ?? ""}:${file.path}`;
              const expanded = expandedFileKey === fileKey;
              const displayPath = file.oldPath
                ? `${file.oldPath} → ${file.path}`
                : file.path;
              const statusColor = fileStatusColor(file.status, theme);
              return (
                <View
                  key={fileKey}
                  style={[styles.fileBlock, { borderColor: theme.colors.border }]}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("detail.toggleFileDiffA11y", {
                      path: displayPath,
                    })}
                    accessibilityState={{ expanded }}
                    onPress={() =>
                      setExpandedFileKey(expanded ? null : fileKey)
                    }
                    style={({ pressed }) => [
                      styles.fileRow,
                      {
                        backgroundColor:
                          expanded || pressed
                            ? theme.colors.surface2
                            : theme.colors.surface1,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.statusBadge,
                        {
                          borderColor: statusColor,
                          backgroundColor: theme.colors.surface0,
                        },
                      ]}
                    >
                      <Text
                        selectable={false}
                        style={[styles.statusBadgeText, { color: statusColor }]}
                      >
                        {file.status}
                      </Text>
                    </View>
                    <Text
                      selectable={false}
                      numberOfLines={2}
                      style={[styles.filePath, { color: theme.colors.foreground }]}
                    >
                      {displayPath}
                    </Text>
                    <View style={styles.fileStats}>
                      {file.binary ? (
                        <Text
                          selectable={false}
                          style={[
                            styles.fileStatText,
                            { color: theme.colors.foregroundMuted },
                          ]}
                        >
                          {t("detail.binary")}
                        </Text>
                      ) : (
                        <>
                          <Text
                            selectable={false}
                            style={[
                              styles.fileStatText,
                              { color: theme.colors.statusSuccess },
                            ]}
                          >
                            {t("detail.insertions", {
                              count: file.additions ?? 0,
                            })}
                          </Text>
                          <Text
                            selectable={false}
                            style={[
                              styles.fileStatText,
                              { color: theme.colors.statusDanger },
                            ]}
                          >
                            {t("detail.deletions", {
                              count: file.deletions ?? 0,
                            })}
                          </Text>
                        </>
                      )}
                    </View>
                    <FixedIcon
                      name={expanded ? "ChevronDown" : "ChevronRight"}
                      size={13}
                      color={theme.colors.foregroundMuted}
                    />
                  </Pressable>
                  {expanded ? (
                    <FileDiffView
                      theme={theme}
                      t={t}
                      hostId={hostId}
                      workspaceId={workspaceId}
                      directory={directory}
                      commitHash={detail.hash}
                      file={file}
                    />
                  ) : null}
                </View>
              );
            })
          )}
        </ScrollView>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------

function GitTreePanelInner({
  workspaceId,
  host,
  theme,
  layout,
  onOpenSettings,
}: PluginWorkspacePanelProps & { onOpenSettings?: () => void }) {
  const { t } = useTranslation(messages);
  const workspace = useWorkspace(workspaceId);
  const workspaceDirectory = readWorkspaceDirectory(workspace);
  const workspaceBranch = readWorkspaceBranch(workspace);
  const workspaceName = readWorkspaceName(workspace);

  const settingsState = useSettings(gitTreeSettings);
  const settingsValues =
    settingsState.status === "ready"
      ? settingsState.values
      : DEFAULT_GIT_TREE_SETTINGS;

  const [scope, setScope] = useState<GitTreeScope>("all");
  const [refFilter, setRefFilter] = useState<string | null>(null);
  const [refLabel, setRefLabel] = useState<string | null>(null);
  const [worktreePath, setWorktreePath] = useState<string | null>(null);
  const [worktreeLabel, setWorktreeLabel] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedRepoPath, setSelectedRepoPath] = useState<string | null>(null);
  const [selectedCommit, setSelectedCommit] = useState<{
    hash: string;
    shortHash: string;
  } | null>(null);
  const [limitOverride, setLimitOverride] = useState<number | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [panelWidth, setPanelWidth] = useState(0);
  const searchInputRef = useRef<NativeTextInputHandle>(null);

  const targetDirectory = worktreePath ?? workspaceDirectory;

  useEffect(() => {
    setSelectedRepoPath(null);
    setSelectedCommit(null);
    setWorktreePath(null);
    setWorktreeLabel(null);
    setScope("all");
    setRefFilter(null);
    setRefLabel(null);
    setLimitOverride(null);
    setDrawerOpen(false);
  }, [workspaceId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchText.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [searchText]);

  useEffect(() => {
    setLimitOverride(null);
  }, [
    targetDirectory,
    selectedRepoPath,
    scope,
    refFilter,
    debouncedSearch,
    settingsValues.defaultCommitLimit,
  ]);

  const overviewRpc = useRpc(gitTreeOverviewRpc);
  const overviewQuery = useQuery({
    queryKey: [
      "git-tree",
      "overview",
      host.id,
      workspaceId,
      targetDirectory ?? "",
      selectedRepoPath ?? "",
      scope,
      scope === "ref" ? (refFilter ?? "") : "",
      debouncedSearch,
      limitOverride ?? 0,
      settingsValues.defaultCommitLimit,
      settingsValues.showRemoteBranches,
      settingsValues.showStashes,
      settingsValues.showTags,
      refreshNonce,
    ],
    queryFn: () =>
      overviewRpc({
        workspaceId,
        directory: targetDirectory ?? undefined,
        selectedRepoPath: selectedRepoPath ?? undefined,
        scope,
        refFilter: scope === "ref" ? (refFilter ?? undefined) : undefined,
        search: debouncedSearch.length > 0 ? debouncedSearch : undefined,
        limit: limitOverride ?? undefined,
        includeRemotes: settingsValues.showRemoteBranches,
        includeStashes: settingsValues.showStashes,
      }),
    placeholderData: (previousData) => previousData,
    staleTime: 5_000,
  });

  const overview = overviewQuery.data;
  const commits = overview?.commits ?? [];
  const headHash = overview?.headHash ?? null;
  const graphLayout = useMemo(
    () => computeCommitGraphLayout(commits, headHash),
    [commits, headHash],
  );
  const graphWidth = graphWidthForLaneCount(graphLayout.laneCount);
  const graphSquareSize = Math.max(graphWidth, GIT_GRAPH_ROW_HEIGHT);
  const rowIcons = useMemo(
    () =>
      graphLayout.rows.map((row) => ({
        svg: renderGraphRowSvg(row, {
          rowHeight: GIT_GRAPH_ROW_HEIGHT,
          graphWidth,
        }),
      })),
    [graphLayout, graphWidth],
  );
  const refSets = useMemo<RefSets>(
    () => ({
      local: new Set(
        (overview?.branches.local ?? []).map((branch) => branch.name),
      ),
      remote: new Set(
        (overview?.branches.remote ?? []).map((branch) => branch.name),
      ),
    }),
    [overview?.branches.local, overview?.branches.remote],
  );

  function clearSearch(closeBar: boolean) {
    try {
      searchInputRef.current?.clear();
    } catch {
      // The native input may not be mounted yet.
    }
    setSearchText("");
    setDebouncedSearch("");
    if (closeBar) setSearchOpen(false);
  }

  function selectAll() {
    setScope("all");
    setRefFilter(null);
    setRefLabel(null);
  }

  function selectHead() {
    setScope("head");
    setRefFilter(null);
    setRefLabel(null);
  }

  function clearRefFilter() {
    setScope("all");
    setRefFilter(null);
    setRefLabel(null);
  }

  function handleSelectBranch(branch: GitBranch) {
    setScope("ref");
    setRefFilter(branch.fullName);
    setRefLabel(branch.name);
    setDrawerOpen(false);
  }

  function handleSelectTag(tag: GitTag) {
    setScope("ref");
    setRefFilter(`refs/tags/${tag.name}`);
    setRefLabel(tag.name);
    setDrawerOpen(false);
  }

  function handleSelectWorktree(worktree: GitWorktree) {
    setWorktreePath(worktree.path);
    setWorktreeLabel(worktree.branch ?? basenameOf(worktree.path));
    setDrawerOpen(false);
  }

  function clearWorktree() {
    setWorktreePath(null);
    setWorktreeLabel(null);
  }

  function handleSelectStash(stash: GitStash) {
    setSelectedCommit({ hash: stash.hash, shortHash: stash.shortHash });
    setDrawerOpen(false);
  }

  function handleSelectDiscoveredRepo(repo: DiscoveredRepo) {
    if (repo.relativePath === overview?.activeRepoRelativePath) return;
    setSelectedRepoPath(repo.path);
    setSelectedCommit(null);
    setWorktreePath(null);
    setWorktreeLabel(null);
    setScope("all");
    setRefFilter(null);
    setRefLabel(null);
  }

  function handleLoadMore() {
    if (!overview) return;
    const currentLimit =
      limitOverride ??
      Math.max(overview.commits.length, settingsValues.defaultCommitLimit);
    setLimitOverride(Math.min(MAX_CLIENT_LIMIT, currentLimit + LOAD_MORE_STEP));
  }

  const wide = panelWidth > WIDE_BREAKPOINT;
  const inspectorWidth = Math.max(
    300,
    Math.min(430, Math.round(panelWidth * 0.42)),
  );

  const repoTitle =
    overview?.repoName ??
    workspaceName ??
    (targetDirectory ? basenameOf(targetDirectory) : null) ??
    t("header.repository");
  const repoDirectory = overview?.repoRoot ?? workspaceDirectory;
  const isDetached = overview?.isDetachedHead ?? false;
  const branchLabelText = overview?.isGitRepo
    ? isDetached
      ? t("header.detachedHead")
      : overview.currentBranch || t("header.noBranch")
    : workspaceBranch || t("header.noBranch");
  const discoveredRepos = overview?.discoveredRepos ?? [];
  const activeRepoRelativePath = overview?.activeRepoRelativePath ?? null;

  const renderGraphArea = (): ReactNode => {
    if (overviewQuery.isLoading && !overview) {
      return (
        <View style={styles.centerBox}>
          <ActivityIndicator size="small" color={theme.colors.foregroundMuted} />
          <Text
            selectable={false}
            style={[styles.centerText, { color: theme.colors.foregroundMuted }]}
          >
            {t("graph.loading")}
          </Text>
        </View>
      );
    }
    if (overviewQuery.isError && !overview) {
      return (
        <EmptyState
          theme={theme}
          icon="AlertTriangle"
          title={t("graph.errorTitle")}
          hint={errorMessageOf(overviewQuery.error, t("graph.errorTitle"))}
          actionLabel={t("graph.retry")}
          onAction={() => {
            void overviewQuery.refetch();
          }}
          busy={overviewQuery.isFetching}
        />
      );
    }
    if (!overview) {
      return (
        <View style={styles.centerBox}>
          <ActivityIndicator size="small" color={theme.colors.foregroundMuted} />
          <Text
            selectable={false}
            style={[styles.centerText, { color: theme.colors.foregroundMuted }]}
          >
            {t("graph.loading")}
          </Text>
        </View>
      );
    }
    if (!overview.isGitRepo) {
      return (
        <EmptyState
          theme={theme}
          icon="GitGraph"
          title={t("graph.notRepoTitle")}
          hint={t("graph.notRepoHint")}
          actionLabel={t("graph.retry")}
          onAction={() => {
            setRefreshNonce((value) => value + 1);
          }}
          busy={overviewQuery.isFetching}
        />
      );
    }
    if (overview.error && commits.length === 0) {
      return (
        <EmptyState
          theme={theme}
          icon="AlertTriangle"
          title={t("graph.errorTitle")}
          hint={overview.error}
          actionLabel={t("graph.retry")}
          onAction={() => {
            setRefreshNonce((value) => value + 1);
          }}
          busy={overviewQuery.isFetching}
        />
      );
    }
    if (commits.length === 0) {
      if (debouncedSearch.length > 0 || scope === "ref") {
        return (
          <EmptyState
            theme={theme}
            icon="Search"
            title={t("graph.noResultsTitle")}
            hint={t("graph.noResultsHint")}
            actionLabel={
              debouncedSearch.length > 0 ? t("search.clear") : t("filter.all")
            }
            onAction={() => {
              if (debouncedSearch.length > 0) {
                clearSearch(false);
              } else {
                selectAll();
              }
            }}
          />
        );
      }
      return (
        <EmptyState
          theme={theme}
          icon="GitGraph"
          title={t("graph.emptyTitle")}
          hint={t("graph.emptyHint")}
        />
      );
    }

    return (
      <ScrollView
        style={styles.listScroll}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
      >
        {commits.map((commit, index) => {
          const icon = rowIcons[index];
          if (!icon) return null;
          return (
            <CommitRow
              key={commit.hash}
              commit={commit}
              svgIcon={icon}
              graphWidth={graphWidth}
              squareSize={graphSquareSize}
              selected={selectedCommit?.hash === commit.hash}
              theme={theme}
              t={t}
              refSets={refSets}
              onPress={() =>
                setSelectedCommit({
                  hash: commit.hash,
                  shortHash: commit.shortHash,
                })
              }
            />
          );
        })}
        {overview.hasMore ? (
          <View style={styles.loadMoreRow}>
            <ActionButton
              theme={theme}
              label={
                overviewQuery.isFetching
                  ? t("graph.loadingMore")
                  : t("graph.loadMore")
              }
              onPress={handleLoadMore}
              busy={overviewQuery.isFetching}
            />
          </View>
        ) : null}
      </ScrollView>
    );
  };

  return (
    <View
      style={[styles.panelRoot, { backgroundColor: theme.colors.surface0 }]}
      onLayout={(event) => {
        setPanelWidth(Math.round(event.nativeEvent.layout.width));
      }}
    >
      <View
        style={[
          styles.header,
          {
            backgroundColor: theme.colors.surface1,
            borderBottomColor: theme.colors.border,
            paddingHorizontal: layout.compact ? 8 : 10,
          },
        ]}
      >
        <View style={styles.headerInfo}>
          <Text
            selectable={false}
            numberOfLines={1}
            style={[styles.repoName, { color: theme.colors.foreground }]}
          >
            {repoTitle}
          </Text>
          <View style={styles.headerBadges}>
            {discoveredRepos.length > 0 ? (
              <View
                style={[
                  styles.repoBadge,
                  {
                    backgroundColor: theme.colors.surface0,
                    borderColor: theme.colors.accent,
                  },
                ]}
                accessible
                accessibilityLabel={t("repo.nestedHint", {
                  name: activeRepoRelativePath ?? repoTitle,
                })}
              >
                <FixedIcon
                  name="FolderGit2"
                  size={11}
                  color={theme.colors.accent}
                />
                <Text
                  selectable={false}
                  numberOfLines={1}
                  style={[styles.repoBadgeText, { color: theme.colors.accent }]}
                >
                  {activeRepoRelativePath ?? repoTitle}
                </Text>
              </View>
            ) : null}
            <View
              style={[
                styles.branchPill,
                {
                  backgroundColor: theme.colors.surface0,
                  borderColor: isDetached
                    ? theme.colors.statusWarning
                    : theme.colors.border,
                },
              ]}
              accessible
              accessibilityLabel={t("header.branchA11y")}
            >
              <FixedIcon
                name="GitBranch"
                size={11}
                color={
                  isDetached
                    ? theme.colors.statusWarning
                    : theme.colors.statusSuccess
                }
              />
              <Text
                selectable={false}
                numberOfLines={1}
                style={[styles.branchPillText, { color: theme.colors.foreground }]}
              >
                {branchLabelText}
              </Text>
            </View>
            <WorkingTreeBadge
              workingTree={overview?.isGitRepo ? overview.workingTree : null}
              theme={theme}
              t={t}
            />
          </View>
        </View>
        <View style={styles.headerActions}>
          <HeaderIconButton
            theme={theme}
            icon="FolderGit2"
            label={t("header.toggleTree")}
            active={drawerOpen}
            onPress={() => setDrawerOpen((value) => !value)}
          />
          <HeaderIconButton
            theme={theme}
            icon="Search"
            label={t("header.toggleSearch")}
            active={searchOpen}
            onPress={() => {
              if (searchOpen) {
                clearSearch(true);
              } else {
                setSearchOpen(true);
              }
            }}
          />
          <HeaderIconButton
            theme={theme}
            icon="RefreshCw"
            label={t("header.refresh")}
            busy={overviewQuery.isFetching}
            onPress={() => setRefreshNonce((value) => value + 1)}
          />
          <HeaderIconButton
            theme={theme}
            icon="SlidersHorizontal"
            label={t("header.openSettings")}
            onPress={() => onOpenSettings?.()}
          />
        </View>
      </View>

      {discoveredRepos.length > 1 ? (
        <View
          style={[
            styles.repoBar,
            {
              backgroundColor: theme.colors.surface0,
              borderBottomColor: theme.colors.border,
            },
          ]}
        >
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.repoBarContent}
            accessibilityLabel={t("repo.selectorLabel")}
          >
            {discoveredRepos.map((repo) => {
              const active = repo.relativePath === activeRepoRelativePath;
              return (
                <Pressable
                  key={repo.path}
                  accessibilityRole="button"
                  accessibilityLabel={t("repo.chipA11y", {
                    name: repo.relativePath,
                  })}
                  accessibilityState={{ selected: active }}
                  onPress={() => handleSelectDiscoveredRepo(repo)}
                  style={({ pressed }) => [
                    styles.repoChip,
                    {
                      backgroundColor:
                        active || pressed
                          ? theme.colors.surface2
                          : theme.colors.surface1,
                      borderColor: active
                        ? theme.colors.accent
                        : theme.colors.border,
                    },
                  ]}
                >
                  <FixedIcon
                    name="FolderGit2"
                    size={11}
                    color={
                      active
                        ? theme.colors.accent
                        : theme.colors.foregroundMuted
                    }
                  />
                  <Text
                    selectable={false}
                    numberOfLines={1}
                    style={[
                      styles.repoChipText,
                      {
                        color: active
                          ? theme.colors.foreground
                          : theme.colors.foregroundMuted,
                        fontWeight: active ? "700" : "500",
                      },
                    ]}
                  >
                    {repo.relativePath}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      <View
        style={[
          styles.filterBar,
          {
            backgroundColor: theme.colors.surface0,
            borderBottomColor: theme.colors.border,
          },
        ]}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.filterRow}
          style={styles.filterScroll}
        >
          <FilterPill
            theme={theme}
            label={t("filter.all")}
            accessibilityLabel={t("filter.allA11y")}
            active={scope === "all"}
            onPress={selectAll}
          />
          <FilterPill
            theme={theme}
            label={t("filter.head")}
            accessibilityLabel={t("filter.headA11y")}
            active={scope === "head"}
            onPress={selectHead}
          />
          {scope === "ref" && refFilter ? (
            <FilterPill
              theme={theme}
              label={refLabel ?? refFilter}
              accessibilityLabel={refLabel ?? refFilter}
              active
              onPress={clearRefFilter}
              trailing={
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("filter.clear")}
                  hitSlop={8}
                  onPress={clearRefFilter}
                  style={styles.chipClear}
                >
                  <FixedIcon
                    name="X"
                    size={11}
                    color={theme.colors.foreground}
                  />
                </Pressable>
              }
            />
          ) : null}
          {worktreePath ? (
            <FilterPill
              theme={theme}
              label={t("filter.worktreeChip", {
                name: worktreeLabel ?? basenameOf(worktreePath),
              })}
              accessibilityLabel={t("filter.worktreeChip", {
                name: worktreeLabel ?? basenameOf(worktreePath),
              })}
              active
              onPress={clearWorktree}
              trailing={
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("filter.clear")}
                  hitSlop={8}
                  onPress={clearWorktree}
                  style={styles.chipClear}
                >
                  <FixedIcon
                    name="X"
                    size={11}
                    color={theme.colors.foreground}
                  />
                </Pressable>
              }
            />
          ) : null}
        </ScrollView>
        <HeaderIconButton
          theme={theme}
          icon="FolderGit2"
          label={t("filter.refsToggle")}
          active={drawerOpen}
          onPress={() => setDrawerOpen((value) => !value)}
        />
      </View>

      {searchOpen ? (
        <View
          style={[
            styles.searchBar,
            {
              borderBottomColor: theme.colors.border,
              backgroundColor: theme.colors.surface0,
              paddingHorizontal: layout.compact ? 8 : 10,
            },
          ]}
        >
          <View
            style={[
              styles.searchInputWrap,
              {
                backgroundColor: theme.colors.surface1,
                borderColor: theme.colors.border,
              },
            ]}
          >
            <FixedIcon
              name="Search"
              size={13}
              color={theme.colors.foregroundMuted}
            />
            <TextInput
              ref={searchInputRef}
              defaultValue=""
              onChangeText={(next) => setSearchText(next)}
              onSubmitEditing={() => setDebouncedSearch(searchText.trim())}
              placeholder={t("search.placeholder")}
              placeholderTextColor={theme.colors.foregroundMuted}
              accessibilityLabel={t("search.label")}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              style={[styles.searchInput, { color: theme.colors.foreground }]}
            />
            {searchText.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("search.clear")}
                hitSlop={8}
                onPress={() => clearSearch(false)}
                style={styles.searchClearButton}
              >
                <FixedIcon
                  name="X"
                  size={12}
                  color={theme.colors.foregroundMuted}
                />
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {drawerOpen && overview?.isGitRepo ? (
        <RefsDrawer
          overview={overview}
          theme={theme}
          t={t}
          selectedRef={scope === "ref" ? refFilter : null}
          selectedWorktreePath={worktreePath}
          selectedCommitHash={selectedCommit?.hash ?? null}
          onSelectBranch={handleSelectBranch}
          onSelectWorktree={handleSelectWorktree}
          onSelectTag={handleSelectTag}
          onSelectStash={handleSelectStash}
        />
      ) : null}

      <View style={[styles.body, wide ? styles.bodyRow : styles.bodyColumn]}>
        <View style={styles.listPane}>{renderGraphArea()}</View>
        {selectedCommit ? (
          <View
            style={
              wide
                ? {
                    width: inspectorWidth,
                    flexShrink: 0,
                    borderLeftWidth: StyleSheet.hairlineWidth,
                    borderLeftColor: theme.colors.border,
                  }
                : {
                    flex: 1,
                    minHeight: 0,
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: theme.colors.border,
                  }
            }
          >
            <CommitInspector
              key={`${selectedCommit.hash}:${repoDirectory ?? ""}`}
              theme={theme}
              t={t}
              hostId={host.id}
              workspaceId={workspaceId}
              directory={repoDirectory}
              commitHash={selectedCommit.hash}
              refreshTick={refreshNonce}
              refSets={refSets}
              onClose={() => setSelectedCommit(null)}
              onSelectParent={(parentHash) =>
                setSelectedCommit({
                  hash: parentHash,
                  shortHash: parentHash.slice(0, 7),
                })
              }
            />
          </View>
        ) : null}
      </View>
    </View>
  );
}

export function GitTreePanel(
  props: PluginWorkspacePanelProps & { onOpenSettings?: () => void },
) {
  const { t } = useTranslation(messages);
  return (
    <GitTreeErrorBoundary
      theme={props.theme}
      labels={{
        title: t("errorBoundary.title"),
        copy: t("errorBoundary.copy"),
        retry: t("errorBoundary.retry"),
      }}
    >
      <GitTreePanelInner {...props} />
    </GitTreeErrorBoundary>
  );
}

export function createGitTreePanel(openSettings: () => void) {
  return function GitTreeWorkspacePanel(props: PluginWorkspacePanelProps) {
    return <GitTreePanel {...props} onOpenSettings={openSettings} />;
  };
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  panelRoot: {
    flex: 1,
    minHeight: 0,
  },
  iconFixed: {
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingTop: 8,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerInfo: {
    flex: 1,
    minWidth: 0,
    gap: 5,
  },
  repoName: {
    fontSize: 13,
    fontWeight: "700",
  },
  headerBadges: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
  },
  branchPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
    maxWidth: 180,
  },
  branchPillText: {
    fontSize: 11,
    fontWeight: "600",
    flexShrink: 1,
  },
  repoBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
    maxWidth: 200,
  },
  repoBadgeText: {
    fontSize: 11,
    fontWeight: "700",
    flexShrink: 1,
  },
  repoBar: {
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  repoBarContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
  },
  repoChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
    maxWidth: 220,
    flexShrink: 0,
  },
  repoChipText: {
    fontSize: 11,
    fontWeight: "600",
    flexShrink: 1,
  },
  treeBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 3,
    minHeight: 20,
  },
  treeBadgeText: {
    fontSize: 11,
    fontWeight: "700",
    fontFamily: MONO_FONT,
  },
  cleanDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    flexShrink: 0,
  },
  headerButton: {
    width: 28,
    height: 28,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  filterBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  filterScroll: {
    flex: 1,
    minWidth: 0,
  },
  filterRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingRight: 4,
  },
  filterPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
    maxWidth: 220,
    flexShrink: 0,
  },
  filterPillText: {
    fontSize: 11,
    fontWeight: "600",
    flexShrink: 1,
  },
  chipClear: {
    alignItems: "center",
    justifyContent: "center",
    paddingLeft: 2,
    flexShrink: 0,
  },
  searchBar: {
    paddingTop: 6,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  searchInputWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    paddingVertical: 2,
    paddingHorizontal: 0,
  },
  searchClearButton: {
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  drawer: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    maxHeight: 280,
  },
  drawerTabs: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingTop: 7,
    paddingBottom: 5,
  },
  drawerTab: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    flexShrink: 0,
  },
  drawerTabText: {
    fontSize: 11,
    fontWeight: "600",
  },
  drawerTabCount: {
    fontSize: 10,
    fontWeight: "600",
  },
  drawerScroll: {
    maxHeight: 210,
  },
  drawerContent: {
    paddingHorizontal: 6,
    paddingBottom: 8,
  },
  drawerEmpty: {
    fontSize: 11,
    paddingHorizontal: 8,
    paddingVertical: 8,
  },
  treeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    paddingRight: 8,
    paddingVertical: 5,
    minHeight: 26,
  },
  treeToggle: {
    alignItems: "center",
    justifyContent: "center",
    width: 14,
    height: 18,
    flexShrink: 0,
  },
  treeToggleSpacer: {
    width: 14,
    height: 18,
    flexShrink: 0,
  },
  treeBranchMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  treeRowText: {
    fontSize: 12,
    flexShrink: 1,
  },
  trackBadge: {
    fontSize: 10,
    fontWeight: "700",
    fontFamily: MONO_FONT,
    flexShrink: 0,
  },
  tagHash: {
    fontSize: 10,
    fontFamily: MONO_FONT,
    flexShrink: 0,
  },
  worktreeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    marginHorizontal: 2,
    marginVertical: 1,
  },
  worktreeText: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  worktreeTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  worktreeBranch: {
    fontSize: 12,
    fontWeight: "600",
    flexShrink: 1,
  },
  worktreePath: {
    fontSize: 10,
    fontFamily: MONO_FONT,
  },
  stashRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    marginHorizontal: 2,
    marginVertical: 1,
  },
  stashText: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  stashMessage: {
    fontSize: 12,
    fontWeight: "500",
  },
  stashMeta: {
    fontSize: 10,
    fontFamily: MONO_FONT,
  },
  body: {
    flex: 1,
    minHeight: 0,
    minWidth: 0,
  },
  bodyRow: {
    flexDirection: "row",
  },
  bodyColumn: {
    flexDirection: "column",
  },
  listPane: {
    flex: 1,
    minHeight: 0,
    minWidth: 0,
  },
  listScroll: {
    flex: 1,
  },
  listContent: {
    paddingBottom: 12,
  },
  commitRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingRight: 10,
  },
  commitText: {
    flex: 1,
    minWidth: 0,
    justifyContent: "center",
    gap: 3,
  },
  commitLineOne: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    minWidth: 0,
  },
  commitLineTwo: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minWidth: 0,
  },
  commitSubject: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    fontWeight: "500",
  },
  commitHash: {
    fontSize: 10,
    fontFamily: MONO_FONT,
    flexShrink: 0,
  },
  commitMeta: {
    fontSize: 10,
    flexShrink: 1,
  },
  refBadge: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    flexShrink: 0,
    maxWidth: 110,
  },
  refBadgeText: {
    fontSize: 10,
    fontWeight: "700",
  },
  moreBadgeText: {
    fontSize: 10,
    fontWeight: "600",
    flexShrink: 0,
  },
  centerBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    padding: 20,
  },
  centerText: {
    fontSize: 12,
  },
  emptyState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    padding: 22,
  },
  emptyIcon: {
    width: 46,
    height: 46,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 2,
  },
  emptyTitle: {
    fontSize: 14,
    fontWeight: "700",
    textAlign: "center",
  },
  emptyHint: {
    fontSize: 12,
    lineHeight: 17,
    textAlign: "center",
    maxWidth: 380,
  },
  actionButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  actionButtonText: {
    fontSize: 12,
    fontWeight: "600",
  },
  loadMoreRow: {
    alignItems: "center",
    paddingVertical: 10,
  },
  inspector: {
    flex: 1,
    minHeight: 0,
    minWidth: 0,
  },
  inspectorHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  inspectorTitleBlock: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "baseline",
    gap: 6,
  },
  inspectorTitle: {
    fontSize: 12,
    fontWeight: "700",
  },
  inspectorSubtitle: {
    fontSize: 11,
    fontFamily: MONO_FONT,
    flexShrink: 1,
  },
  inspectorClose: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  inspectorCenter: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    padding: 20,
  },
  inspectorScroll: {
    flex: 1,
  },
  inspectorContent: {
    padding: 12,
    gap: 9,
    paddingBottom: 24,
  },
  detailSubject: {
    fontSize: 14,
    fontWeight: "700",
  },
  detailBody: {
    fontSize: 12,
    lineHeight: 18,
  },
  detailBadges: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 4,
  },
  detailHashRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
  },
  detailHash: {
    fontSize: 11,
    fontFamily: MONO_FONT,
    flexShrink: 1,
  },
  copyButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 4,
    flexShrink: 0,
  },
  copyButtonText: {
    fontSize: 11,
    fontWeight: "600",
  },
  detailParentsRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 5,
  },
  detailLabel: {
    fontSize: 11,
    fontWeight: "600",
  },
  detailParentRoot: {
    fontSize: 11,
  },
  parentChip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  parentChipText: {
    fontSize: 11,
    fontFamily: MONO_FONT,
    fontWeight: "600",
  },
  detailAuthorBlock: {
    gap: 2,
  },
  detailAuthor: {
    fontSize: 12,
    fontWeight: "600",
  },
  detailTimestamp: {
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
  detailStatsRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  detailStatText: {
    fontSize: 11,
    fontWeight: "600",
  },
  detailStatSeparator: {
    fontSize: 11,
  },
  filesHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 2,
  },
  filesTitle: {
    fontSize: 12,
    fontWeight: "700",
  },
  noFilesText: {
    fontSize: 12,
  },
  fileBlock: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    overflow: "hidden",
  },
  fileRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 8,
    paddingVertical: 7,
  },
  statusBadge: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  statusBadgeText: {
    fontSize: 10,
    fontWeight: "700",
    fontFamily: MONO_FONT,
  },
  filePath: {
    flex: 1,
    minWidth: 0,
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
  fileStats: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    flexShrink: 0,
  },
  fileStatText: {
    fontSize: 10,
    fontWeight: "700",
    fontFamily: MONO_FONT,
  },
  diffBox: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  diffNoticeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    padding: 9,
  },
  diffNoticeText: {
    fontSize: 11,
    lineHeight: 16,
  },
  diffErrorBox: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    padding: 9,
  },
  diffScrollContent: {
    paddingVertical: 8,
    paddingHorizontal: 8,
  },
  diffLines: {
    minWidth: 0,
  },
  diffLine: {
    fontSize: 11,
    lineHeight: 16,
    fontFamily: MONO_FONT,
  },
  diffLineStrong: {
    fontWeight: "700",
  },
  diffLineFile: {
    fontWeight: "700",
  },
  diffTruncatedRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 9,
    paddingVertical: 7,
  },
  errorBoundaryScroll: {
    flex: 1,
  },
  errorBoundaryContent: {
    padding: 16,
    gap: 10,
  },
  errorBoundaryTitle: {
    fontSize: 15,
    fontWeight: "700",
  },
  errorBoundaryMessage: {
    fontSize: 12,
    fontFamily: MONO_FONT,
  },
  errorBoundaryLabel: {
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
  },
  errorBoundaryStack: {
    fontSize: 11,
    lineHeight: 16,
    fontFamily: MONO_FONT,
  },
  errorBoundaryButtons: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 4,
  },
  errorBoundaryButton: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  errorBoundaryButtonText: {
    fontSize: 12,
    fontWeight: "600",
  },
  errorTitle: {
    fontSize: 13,
    fontWeight: "700",
  },
  errorMessage: {
    fontSize: 12,
    lineHeight: 17,
    textAlign: "center",
  },
});

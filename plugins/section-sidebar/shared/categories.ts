import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { SidebarSortModeSchema } from "./sorting";

export const EXPLICIT_UNASSIGNED = "__unassigned__";
export const UNASSIGNED_SECTION_ID = "__other__";

export const SECTION_COLOR_OPTIONS = [
  { key: "blue", hex: "#3b82f6" },
  { key: "emerald", hex: "#10b981" },
  { key: "amber", hex: "#f59e0b" },
  { key: "violet", hex: "#8b5cf6" },
  { key: "rose", hex: "#f43f5e" },
  { key: "cyan", hex: "#06b6d4" },
  { key: "slate", hex: "#64748b" },
] as const;

export const SectionColorSchema = z.enum([
  "blue",
  "emerald",
  "amber",
  "violet",
  "rose",
  "cyan",
  "slate",
]);
export type SectionColorKey = z.infer<typeof SectionColorSchema>;

export const SECTION_ICON_OPTIONS = [
  "Briefcase",
  "User",
  "Folder",
  "Rocket",
  "Code",
  "Building2",
  "Sparkles",
  "FlaskConical",
  "Globe",
  "Layers",
] as const;

export const SectionIconSchema = z.enum(SECTION_ICON_OPTIONS);
export type SectionIconName = z.infer<typeof SectionIconSchema>;

export const PROJECT_ICON_OPTIONS = [
  "Folder",
  "Code",
  "Briefcase",
  "Rocket",
  "Globe",
  "Cpu",
  "Keyboard",
  "Bot",
  "Sparkles",
  "Layers",
  "Database",
  "Terminal",
  "Palette",
  "Music",
  "Mail",
  "BookOpen",
  "Gamepad2",
  "Smartphone",
  "Wrench",
  "Shield",
] as const;

export const ProjectCustomIconSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("preset"),
    icon: z.string().min(1),
    color: SectionColorSchema.default("blue"),
  }),
  z.object({
    kind: z.literal("emoji"),
    emoji: z.string().min(1).max(16),
  }),
  z.object({
    kind: z.literal("image"),
    revision: z.string().min(1),
  }),
]);
export type ProjectCustomIcon = z.infer<typeof ProjectCustomIconSchema>;

export const CategorySectionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  icon: SectionIconSchema.default("Folder"),
  color: SectionColorSchema.default("blue"),
});
export type CategorySection = z.infer<typeof CategorySectionSchema>;

export const AutoRuleSchema = z.object({
  id: z.string().min(1),
  pathPrefix: z.string().min(1),
  sectionId: z.string().min(1),
});
export type AutoRule = z.infer<typeof AutoRuleSchema>;

export const DEFAULT_SECTIONS: CategorySection[] = [
  { id: "work", name: "Work", icon: "Briefcase", color: "blue" },
  { id: "personal", name: "Personal", icon: "User", color: "emerald" },
];

export const CategorySettingsSchema = z.object({
  sections: z.array(CategorySectionSchema).default(DEFAULT_SECTIONS),
  /** Maps project ref key (or legacy project id) to sectionId or EXPLICIT_UNASSIGNED. */
  projectAssignments: z.record(z.string(), z.string()).default({}),
  /** Maps sectionId (or UNASSIGNED_SECTION_ID) to an ordered list of project ref keys. */
  projectOrderBySection: z.record(z.string(), z.array(z.string())).default({}),
  /** Maps project ref key to an ordered list of workspace ref keys. */
  workspaceOrderByProject: z.record(z.string(), z.array(z.string())).default({}),
  /** Maps project ref key (or legacy project id) to a custom display icon. */
  projectIcons: z.record(z.string(), ProjectCustomIconSchema).default({}),
  /** Path-based auto-categorization is off by default. */
  autoCategorizeEnabled: z.boolean().default(false),
  autoRules: z.array(AutoRuleSchema).default([]),
  showEmptySections: z.boolean().default(true),
});

export type CategorySettingsValues = z.infer<typeof CategorySettingsSchema>;

export const DEFAULT_CATEGORY_SETTINGS: CategorySettingsValues = {
  sections: DEFAULT_SECTIONS,
  projectAssignments: {},
  projectOrderBySection: {},
  workspaceOrderByProject: {},
  projectIcons: {},
  autoCategorizeEnabled: false,
  autoRules: [],
  showEmptySections: true,
};

export const categorySettings = defineSettings({
  id: "categories",
  scope: "host",
  version: 1,
  schema: CategorySettingsSchema,
});

export const SidebarUiSettingsSchema = z.object({
  collapsedSectionIds: z.array(z.string()).default([]),
  collapsedProjectKeys: z.array(z.string()).default([]),
  collapsedParentWorkspaceKeys: z.array(z.string()).default([]),
  sortMode: SidebarSortModeSchema.default("custom"),
});

export type SidebarUiSettingsValues = z.infer<typeof SidebarUiSettingsSchema>;

export const sidebarUiSettings = defineSettings({
  id: "sidebar-ui",
  scope: "device",
  version: 1,
  schema: SidebarUiSettingsSchema,
});

export function getSectionColorHex(color: SectionColorKey | string): string {
  const found = SECTION_COLOR_OPTIONS.find((item) => item.key === color);
  return found ? found.hex : "#64748b";
}

export function resolveProjectCustomIcon(
  project: { refKey: string; id: string },
  settings: CategorySettingsValues,
): ProjectCustomIcon | null {
  return settings.projectIcons[project.refKey] ?? settings.projectIcons[project.id] ?? null;
}

export function extractFirstGraphemeOrEmoji(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "";
  }
  let first = "";
  try {
    const SegmenterCtor = (
      Intl as unknown as {
        Segmenter?: new (
          locale?: string,
          options?: { granularity: "grapheme" },
        ) => { segment(input: string): Iterable<{ segment: string }> };
      }
    ).Segmenter;
    if (SegmenterCtor) {
      const segmenter = new SegmenterCtor(undefined, { granularity: "grapheme" });
      for (const part of segmenter.segment(trimmed)) {
        first = part.segment;
        break;
      }
    }
  } catch {
    first = "";
  }
  if (!first) {
    first = Array.from(trimmed)[0] ?? "";
  }
  if (first.length <= 16) {
    return first;
  }
  let capped = "";
  for (const char of Array.from(first)) {
    if (capped.length + char.length > 16) {
      break;
    }
    capped += char;
  }
  return capped || first.slice(0, 16);
}

export function normalizePathForMatch(rawPath: string | null | undefined): string {
  if (typeof rawPath !== "string") {
    return "";
  }
  const unified = rawPath.trim().replace(/\\/g, "/");
  if (unified === "/" || unified === "~") {
    return unified;
  }
  return unified.replace(/\/+$/, "");
}

export const NO_PROJECT_KEY_PREFIX = "__no_project__:";

export function isNoProjectRefKey(key: string): boolean {
  return typeof key === "string" && key.startsWith(NO_PROJECT_KEY_PREFIX);
}

export interface WorkspaceProjectRefKeyInput {
  readonly project?: { readonly key?: string | null } | null;
  readonly projectId?: string | null;
  readonly hostId?: string | null;
  readonly projectRootPath?: string | null;
  readonly directory?: string | null;
  readonly id?: string | null;
}

export function getWorkspaceProjectRefKey(
  workspace: WorkspaceProjectRefKeyInput,
): string {
  if (workspace.project?.key) {
    return workspace.project.key;
  }
  if (workspace.projectId) {
    return JSON.stringify([workspace.hostId ?? "", workspace.projectId]);
  }
  return `${NO_PROJECT_KEY_PREFIX}${workspace.hostId ?? ""}`;
}

export interface WorkspaceProjectOrigin {
  readonly workspaceKey: string;
  readonly projectRefKey: string | null;
  readonly projectId: string | null;
  readonly projectDisplayName: string | null;
  readonly projectRootPath: string | null;
  readonly parentWorkspaceKey: string | null;
}

export interface EffectiveWorkspaceProject {
  readonly refKey: string;
  readonly id: string;
  readonly displayName: string;
  readonly rootPath: string;
  readonly inherited: boolean;
}

export interface WorkspaceProjectResolutionInput {
  readonly hostId?: string | null;
  readonly ref?: { readonly key?: string | null } | null;
  readonly project?: { readonly key?: string | null } | null;
  readonly projectId?: string | null;
  readonly projectDisplayName?: string | null;
  readonly projectRootPath?: string | null;
  readonly parentWorkspace?: { readonly key?: string | null } | null;
}

export interface NestableWorkspaceInput {
  readonly key: string;
  readonly parentWorkspaceKey: string | null;
  readonly isSubagentWorkspace: boolean;
}

export interface NestedWorkspacePartition {
  /** Keys of workspaces that should be rendered nested under a parent workspace (excluded from top-level project lists). */
  readonly nestedChildKeys: ReadonlySet<string>;
  /** Parent workspace key -> ordered child workspace keys (preserving input order). */
  readonly childKeysByParentKey: ReadonlyMap<string, readonly string[]>;
}

export function partitionNestedWorkspaces(
  workspaces: readonly NestableWorkspaceInput[],
): NestedWorkspacePartition {
  const byKey = new Map<string, NestableWorkspaceInput>();
  for (const workspace of workspaces) {
    byKey.set(workspace.key, workspace);
  }
  const visibleKeySet = new Set(byKey.keys());
  const nestedChildKeys = new Set<string>();
  const childKeysByParentKey = new Map<string, string[]>();

  for (const workspace of workspaces) {
    if (!workspace.isSubagentWorkspace) {
      continue;
    }
    const parentKey = workspace.parentWorkspaceKey;
    if (
      parentKey === null ||
      parentKey === workspace.key ||
      !visibleKeySet.has(parentKey)
    ) {
      continue;
    }

    const visited = new Set<string>([workspace.key]);
    let cursor: string | null = parentKey;
    let hasCycle = false;
    while (cursor !== null) {
      if (visited.has(cursor)) {
        hasCycle = true;
        break;
      }
      visited.add(cursor);
      cursor = byKey.get(cursor)?.parentWorkspaceKey ?? null;
    }
    if (hasCycle) {
      continue;
    }

    nestedChildKeys.add(workspace.key);
    const siblings = childKeysByParentKey.get(parentKey);
    if (siblings) {
      siblings.push(workspace.key);
    } else {
      childKeysByParentKey.set(parentKey, [workspace.key]);
    }
  }

  return { nestedChildKeys, childKeysByParentKey };
}

export function resolveEffectiveWorkspaceProject(
  workspace: WorkspaceProjectResolutionInput,
  originByWorkspaceKey?: ReadonlyMap<string, WorkspaceProjectOrigin>,
): EffectiveWorkspaceProject {
  if (workspace.project?.key) {
    return {
      refKey: workspace.project.key,
      id: workspace.projectId ?? "",
      displayName: workspace.projectDisplayName ?? "",
      rootPath: workspace.projectRootPath ?? "",
      inherited: false,
    };
  }
  if (workspace.projectId) {
    return {
      refKey: JSON.stringify([workspace.hostId ?? "", workspace.projectId]),
      id: workspace.projectId,
      displayName: workspace.projectDisplayName ?? "",
      rootPath: workspace.projectRootPath ?? "",
      inherited: false,
    };
  }

  const visited = new Set<string>([workspace.ref?.key ?? ""]);
  let parentKey = workspace.parentWorkspace?.key ?? null;
  for (
    let depth = 0;
    parentKey && originByWorkspaceKey && depth < 16;
    depth += 1
  ) {
    if (visited.has(parentKey)) {
      break;
    }
    visited.add(parentKey);
    const origin = originByWorkspaceKey.get(parentKey);
    if (!origin) {
      break;
    }
    if (origin.projectRefKey) {
      return {
        refKey: origin.projectRefKey,
        id: origin.projectId ?? "",
        displayName: origin.projectDisplayName ?? "",
        rootPath: origin.projectRootPath ?? "",
        inherited: true,
      };
    }
    if (origin.projectId) {
      return {
        refKey: JSON.stringify([workspace.hostId ?? "", origin.projectId]),
        id: origin.projectId,
        displayName: origin.projectDisplayName ?? "",
        rootPath: origin.projectRootPath ?? "",
        inherited: true,
      };
    }
    parentKey = origin.parentWorkspaceKey;
  }

  return {
    refKey: `${NO_PROJECT_KEY_PREFIX}${workspace.hostId ?? ""}`,
    id: "",
    displayName: "",
    rootPath: "",
    inherited: false,
  };
}

/**
 * Matches a project rootPath against a rule prefix.
 * Supports both absolute paths ("/Users/alice/Git") and tilde prefixes ("~/Git").
 */
export function matchesPathPrefix(projectPath: string, rulePrefix: string): boolean {
  const normalizedProject = normalizePathForMatch(projectPath);
  const normalizedRule = normalizePathForMatch(rulePrefix);
  if (!normalizedProject || !normalizedRule) {
    return false;
  }

  if (normalizedRule === "~") {
    return /^\/(Users|home)\/[^/]+(\/|$)/.test(normalizedProject);
  }

  if (normalizedRule.startsWith("~/")) {
    const tail = normalizedRule.slice(2);
    if (!tail) {
      return false;
    }
    const homeMatch = normalizedProject.match(/^\/(Users|home)\/[^/]+\/(.*)$/);
    if (!homeMatch) {
      return false;
    }
    const relativeProject = homeMatch[2];
    return relativeProject === tail || relativeProject.startsWith(`${tail}/`);
  }

  if (normalizedRule === "/") {
    return normalizedProject.startsWith("/");
  }

  return (
    normalizedProject === normalizedRule ||
    normalizedProject.startsWith(`${normalizedRule}/`)
  );
}

export interface ProjectSectionResolution {
  sectionId: string | null;
  source: "manual" | "auto" | "none";
  matchedRuleId?: string;
}

export function resolveProjectSection(
  project: {
    refKey: string;
    id?: string | null;
    rootPath?: string | null;
  },
  settings: CategorySettingsValues,
): ProjectSectionResolution {
  const validSectionIds = new Set(settings.sections.map((section) => section.id));

  const manualValue =
    settings.projectAssignments[project.refKey] ??
    (project.id ? settings.projectAssignments[project.id] : undefined);

  if (manualValue === EXPLICIT_UNASSIGNED) {
    return { sectionId: null, source: "manual" };
  }

  if (manualValue && validSectionIds.has(manualValue)) {
    return { sectionId: manualValue, source: "manual" };
  }

  if (
    project.rootPath &&
    settings.autoCategorizeEnabled &&
    settings.autoRules.length > 0
  ) {
    let bestRule: AutoRule | null = null;
    let bestLength = -1;

    for (const rule of settings.autoRules) {
      if (!validSectionIds.has(rule.sectionId)) {
        continue;
      }
      if (!matchesPathPrefix(project.rootPath, rule.pathPrefix)) {
        continue;
      }
      const ruleLen = normalizePathForMatch(rule.pathPrefix).length;
      if (ruleLen > bestLength) {
        bestLength = ruleLen;
        bestRule = rule;
      }
    }

    if (bestRule) {
      return {
        sectionId: bestRule.sectionId,
        source: "auto",
        matchedRuleId: bestRule.id,
      };
    }
  }

  return { sectionId: null, source: "none" };
}

export function extractParentDirectory(rootPath: string): string {
  const normalized = normalizePathForMatch(rootPath);
  const lastSlash = normalized.lastIndexOf("/");
  if (lastSlash <= 0) {
    return normalized || "/";
  }
  return normalized.slice(0, lastSlash);
}

export function formatShortPath(rootPath: string): string {
  const normalized = normalizePathForMatch(rootPath);
  return normalized.replace(/^\/(Users|home)\/[^/]+(?=\/|$)/, "~");
}

export interface BaseDirectoryGroupInput {
  readonly hostId: string;
  readonly parentDirectory: string;
  readonly count: number;
}

export function formatBaseDirectorySuggestion(parentDirectory: string): string {
  const short = formatShortPath(parentDirectory);
  if (!short) {
    return "";
  }
  return short.endsWith("/") ? short : `${short}/`;
}

export function deriveBaseDirectorySuggestionsFromGroups(
  groups: readonly BaseDirectoryGroupInput[],
  maxPerHost = 4,
): Map<string, string[]> {
  const countsByHost = new Map<string, Map<string, number>>();
  for (const group of groups) {
    if (!group.hostId) {
      continue;
    }
    const normalizedParent = normalizePathForMatch(group.parentDirectory);
    if (!normalizedParent || normalizedParent === "/") {
      continue;
    }
    let hostCounts = countsByHost.get(group.hostId);
    if (!hostCounts) {
      hostCounts = new Map<string, number>();
      countsByHost.set(group.hostId, hostCounts);
    }
    hostCounts.set(
      normalizedParent,
      (hostCounts.get(normalizedParent) ?? 0) + Math.max(1, group.count),
    );
  }

  const suggestionsByHost = new Map<string, string[]>();
  for (const [hostId, hostCounts] of countsByHost) {
    const sorted = Array.from(hostCounts.entries()).sort((a, b) => {
      if (b[1] !== a[1]) {
        return b[1] - a[1];
      }
      return formatShortPath(a[0]).localeCompare(formatShortPath(b[0]));
    });
    const suggestions: string[] = [];
    for (const [directory] of sorted) {
      const formatted = formatBaseDirectorySuggestion(directory);
      if (!formatted || suggestions.includes(formatted)) {
        continue;
      }
      suggestions.push(formatted);
      if (suggestions.length >= maxPerHost) {
        break;
      }
    }
    if (suggestions.length > 0) {
      suggestionsByHost.set(hostId, suggestions);
    }
  }
  return suggestionsByHost;
}

export function deriveBaseDirectorySuggestions(
  projects: readonly { readonly hostId: string; readonly rootPath: string }[],
  maxPerHost = 4,
): Map<string, string[]> {
  const countsByHost = new Map<string, Map<string, number>>();
  for (const project of projects) {
    if (!project.hostId || !project.rootPath) {
      continue;
    }
    const normalizedParent = normalizePathForMatch(
      extractParentDirectory(project.rootPath),
    );
    if (!normalizedParent || normalizedParent === "/") {
      continue;
    }
    let hostCounts = countsByHost.get(project.hostId);
    if (!hostCounts) {
      hostCounts = new Map<string, number>();
      countsByHost.set(project.hostId, hostCounts);
    }
    hostCounts.set(normalizedParent, (hostCounts.get(normalizedParent) ?? 0) + 1);
  }

  const groups: BaseDirectoryGroupInput[] = [];
  for (const [hostId, hostCounts] of countsByHost) {
    for (const [parentDirectory, count] of hostCounts) {
      groups.push({ hostId, parentDirectory, count });
    }
  }
  return deriveBaseDirectorySuggestionsFromGroups(groups, maxPerHost);
}

export function createUniqueId(prefix: string, name: string, existingIds: readonly string[]): string {
  const existing = new Set(existingIds);
  const asciiSlug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  const base = asciiSlug || `${prefix}-${Date.now().toString(36)}`;
  if (!existing.has(base)) {
    return base;
  }
  let suffix = 2;
  while (existing.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

export function applySavedOrder<T extends { readonly key: string }>(
  items: readonly T[],
  savedOrder?: readonly string[],
  unrankedPlacement: "start" | "end" = "start",
): readonly T[] {
  if (!savedOrder || savedOrder.length === 0 || items.length <= 1) {
    return items;
  }
  const rank = new Map<string, number>();
  for (let i = 0; i < savedOrder.length; i += 1) {
    rank.set(savedOrder[i], i);
  }
  const unranked: T[] = [];
  const ranked: T[] = [];
  for (const item of items) {
    if (rank.has(item.key)) {
      ranked.push(item);
    } else {
      unranked.push(item);
    }
  }
  ranked.sort((a, b) => (rank.get(a.key) ?? 0) - (rank.get(b.key) ?? 0));
  return unrankedPlacement === "start" ? [...unranked, ...ranked] : [...ranked, ...unranked];
}

export function applySavedWorkspaceOrder<T extends { readonly key: string }>(
  items: readonly T[],
  savedOrder?: readonly string[],
): readonly T[] {
  return applySavedOrder(items, savedOrder, "start");
}

export function insertKeyRelative(
  targetKeys: readonly string[],
  movingKey: string,
  targetKey: string | null,
  position: "before" | "after",
): string[] {
  const withoutMoving = targetKeys.filter((key) => key !== movingKey);
  if (!targetKey) {
    return position === "before"
      ? [movingKey, ...withoutMoving]
      : [...withoutMoving, movingKey];
  }
  const targetIndex = withoutMoving.indexOf(targetKey);
  if (targetIndex < 0) {
    return [...withoutMoving, movingKey];
  }
  const insertAt = position === "before" ? targetIndex : targetIndex + 1;
  const next = [...withoutMoving];
  next.splice(insertAt, 0, movingKey);
  return next;
}

export function reorderKeys(
  currentKeys: readonly string[],
  fromKey: string,
  toKey: string,
  position: "before" | "after",
): string[] {
  if (fromKey === toKey) {
    return [...currentKeys];
  }
  const fromIndex = currentKeys.indexOf(fromKey);
  const toIndex = currentKeys.indexOf(toKey);
  if (fromIndex < 0 || toIndex < 0) {
    return [...currentKeys];
  }
  const next = [...currentKeys];
  next.splice(fromIndex, 1);
  const adjustedTargetIndex = next.indexOf(toKey);
  if (adjustedTargetIndex < 0) {
    return [...currentKeys];
  }
  const insertAt =
    position === "before" ? adjustedTargetIndex : adjustedTargetIndex + 1;
  next.splice(insertAt, 0, fromKey);
  return next;
}

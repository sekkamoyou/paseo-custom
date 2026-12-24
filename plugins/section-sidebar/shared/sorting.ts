import { z } from "zod";
import { isHostOnline } from "./active-sessions";

export const SIDEBAR_SORT_MODES = [
  "custom",
  "attention",
  "recent",
  "oldest",
  "name_asc",
  "name_desc",
] as const;

export const SidebarSortModeSchema = z.enum(SIDEBAR_SORT_MODES);
export type SidebarSortMode = z.infer<typeof SidebarSortModeSchema>;

export const DEFAULT_SIDEBAR_SORT_MODE: SidebarSortMode = "custom";

export const WORKSPACE_ATTENTION_PRIORITY: Record<string, number> = {
  needs_input: 0,
  failed: 1,
  attention: 2,
  running: 3,
  waiting: 4,
  done: 5,
};

export interface ProjectSortMeta {
  readonly displayName: string;
  readonly latestActivityAt: string | null;
  readonly attentionPriority: number;
}

export interface WorkspaceSortInput {
  readonly hostId: string;
  readonly indicator: string;
  readonly pinnedAt: string | null;
  readonly lastPromptAt: string | null;
  readonly createdAt: string | null;
  readonly title: string | null;
  readonly name: string;
}

export interface AgentSortInput {
  readonly status: string;
  readonly provider: string;
  readonly title: string | null;
  readonly lastActivityAt: string | null;
  readonly requiresAttention: boolean;
}

const CUSTOM_WORKSPACE_INDICATOR_PRIORITY: Record<string, number> = {
  needs_input: 0,
  failed: 1,
  running: 2,
  attention: 3,
  waiting: 4,
  done: 5,
};

const AGENT_STATUS_PRIORITY: Record<string, number> = {
  running: 0,
  initializing: 1,
  error: 2,
  idle: 3,
  closed: 4,
};

export function naturalCompareText(a: string, b: string): number {
  return a.localeCompare(b, undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function compareTimestampsDesc(
  a: string | null | undefined,
  b: string | null | undefined,
): number {
  const aTime = a ?? "";
  const bTime = b ?? "";
  if (aTime === bTime) {
    return 0;
  }
  if (!aTime) {
    return 1;
  }
  if (!bTime) {
    return -1;
  }
  return bTime.localeCompare(aTime);
}

function compareTimestampsAsc(
  a: string | null | undefined,
  b: string | null | undefined,
): number {
  const aTime = a ?? "";
  const bTime = b ?? "";
  if (aTime === bTime) {
    return 0;
  }
  if (!aTime) {
    return 1;
  }
  if (!bTime) {
    return -1;
  }
  return aTime.localeCompare(bTime);
}

function comparePinnedFirst(
  a: WorkspaceSortInput,
  b: WorkspaceSortInput,
): number {
  if (Boolean(a.pinnedAt) !== Boolean(b.pinnedAt)) {
    return a.pinnedAt ? -1 : 1;
  }
  return 0;
}

function compareWorkspaceTitle(a: WorkspaceSortInput, b: WorkspaceSortInput): number {
  return naturalCompareText(a.title ?? a.name, b.title ?? b.name);
}

export function compareWorkspacesByMode(
  a: WorkspaceSortInput,
  b: WorkspaceSortInput,
  mode: SidebarSortMode,
  onlineHostIds: ReadonlySet<string>,
  totalHostCount: number,
): number {
  if (mode === "custom") {
    const pinnedDiff = comparePinnedFirst(a, b);
    if (pinnedDiff !== 0) {
      return pinnedDiff;
    }
    const priorityDiff =
      (CUSTOM_WORKSPACE_INDICATOR_PRIORITY[a.indicator] ?? 5) -
      (CUSTOM_WORKSPACE_INDICATOR_PRIORITY[b.indicator] ?? 5);
    if (priorityDiff !== 0) {
      return priorityDiff;
    }
    const timeDiff = compareTimestampsDesc(
      a.lastPromptAt ?? a.createdAt,
      b.lastPromptAt ?? b.createdAt,
    );
    if (timeDiff !== 0) {
      return timeDiff;
    }
    return (a.title ?? a.name).localeCompare(b.title ?? b.name);
  }

  if (mode === "attention") {
    const aPriority = isHostOnline(a.hostId, onlineHostIds, totalHostCount)
      ? WORKSPACE_ATTENTION_PRIORITY[a.indicator] ?? 6
      : 5;
    const bPriority = isHostOnline(b.hostId, onlineHostIds, totalHostCount)
      ? WORKSPACE_ATTENTION_PRIORITY[b.indicator] ?? 6
      : 5;
    const priorityDiff = aPriority - bPriority;
    if (priorityDiff !== 0) {
      return priorityDiff;
    }
    const pinnedDiff = comparePinnedFirst(a, b);
    if (pinnedDiff !== 0) {
      return pinnedDiff;
    }
    const timeDiff = compareTimestampsDesc(
      a.lastPromptAt ?? a.createdAt,
      b.lastPromptAt ?? b.createdAt,
    );
    if (timeDiff !== 0) {
      return timeDiff;
    }
    return compareWorkspaceTitle(a, b);
  }

  if (mode === "recent") {
    const timeDiff = compareTimestampsDesc(
      a.lastPromptAt ?? a.createdAt,
      b.lastPromptAt ?? b.createdAt,
    );
    if (timeDiff !== 0) {
      return timeDiff;
    }
    return compareWorkspaceTitle(a, b);
  }

  if (mode === "oldest") {
    const timeDiff = compareTimestampsAsc(
      a.lastPromptAt ?? a.createdAt,
      b.lastPromptAt ?? b.createdAt,
    );
    if (timeDiff !== 0) {
      return timeDiff;
    }
    return compareWorkspaceTitle(a, b);
  }

  if (mode === "name_asc") {
    return naturalCompareText(
      a.title?.trim() || a.name,
      b.title?.trim() || b.name,
    );
  }

  return naturalCompareText(
    b.title?.trim() || b.name,
    a.title?.trim() || a.name,
  );
}

function compareAgentsAttention(a: AgentSortInput, b: AgentSortInput): number {
  if (Boolean(a.requiresAttention) !== Boolean(b.requiresAttention)) {
    return a.requiresAttention ? -1 : 1;
  }
  const statusDiff =
    (AGENT_STATUS_PRIORITY[a.status] ?? 4) -
    (AGENT_STATUS_PRIORITY[b.status] ?? 4);
  if (statusDiff !== 0) {
    return statusDiff;
  }
  return compareTimestampsDesc(a.lastActivityAt, b.lastActivityAt);
}

export function compareAgentsByMode(
  a: AgentSortInput,
  b: AgentSortInput,
  mode: SidebarSortMode,
): number {
  if (mode === "custom" || mode === "attention") {
    return compareAgentsAttention(a, b);
  }
  if (mode === "recent") {
    return compareTimestampsDesc(a.lastActivityAt, b.lastActivityAt);
  }
  if (mode === "oldest") {
    return compareTimestampsAsc(a.lastActivityAt, b.lastActivityAt);
  }
  const aName = a.title?.trim() || a.provider;
  const bName = b.title?.trim() || b.provider;
  if (mode === "name_asc") {
    return naturalCompareText(aName, bName);
  }
  return naturalCompareText(bName, aName);
}

function applySavedOrderEnd<T extends { readonly key: string }>(
  items: readonly T[],
  savedOrder?: readonly string[],
): T[] {
  if (!savedOrder || savedOrder.length === 0 || items.length <= 1) {
    return [...items];
  }
  const rank = new Map<string, number>();
  for (let index = 0; index < savedOrder.length; index += 1) {
    rank.set(savedOrder[index], index);
  }
  const ranked: T[] = [];
  const unranked: T[] = [];
  for (const item of items) {
    if (rank.has(item.key)) {
      ranked.push(item);
    } else {
      unranked.push(item);
    }
  }
  ranked.sort((a, b) => (rank.get(a.key) ?? 0) - (rank.get(b.key) ?? 0));
  return [...ranked, ...unranked];
}

export function sortProjectsByMode<T extends { readonly key: string }>(
  items: readonly T[],
  mode: SidebarSortMode,
  savedOrder: readonly string[] | undefined,
  metaByKey: ReadonlyMap<string, ProjectSortMeta>,
): T[] {
  if (mode === "custom") {
    return applySavedOrderEnd(items, savedOrder);
  }
  const result = [...items];
  const getMeta = (item: T) =>
    metaByKey.get(item.key) ?? {
      displayName: item.key,
      latestActivityAt: null,
      attentionPriority: 5,
    };
  result.sort((a, b) => {
    const aMeta = getMeta(a);
    const bMeta = getMeta(b);
    if (mode === "attention") {
      const priorityDiff = aMeta.attentionPriority - bMeta.attentionPriority;
      if (priorityDiff !== 0) {
        return priorityDiff;
      }
      const timeDiff = compareTimestampsDesc(
        aMeta.latestActivityAt,
        bMeta.latestActivityAt,
      );
      if (timeDiff !== 0) {
        return timeDiff;
      }
      const nameDiff = naturalCompareText(aMeta.displayName, bMeta.displayName);
      if (nameDiff !== 0) {
        return nameDiff;
      }
      return a.key.localeCompare(b.key);
    }
    if (mode === "recent") {
      const timeDiff = compareTimestampsDesc(
        aMeta.latestActivityAt,
        bMeta.latestActivityAt,
      );
      if (timeDiff !== 0) {
        return timeDiff;
      }
    } else if (mode === "oldest") {
      const timeDiff = compareTimestampsAsc(
        aMeta.latestActivityAt,
        bMeta.latestActivityAt,
      );
      if (timeDiff !== 0) {
        return timeDiff;
      }
    } else {
      const nameDiff = naturalCompareText(
        aMeta.displayName,
        bMeta.displayName,
      );
      if (nameDiff !== 0) {
        return mode === "name_desc" ? -nameDiff : nameDiff;
      }
    }
    const nameDiff = naturalCompareText(aMeta.displayName, bMeta.displayName);
    if (nameDiff !== 0) {
      return nameDiff;
    }
    return a.key.localeCompare(b.key);
  });
  return result;
}

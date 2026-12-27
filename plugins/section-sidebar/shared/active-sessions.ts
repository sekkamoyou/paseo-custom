import type {
  PluginAgentSnapshot,
  PluginWorkspaceSnapshot,
} from "@getpaseo/plugin";

export const ACTIVE_SESSIONS_SECTION_ID = "__active__";

export function getOnlineHostIdSet(
  hosts: readonly { readonly serverId: string; readonly status: string }[],
): Set<string> {
  const online = new Set<string>();
  for (const host of hosts) {
    if (host.status === "online") {
      online.add(host.serverId);
    }
  }
  return online;
}

export function isHostOnline(
  hostId: string,
  onlineHostIds: ReadonlySet<string>,
  totalHostCount: number,
): boolean {
  if (totalHostCount === 0) {
    return true;
  }
  return onlineHostIds.has(hostId);
}

export const ACTIVE_INDICATOR_PRIORITY: Record<string, number> = {
  needs_input: 0,
  failed: 1,
  attention: 2,
  running: 3,
};

export const ACTIVE_STATUS_ORDER = [
  "needs_input",
  "failed",
  "attention",
  "running",
] as const;
export type ActiveStatusKey = (typeof ACTIVE_STATUS_ORDER)[number];
export type ActiveStatusFilter = "all" | ActiveStatusKey;

export function classifyActiveAgentStatus(
  agent: Pick<
    PluginAgentSnapshot,
    "status" | "requiresAttention" | "attentionReason"
  >,
): ActiveStatusKey {
  if (agent.requiresAttention && agent.attentionReason === "permission") {
    return "needs_input";
  }
  if (
    agent.status === "error" ||
    (agent.requiresAttention && agent.attentionReason === "error")
  ) {
    return "failed";
  }
  if (agent.requiresAttention) {
    return "attention";
  }
  return "running";
}

export function resolveActiveStatusFilter(
  selected: ActiveStatusFilter,
  counts: Partial<Record<ActiveStatusKey, number>>,
): ActiveStatusFilter {
  if (selected === "all") {
    return "all";
  }
  return (counts[selected] ?? 0) <= 0 ? "all" : selected;
}

const ACTIVE_WORKSPACE_INDICATORS = new Set([
  "needs_input",
  "failed",
  "attention",
  "running",
]);

export function isActiveOrAttentionWorkspace(
  workspace: {
    readonly background?: boolean;
    readonly indicator: string;
  },
): boolean {
  return (
    !workspace.background &&
    ACTIVE_WORKSPACE_INDICATORS.has(workspace.indicator as string)
  );
}

export function isActiveSessionWorkspace(
  workspace: {
    readonly ref: { readonly key: string };
    readonly background?: boolean;
    readonly indicator: string;
    readonly parentAgent?: unknown | null;
  },
  excludedSubagentWorkspaceKeys?: ReadonlySet<string>,
): boolean {
  if (!isActiveOrAttentionWorkspace(workspace)) {
    return false;
  }
  if (workspace.parentAgent != null) {
    return false;
  }
  if (excludedSubagentWorkspaceKeys?.has(workspace.ref.key)) {
    return false;
  }
  return true;
}

export function isActiveOrAttentionAgent(
  agent: Pick<PluginAgentSnapshot, "background" | "status" | "requiresAttention">,
): boolean {
  if (agent.background) {
    return false;
  }
  return (
    agent.status === "running" ||
    agent.status === "initializing" ||
    agent.status === "error" ||
    agent.requiresAttention
  );
}

export interface ActiveWorkspaceSortable
  extends Pick<
    PluginWorkspaceSnapshot,
    "indicator" | "title" | "name" | "lastPromptAt" | "createdAt"
  > {}

export function compareActiveWorkspaces(
  a: ActiveWorkspaceSortable,
  b: ActiveWorkspaceSortable,
): number {
  const priorityDiff =
    (ACTIVE_INDICATOR_PRIORITY[a.indicator] ?? Number.MAX_SAFE_INTEGER) -
    (ACTIVE_INDICATOR_PRIORITY[b.indicator] ?? Number.MAX_SAFE_INTEGER);
  if (priorityDiff !== 0) {
    return priorityDiff;
  }
  const aTime = a.lastPromptAt ?? a.createdAt ?? "";
  const bTime = b.lastPromptAt ?? b.createdAt ?? "";
  if (aTime !== bTime) {
    return bTime.localeCompare(aTime);
  }
  return (a.title ?? a.name).localeCompare(b.title ?? b.name);
}

export function summarizeActiveIndicators(
  indicators: readonly string[],
): {
  total: number;
  attentionCount: number;
  runningCount: number;
  hasNeedsInput: boolean;
  hasFailed: boolean;
} {
  let attentionCount = 0;
  let runningCount = 0;
  let hasNeedsInput = false;
  let hasFailed = false;

  for (const indicator of indicators) {
    if (
      indicator === "needs_input" ||
      indicator === "attention" ||
      indicator === "failed"
    ) {
      attentionCount += 1;
    }
    if (indicator === "running") {
      runningCount += 1;
    }
    if (indicator === "needs_input" || indicator === "attention") {
      hasNeedsInput = true;
    }
    if (indicator === "failed") {
      hasFailed = true;
    }
  }

  return {
    total: indicators.length,
    attentionCount,
    runningCount,
    hasNeedsInput,
    hasFailed,
  };
}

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

export const PROMOTABLE_SUBAGENT_INDICATORS: ReadonlySet<ActiveStatusKey> =
  new Set<ActiveStatusKey>(["needs_input", "running"]);

export interface ActiveDescendantRollup {
  readonly activeCount: number;
  readonly runningCount: number;
  readonly highestIndicator: ActiveStatusKey | null;
}

function activeIndicatorOrNull(
  indicator: string | null | undefined,
): ActiveStatusKey | null {
  if (!indicator) {
    return null;
  }
  return ACTIVE_WORKSPACE_INDICATORS.has(indicator)
    ? (indicator as ActiveStatusKey)
    : null;
}

function pickHigherPriorityIndicator(
  a: ActiveStatusKey | null,
  b: ActiveStatusKey | null,
): ActiveStatusKey | null {
  if (a === null) {
    return b;
  }
  if (b === null) {
    return a;
  }
  const aPriority = ACTIVE_INDICATOR_PRIORITY[a] ?? Number.MAX_SAFE_INTEGER;
  const bPriority = ACTIVE_INDICATOR_PRIORITY[b] ?? Number.MAX_SAFE_INTEGER;
  return bPriority < aPriority ? b : a;
}

export function resolveEffectiveActiveIndicator(
  ownIndicator: string,
  descendantIndicator?: ActiveStatusKey | null,
): ActiveStatusKey | null {
  const ownActive = activeIndicatorOrNull(ownIndicator);
  if (ownActive !== null) {
    return ownActive;
  }
  if (
    descendantIndicator &&
    PROMOTABLE_SUBAGENT_INDICATORS.has(descendantIndicator)
  ) {
    return descendantIndicator;
  }
  return null;
}

export function computeActiveDescendantRollup(
  childKeysByParentKey: ReadonlyMap<string, readonly string[]>,
  indicatorByWorkspaceKey: ReadonlyMap<string, string>,
): Map<string, ActiveDescendantRollup> {
  const memo = new Map<string, ActiveDescendantRollup>();
  const emptyRollup: ActiveDescendantRollup = {
    activeCount: 0,
    runningCount: 0,
    highestIndicator: null,
  };
  const visit = (
    key: string,
    stack: Set<string>,
  ): { rollup: ActiveDescendantRollup; acyclic: boolean } => {
    const cached = memo.get(key);
    if (cached) {
      return { rollup: cached, acyclic: true };
    }
    if (stack.has(key)) {
      return { rollup: emptyRollup, acyclic: false };
    }
    stack.add(key);
    let activeCount = 0;
    let runningCount = 0;
    let highestIndicator: ActiveStatusKey | null = null;
    let acyclic = true;

    for (const childKey of childKeysByParentKey.get(key) ?? []) {
      if (stack.has(childKey)) {
        acyclic = false;
        continue;
      }
      const childIndicator = activeIndicatorOrNull(
        indicatorByWorkspaceKey.get(childKey),
      );
      if (childIndicator === "running") {
        runningCount += 1;
      }
      if (
        childIndicator &&
        PROMOTABLE_SUBAGENT_INDICATORS.has(childIndicator)
      ) {
        activeCount += 1;
        highestIndicator = pickHigherPriorityIndicator(
          highestIndicator,
          childIndicator,
        );
      }
      const childResult = visit(childKey, stack);
      if (!childResult.acyclic) {
        acyclic = false;
      }
      activeCount += childResult.rollup.activeCount;
      runningCount += childResult.rollup.runningCount;
      highestIndicator = pickHigherPriorityIndicator(
        highestIndicator,
        childResult.rollup.highestIndicator,
      );
    }

    stack.delete(key);
    const rollup: ActiveDescendantRollup = {
      activeCount,
      runningCount,
      highestIndicator,
    };
    if (acyclic) {
      memo.set(key, rollup);
    }
    return { rollup, acyclic };
  };

  const result = new Map<string, ActiveDescendantRollup>();
  for (const parentKey of childKeysByParentKey.keys()) {
    result.set(parentKey, visit(parentKey, new Set()).rollup);
  }
  return result;
}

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
  descendantActiveIndicatorByParentKey?: ReadonlyMap<string, ActiveStatusKey>,
): boolean {
  if (workspace.background) {
    return false;
  }
  if (workspace.parentAgent != null) {
    return false;
  }
  if (excludedSubagentWorkspaceKeys?.has(workspace.ref.key)) {
    return false;
  }
  return (
    resolveEffectiveActiveIndicator(
      workspace.indicator,
      descendantActiveIndicatorByParentKey?.get(workspace.ref.key),
    ) !== null
  );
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
  > {
  readonly effectiveIndicator?: string | null;
}

export function compareActiveWorkspaces(
  a: ActiveWorkspaceSortable,
  b: ActiveWorkspaceSortable,
): number {
  const aIndicator = a.effectiveIndicator ?? a.indicator;
  const bIndicator = b.effectiveIndicator ?? b.indicator;
  const priorityDiff =
    (ACTIVE_INDICATOR_PRIORITY[aIndicator] ?? Number.MAX_SAFE_INTEGER) -
    (ACTIVE_INDICATOR_PRIORITY[bIndicator] ?? Number.MAX_SAFE_INTEGER);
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

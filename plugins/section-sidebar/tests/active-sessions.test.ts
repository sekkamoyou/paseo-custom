import { describe, expect, test } from "bun:test";
import {
  ACTIVE_INDICATOR_PRIORITY,
  ACTIVE_SESSIONS_SECTION_ID,
  ACTIVE_STATUS_ORDER,
  classifyActiveAgentStatus,
  compareActiveWorkspaces,
  computeActiveDescendantRollup,
  getOnlineHostIdSet,
  isActiveOrAttentionAgent,
  isActiveOrAttentionWorkspace,
  isActiveSessionWorkspace,
  isHostOnline,
  resolveActiveStatusFilter,
  resolveEffectiveActiveIndicator,
  summarizeActiveIndicators,
} from "../shared/active-sessions";

function workspace(overrides: Record<string, unknown>) {
  return {
    background: false,
    indicator: "running",
    title: "Session",
    name: "session",
    lastPromptAt: null,
    createdAt: null,
    ...overrides,
  } as never;
}

function agent(overrides: Record<string, unknown>) {
  return {
    background: false,
    status: "running",
    requiresAttention: false,
    attentionReason: null,
    ...overrides,
  } as never;
}

describe("active session constants", () => {
  test("exports section id and indicator priorities", () => {
    expect(ACTIVE_SESSIONS_SECTION_ID).toBe("__active__");
    expect(ACTIVE_INDICATOR_PRIORITY).toEqual({
      needs_input: 0,
      failed: 1,
      attention: 2,
      running: 3,
    });
    expect(ACTIVE_STATUS_ORDER).toEqual([
      "needs_input",
      "failed",
      "attention",
      "running",
    ]);
  });
});

describe("classifyActiveAgentStatus", () => {
  test("classifies permission requests as needs_input with highest precedence", () => {
    expect(
      classifyActiveAgentStatus(
        agent({ requiresAttention: true, attentionReason: "permission" }),
      ),
    ).toBe("needs_input");
    expect(
      classifyActiveAgentStatus(
        agent({
          status: "error",
          requiresAttention: true,
          attentionReason: "permission",
        }),
      ),
    ).toBe("needs_input");
  });

  test("classifies error status and error attention as failed", () => {
    expect(classifyActiveAgentStatus(agent({ status: "error" }))).toBe(
      "failed",
    );
    expect(
      classifyActiveAgentStatus(
        agent({
          status: "idle",
          requiresAttention: true,
          attentionReason: "error",
        }),
      ),
    ).toBe("failed");
  });

  test("classifies other attention reasons as attention and default as running", () => {
    expect(
      classifyActiveAgentStatus(
        agent({
          status: "idle",
          requiresAttention: true,
          attentionReason: "finished",
        }),
      ),
    ).toBe("attention");
    expect(
      classifyActiveAgentStatus(
        agent({ status: "idle", requiresAttention: true, attentionReason: null }),
      ),
    ).toBe("attention");
    expect(classifyActiveAgentStatus(agent({ status: "running" }))).toBe(
      "running",
    );
    expect(classifyActiveAgentStatus(agent({ status: "initializing" }))).toBe(
      "running",
    );
  });
});

describe("resolveActiveStatusFilter", () => {
  test("keeps all and returns selected only when its count is positive", () => {
    const counts = {
      needs_input: 0,
      failed: 1,
      attention: 2,
      running: 3,
    };
    expect(resolveActiveStatusFilter("all", counts)).toBe("all");
    expect(resolveActiveStatusFilter("needs_input", counts)).toBe("all");
    expect(resolveActiveStatusFilter("failed", counts)).toBe("failed");
    expect(resolveActiveStatusFilter("attention", counts)).toBe("attention");
    expect(resolveActiveStatusFilter("running", counts)).toBe("running");
  });

  test("falls back to all when counts are empty or missing the selected status", () => {
    expect(resolveActiveStatusFilter("failed", {})).toBe("all");
    expect(resolveActiveStatusFilter("running", { running: 0 })).toBe("all");
  });
});

describe("host online helpers", () => {
  const hosts = [
    { serverId: "online-host", status: "online" },
    { serverId: "offline-host", status: "offline" },
    { serverId: "error-host", status: "error" },
    { serverId: "connecting-host", status: "connecting" },
    { serverId: "idle-host", status: "idle" },
  ];

  test("getOnlineHostIdSet keeps only online server ids", () => {
    expect([...getOnlineHostIdSet(hosts)]).toEqual(["online-host"]);
    expect([...getOnlineHostIdSet([])]).toEqual([]);
  });

  test("isHostOnline checks membership when hosts are known", () => {
    const onlineIds = getOnlineHostIdSet(hosts);
    expect(isHostOnline("online-host", onlineIds, hosts.length)).toBe(true);
    for (const host of hosts.filter((item) => item.status !== "online")) {
      expect(isHostOnline(host.serverId, onlineIds, hosts.length)).toBe(false);
    }
    expect(isHostOnline("unknown-host", onlineIds, hosts.length)).toBe(false);
  });

  test("isHostOnline allows cached sessions before hosts hydrate", () => {
    expect(isHostOnline("offline-host", new Set(), 0)).toBe(true);
    expect(isHostOnline("any-host", new Set(["online-host"]), 0)).toBe(true);
  });
});

describe("isActiveOrAttentionWorkspace", () => {
  test("returns true for active and attention indicators", () => {
    for (const indicator of ["needs_input", "attention", "failed", "running"]) {
      expect(
        isActiveOrAttentionWorkspace(workspace({ indicator })),
      ).toBe(true);
    }
  });

  test("returns false for done, waiting, unknown idle indicators, and background workspaces", () => {
    for (const indicator of ["done", "waiting", "idle", "unknown"]) {
      expect(
        isActiveOrAttentionWorkspace(workspace({ indicator })),
      ).toBe(false);
    }
    expect(
      isActiveOrAttentionWorkspace(
        workspace({ indicator: "running", background: true }),
      ),
    ).toBe(false);
  });
});

describe("isActiveSessionWorkspace", () => {
  const activeIndicators = ["running", "needs_input", "failed", "attention"];

  test("includes normal workspaces and regular user worktrees across all active statuses", () => {
    for (const indicator of activeIndicators) {
      expect(
        isActiveSessionWorkspace(
          workspace({
            indicator,
            ref: { key: "wks_regular" },
            parentAgent: null,
          }),
        ),
      ).toBe(true);
      expect(
        isActiveSessionWorkspace(
          workspace({
            indicator,
            ref: { key: "wks_worktree" },
            parentAgent: null,
          }),
          new Set(["wks_other"]),
        ),
      ).toBe(true);
    }
  });

  test("excludes workspaces that have a parent agent", () => {
    for (const indicator of activeIndicators) {
      expect(
        isActiveSessionWorkspace(
          workspace({
            indicator,
            ref: { key: "wks_child" },
            parentAgent: { key: "agent_parent" },
          }),
          new Set(),
        ),
      ).toBe(false);
    }
  });

  test("excludes workspaces listed as subagent-only", () => {
    for (const indicator of activeIndicators) {
      expect(
        isActiveSessionWorkspace(
          workspace({
            indicator,
            ref: { key: "wks_subagent" },
            parentAgent: null,
          }),
          new Set(["wks_subagent"]),
        ),
      ).toBe(false);
    }
  });

  test("excludes inactive and background workspaces", () => {
    expect(
      isActiveSessionWorkspace(
        workspace({
          indicator: "done",
          ref: { key: "wks_done" },
          parentAgent: null,
        }),
      ),
    ).toBe(false);
    expect(
      isActiveSessionWorkspace(
        workspace({
          indicator: "running",
          background: true,
          ref: { key: "wks_background" },
          parentAgent: null,
        }),
      ),
    ).toBe(false);
  });

  test("includes waiting or done parents when they have an active descendant", () => {
    const descendantMap = new Map([
      ["wks_waiting", "running"],
      ["wks_done", "needs_input"],
    ] as const);
    for (const indicator of ["waiting", "done"]) {
      expect(
        isActiveSessionWorkspace(
          workspace({
            indicator,
            ref: { key: indicator === "waiting" ? "wks_waiting" : "wks_done" },
            parentAgent: null,
          }),
          new Set(),
          descendantMap,
        ),
      ).toBe(true);
    }
  });

  test("excludes waiting or done parents without active descendants", () => {
    const descendantMap = new Map<string, "failed">();
    for (const indicator of ["waiting", "done"]) {
      expect(
        isActiveSessionWorkspace(
          workspace({
            indicator,
            ref: { key: `wks_${indicator}` },
            parentAgent: null,
          }),
          new Set(),
          descendantMap,
        ),
      ).toBe(false);
    }
  });

  test("promotes waiting or done parents only for running or needs_input descendants", () => {
    for (const ownIndicator of ["waiting", "done"]) {
      for (const descendantIndicator of ["running", "needs_input"] as const) {
        expect(
          isActiveSessionWorkspace(
            workspace({
              indicator: ownIndicator,
              ref: { key: "wks_parent" },
              parentAgent: null,
            }),
            new Set(),
            new Map([["wks_parent", descendantIndicator]]),
          ),
        ).toBe(true);
      }
      for (const descendantIndicator of ["attention", "failed"] as const) {
        expect(
          isActiveSessionWorkspace(
            workspace({
              indicator: ownIndicator,
              ref: { key: "wks_parent" },
              parentAgent: null,
            }),
            new Set(),
            new Map([["wks_parent", descendantIndicator]]),
          ),
        ).toBe(false);
      }
    }
  });

  test("still excludes subagent workspaces even when their descendants are active", () => {
    const descendantMap = new Map([["wks_child", "running"]] as const);
    expect(
      isActiveSessionWorkspace(
        workspace({
          indicator: "waiting",
          ref: { key: "wks_child" },
          parentAgent: { key: "agent_parent" },
        }),
        new Set(["wks_child"]),
        descendantMap,
      ),
    ).toBe(false);
    expect(
      isActiveSessionWorkspace(
        workspace({
          indicator: "waiting",
          ref: { key: "wks_subagent" },
          parentAgent: null,
        }),
        new Set(["wks_subagent"]),
        new Map([["wks_subagent", "running"]] as const),
      ),
    ).toBe(false);
  });

  test("still excludes background parents with active descendants", () => {
    expect(
      isActiveSessionWorkspace(
        workspace({
          indicator: "waiting",
          background: true,
          ref: { key: "wks_background_parent" },
          parentAgent: null,
        }),
        new Set(),
        new Map([["wks_background_parent", "running"]] as const),
      ),
    ).toBe(false);
  });
});

describe("computeActiveDescendantRollup", () => {
  test("rolls up a running child", () => {
    const rollups = computeActiveDescendantRollup(
      new Map([["wks_parent", ["wks_child"]]]),
      new Map([["wks_child", "running"]]),
    );
    expect(rollups.get("wks_parent")).toEqual({
      activeCount: 1,
      runningCount: 1,
      highestIndicator: "running",
    });
  });

  test("rolls up running and needs_input descendants with needs_input priority", () => {
    const rollups = computeActiveDescendantRollup(
      new Map([
        [
          "wks_parent",
          [
            "wks_running_a",
            "wks_needs_input",
            "wks_attention",
            "wks_failed",
            "wks_running_b",
            "wks_done",
          ],
        ],
      ]),
      new Map([
        ["wks_running_a", "running"],
        ["wks_needs_input", "needs_input"],
        ["wks_attention", "attention"],
        ["wks_failed", "failed"],
        ["wks_running_b", "running"],
        ["wks_done", "done"],
      ]),
    );
    expect(rollups.get("wks_parent")).toEqual({
      activeCount: 3,
      runningCount: 2,
      highestIndicator: "needs_input",
    });

    const runningOnly = computeActiveDescendantRollup(
      new Map([["wks_parent", ["wks_child"]]]),
      new Map([["wks_child", "running"]]),
    );
    expect(runningOnly.get("wks_parent")).toEqual({
      activeCount: 1,
      runningCount: 1,
      highestIndicator: "running",
    });
  });

  test("ignores attention and failed subagent workspaces", () => {
    const rollups = computeActiveDescendantRollup(
      new Map([["wks_parent", ["wks_attention", "wks_failed"]]]),
      new Map([
        ["wks_attention", "attention"],
        ["wks_failed", "failed"],
      ]),
    );
    expect(rollups.get("wks_parent")).toEqual({
      activeCount: 0,
      runningCount: 0,
      highestIndicator: null,
    });
  });

  test("rolls up multi-level grandchildren", () => {
    const rollups = computeActiveDescendantRollup(
      new Map([
        ["wks_parent", ["wks_child"]],
        ["wks_child", ["wks_grandchild"]],
      ]),
      new Map([
        ["wks_child", "running"],
        ["wks_grandchild", "needs_input"],
      ]),
    );
    expect(rollups.get("wks_parent")).toEqual({
      activeCount: 2,
      runningCount: 1,
      highestIndicator: "needs_input",
    });
    expect(rollups.get("wks_child")).toEqual({
      activeCount: 1,
      runningCount: 0,
      highestIndicator: "needs_input",
    });
  });

  test("guards against cycles without hanging", () => {
    const rollups = computeActiveDescendantRollup(
      new Map([
        ["wks_a", ["wks_b"]],
        ["wks_b", ["wks_a"]],
      ]),
      new Map([["wks_b", "running"]]),
    );
    expect(rollups.get("wks_a")).toEqual({
      activeCount: 1,
      runningCount: 1,
      highestIndicator: "running",
    });
    expect(rollups.get("wks_b")).toEqual({
      activeCount: 0,
      runningCount: 0,
      highestIndicator: null,
    });
  });

  test("ignores inactive children", () => {
    const rollups = computeActiveDescendantRollup(
      new Map([["wks_parent", ["wks_done", "wks_waiting", "wks_idle"]]]),
      new Map([
        ["wks_done", "done"],
        ["wks_waiting", "waiting"],
        ["wks_idle", "idle"],
      ]),
    );
    expect(rollups.get("wks_parent")).toEqual({
      activeCount: 0,
      runningCount: 0,
      highestIndicator: null,
    });
  });
});

describe("resolveEffectiveActiveIndicator", () => {
  test("keeps an active parent's own indicator in all combinations", () => {
    const activeIndicators = [
      "needs_input",
      "failed",
      "attention",
      "running",
    ] as const;
    for (const own of activeIndicators) {
      for (const descendant of [...activeIndicators, null] as const) {
        expect(resolveEffectiveActiveIndicator(own, descendant)).toBe(own);
      }
    }
  });

  test("only promotes inactive parents for running or needs_input descendants", () => {
    for (const own of ["waiting", "done", "idle"] as const) {
      for (const descendant of ["running", "needs_input"] as const) {
        expect(resolveEffectiveActiveIndicator(own, descendant)).toBe(
          descendant,
        );
      }
      for (const descendant of ["attention", "failed", null] as const) {
        expect(resolveEffectiveActiveIndicator(own, descendant)).toBeNull();
      }
    }
    expect(resolveEffectiveActiveIndicator("running", "attention")).toBe(
      "running",
    );
    expect(resolveEffectiveActiveIndicator("running", "needs_input")).toBe(
      "running",
    );
    expect(resolveEffectiveActiveIndicator("running", "failed")).toBe(
      "running",
    );
  });
});

describe("isActiveOrAttentionAgent", () => {
  test("returns true for running, initializing, error, and attention-needing agents", () => {
    expect(isActiveOrAttentionAgent(agent({ status: "running" }))).toBe(true);
    expect(isActiveOrAttentionAgent(agent({ status: "initializing" }))).toBe(
      true,
    );
    expect(isActiveOrAttentionAgent(agent({ status: "error" }))).toBe(true);
    expect(
      isActiveOrAttentionAgent(
        agent({ status: "idle", requiresAttention: true }),
      ),
    ).toBe(true);
  });

  test("returns false for idle/closed agents and background agents", () => {
    expect(isActiveOrAttentionAgent(agent({ status: "idle" }))).toBe(false);
    expect(isActiveOrAttentionAgent(agent({ status: "closed" }))).toBe(false);
    expect(
      isActiveOrAttentionAgent(agent({ status: "running", background: true })),
    ).toBe(false);
    expect(
      isActiveOrAttentionAgent(
        agent({ status: "idle", requiresAttention: true, background: true }),
      ),
    ).toBe(false);
  });
});

describe("compareActiveWorkspaces", () => {
  test("orders by urgency priority: needs_input, failed, attention, running", () => {
    const sorted = [
      workspace({ indicator: "running" }),
      workspace({ indicator: "attention" }),
      workspace({ indicator: "failed" }),
      workspace({ indicator: "needs_input" }),
    ].sort(compareActiveWorkspaces);
    expect(sorted.map((item) => item.indicator)).toEqual([
      "needs_input",
      "failed",
      "attention",
      "running",
    ]);
  });

  test("breaks ties by most recent lastPromptAt or createdAt, then title/name", () => {
    const older = workspace({
      indicator: "running",
      title: "Older",
      lastPromptAt: "2026-01-01T00:00:00.000Z",
    });
    const newer = workspace({
      indicator: "running",
      title: "Newer",
      lastPromptAt: "2026-01-02T00:00:00.000Z",
    });
    expect(compareActiveWorkspaces(newer, older)).toBeLessThan(0);
    expect(compareActiveWorkspaces(older, newer)).toBeGreaterThan(0);

    const createdAtNewer = workspace({
      indicator: "running",
      title: "Created newer",
      lastPromptAt: null,
      createdAt: "2026-01-03T00:00:00.000Z",
    });
    const createdAtOlder = workspace({
      indicator: "running",
      title: "Created older",
      lastPromptAt: null,
      createdAt: "2026-01-02T00:00:00.000Z",
    });
    expect(
      compareActiveWorkspaces(createdAtNewer, createdAtOlder),
    ).toBeLessThan(0);

    const alpha = workspace({
      indicator: "attention",
      title: "Alpha",
      lastPromptAt: "2026-01-01T00:00:00.000Z",
    });
    const beta = workspace({
      indicator: "attention",
      title: "Beta",
      lastPromptAt: "2026-01-01T00:00:00.000Z",
    });
    expect(compareActiveWorkspaces(alpha, beta)).toBeLessThan(0);

    const namedA = workspace({
      indicator: "attention",
      title: null,
      name: "Aardvark",
      lastPromptAt: "2026-01-01T00:00:00.000Z",
    });
    const namedB = workspace({
      indicator: "attention",
      title: null,
      name: "Badger",
      lastPromptAt: "2026-01-01T00:00:00.000Z",
    });
    expect(compareActiveWorkspaces(namedA, namedB)).toBeLessThan(0);
  });

  test("sorts promoted parents by effective indicator", () => {
    const promoted = workspace({
      indicator: "waiting",
      effectiveIndicator: "needs_input",
      title: "Promoted",
    });
    const failed = workspace({
      indicator: "failed",
      title: "Failed",
    });
    const running = workspace({
      indicator: "running",
      title: "Running",
    });
    const waiting = workspace({
      indicator: "waiting",
      title: "Waiting",
    });
    const sorted = [waiting, running, failed, promoted].sort(
      compareActiveWorkspaces,
    );
    expect(sorted.map((item) => item.title)).toEqual([
      "Promoted",
      "Failed",
      "Running",
      "Waiting",
    ]);
    expect(compareActiveWorkspaces(promoted, failed)).toBeLessThan(0);

    const promotedRunning = workspace({
      indicator: "done",
      effectiveIndicator: "running",
      title: "Promoted running",
      lastPromptAt: "2026-01-02T00:00:00.000Z",
    });
    const runningOlder = workspace({
      indicator: "running",
      title: "Running older",
      lastPromptAt: "2026-01-01T00:00:00.000Z",
    });
    expect(compareActiveWorkspaces(promotedRunning, runningOlder)).toBeLessThan(
      0,
    );
  });
});

describe("summarizeActiveIndicators", () => {
  test("returns zeroed summary for no indicators", () => {
    expect(summarizeActiveIndicators([])).toEqual({
      total: 0,
      attentionCount: 0,
      runningCount: 0,
      hasNeedsInput: false,
      hasFailed: false,
    });
  });

  test("counts running and attention indicators and derives urgency flags", () => {
    expect(
      summarizeActiveIndicators([
        "needs_input",
        "failed",
        "attention",
        "running",
        "running",
        "done",
      ]),
    ).toEqual({
      total: 6,
      attentionCount: 3,
      runningCount: 2,
      hasNeedsInput: true,
      hasFailed: true,
    });

    expect(summarizeActiveIndicators(["attention"])).toEqual({
      total: 1,
      attentionCount: 1,
      runningCount: 0,
      hasNeedsInput: true,
      hasFailed: false,
    });

    expect(summarizeActiveIndicators(["failed"])).toEqual({
      total: 1,
      attentionCount: 1,
      runningCount: 0,
      hasNeedsInput: false,
      hasFailed: true,
    });

    expect(summarizeActiveIndicators(["running", "running"])).toEqual({
      total: 2,
      attentionCount: 0,
      runningCount: 2,
      hasNeedsInput: false,
      hasFailed: false,
    });
  });
});

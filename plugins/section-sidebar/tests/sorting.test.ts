import { describe, expect, test } from "bun:test";
import { SidebarUiSettingsSchema } from "../shared/categories";
import {
  DEFAULT_SIDEBAR_SORT_MODE,
  SIDEBAR_SORT_MODES,
  SidebarSortModeSchema,
  WORKSPACE_ATTENTION_PRIORITY,
  compareAgentsByMode,
  compareWorkspacesByMode,
  naturalCompareText,
  sortProjectsByMode,
  type ProjectSortMeta,
  type SidebarSortMode,
} from "../shared/sorting";

function workspace(overrides: Record<string, unknown>) {
  return {
    hostId: "local",
    indicator: "running",
    pinnedAt: null,
    lastPromptAt: null,
    createdAt: null,
    title: "Session",
    name: "session",
    ...overrides,
  } as never;
}

function agent(overrides: Record<string, unknown>) {
  return {
    status: "idle",
    provider: "claude",
    title: "Session",
    lastActivityAt: "2026-01-01T00:00:00.000Z",
    requiresAttention: false,
    ...overrides,
  } as never;
}

function meta(
  displayName: string,
  latestActivityAt: string | null = null,
  attentionPriority = 5,
): ProjectSortMeta {
  return { displayName, latestActivityAt, attentionPriority };
}

const onlineHosts = new Set(["local"]);
const totalHosts = 2;

describe("sorting constants and schema", () => {
  test("exports all six sort modes and default custom", () => {
    expect(SIDEBAR_SORT_MODES).toEqual([
      "custom",
      "attention",
      "recent",
      "oldest",
      "name_asc",
      "name_desc",
    ]);
    expect(DEFAULT_SIDEBAR_SORT_MODE).toBe("custom");
    expect(WORKSPACE_ATTENTION_PRIORITY).toEqual({
      needs_input: 0,
      failed: 1,
      attention: 2,
      running: 3,
      waiting: 4,
      done: 5,
    });
    for (const mode of SIDEBAR_SORT_MODES) {
      expect(SidebarSortModeSchema.parse(mode)).toBe(mode);
    }
  });

  test("naturalCompareText uses numeric case-insensitive collation", () => {
    expect(naturalCompareText("Project 2", "Project 10")).toBeLessThan(0);
    expect(naturalCompareText("alpha", "Beta")).toBeLessThan(0);
  });
});

describe("compareWorkspacesByMode", () => {
  test("custom keeps pinned first, then legacy indicator priority, newest, title", () => {
    const pinnedDone = workspace({
      title: "Pinned done",
      indicator: "done",
      pinnedAt: "2026-01-01T00:00:00.000Z",
    });
    const running = workspace({
      title: "Running",
      indicator: "running",
      lastPromptAt: "2026-01-02T00:00:00.000Z",
    });
    const attention = workspace({
      title: "Attention",
      indicator: "attention",
      lastPromptAt: "2026-01-03T00:00:00.000Z",
    });
    const sorted = [attention, running, pinnedDone].sort((a, b) =>
      compareWorkspacesByMode(a, b, "custom", onlineHosts, totalHosts),
    );
    expect(sorted.map((item) => item.title)).toEqual([
      "Pinned done",
      "Running",
      "Attention",
    ]);
  });

  test("attention orders by urgency and demotes offline-host indicators to done", () => {
    const entries = [
      workspace({
        title: "Offline input",
        hostId: "offline",
        indicator: "needs_input",
        lastPromptAt: "2026-01-05T00:00:00.000Z",
      }),
      workspace({
        title: "Online done",
        hostId: "local",
        indicator: "done",
        lastPromptAt: "2026-01-05T00:00:00.000Z",
      }),
      workspace({ title: "Online running", indicator: "running" }),
      workspace({ title: "Online attention", indicator: "attention" }),
      workspace({ title: "Online failed", indicator: "failed" }),
      workspace({ title: "Online needs", indicator: "needs_input" }),
    ];
    const sorted = entries.sort((a, b) =>
      compareWorkspacesByMode(a, b, "attention", onlineHosts, totalHosts),
    );
    expect(sorted.map((item) => item.title)).toEqual([
      "Online needs",
      "Online failed",
      "Online attention",
      "Online running",
      "Offline input",
      "Online done",
    ]);
  });

  test("attention considers pinned after priority, then recency and natural title", () => {
    const pinnedDone = workspace({
      title: "Pinned done",
      indicator: "done",
      pinnedAt: "2026-01-01T00:00:00.000Z",
    });
    const running = workspace({ title: "Running", indicator: "running" });
    expect(
      compareWorkspacesByMode(
        running,
        pinnedDone,
        "attention",
        onlineHosts,
        totalHosts,
      ),
    ).toBeLessThan(0);
  });

  test("recent sorts newest first with missing timestamps at the bottom", () => {
    const entries = [
      workspace({ title: "Missing" }),
      workspace({ title: "Older", lastPromptAt: "2026-01-01T00:00:00.000Z" }),
      workspace({ title: "Newer", createdAt: "2026-01-03T00:00:00.000Z" }),
      workspace({ title: "Middle", lastPromptAt: "2026-01-02T00:00:00.000Z" }),
    ];
    const sorted = entries.sort((a, b) =>
      compareWorkspacesByMode(a, b, "recent", onlineHosts, totalHosts),
    );
    expect(sorted.map((item) => item.title)).toEqual([
      "Newer",
      "Middle",
      "Older",
      "Missing",
    ]);
  });

  test("oldest sorts oldest first with missing timestamps at the bottom", () => {
    const entries = [
      workspace({ title: "Missing" }),
      workspace({ title: "Newer", lastPromptAt: "2026-01-03T00:00:00.000Z" }),
      workspace({ title: "Older", createdAt: "2026-01-01T00:00:00.000Z" }),
      workspace({ title: "Middle", lastPromptAt: "2026-01-02T00:00:00.000Z" }),
    ];
    const sorted = entries.sort((a, b) =>
      compareWorkspacesByMode(a, b, "oldest", onlineHosts, totalHosts),
    );
    expect(sorted.map((item) => item.title)).toEqual([
      "Older",
      "Middle",
      "Newer",
      "Missing",
    ]);
  });

  test("name_asc and name_desc use trimmed title fallback and numeric collation", () => {
    const entries = [
      workspace({ title: "Project 10" }),
      workspace({ title: " Project 2 " }),
      workspace({ title: "   ", name: "alpha" }),
      workspace({ title: null, name: "Beta" }),
    ];
    const asc = [...entries].sort((a, b) =>
      compareWorkspacesByMode(a, b, "name_asc", onlineHosts, totalHosts),
    );
    expect(asc.map((item) => item.title?.trim() || item.name)).toEqual([
      "alpha",
      "Beta",
      "Project 2",
      "Project 10",
    ]);
    const desc = [...entries].sort((a, b) =>
      compareWorkspacesByMode(a, b, "name_desc", onlineHosts, totalHosts),
    );
    expect(desc.map((item) => item.title?.trim() || item.name)).toEqual([
      "Project 10",
      "Project 2",
      "Beta",
      "alpha",
    ]);
  });
});

describe("compareAgentsByMode", () => {
  test("custom and attention put attention-needed and active statuses first", () => {
    const entries = [
      agent({ title: "Closed", status: "closed" }),
      agent({ title: "Idle", status: "idle" }),
      agent({
        title: "Attention",
        status: "idle",
        requiresAttention: true,
        lastActivityAt: "2025-12-01T00:00:00.000Z",
      }),
      agent({ title: "Error", status: "error" }),
      agent({ title: "Initializing", status: "initializing" }),
      agent({ title: "Running", status: "running" }),
    ];
    for (const mode of ["custom", "attention"] as const) {
      const sorted = [...entries].sort((a, b) =>
        compareAgentsByMode(a, b, mode),
      );
      expect(sorted.map((item) => item.title)).toEqual([
        "Attention",
        "Running",
        "Initializing",
        "Error",
        "Idle",
        "Closed",
      ]);
    }
  });

  test("custom and attention break status ties by newest lastActivityAt", () => {
    const older = agent({
      title: "Older",
      status: "running",
      lastActivityAt: "2026-01-01T00:00:00.000Z",
    });
    const newer = agent({
      title: "Newer",
      status: "running",
      lastActivityAt: "2026-01-03T00:00:00.000Z",
    });
    expect(compareAgentsByMode(newer, older, "custom")).toBeLessThan(0);
    expect(compareAgentsByMode(newer, older, "attention")).toBeLessThan(0);
  });

  test("recent and oldest order by lastActivityAt with missing at the bottom", () => {
    const entries = [
      agent({ title: "Missing", lastActivityAt: null }),
      agent({ title: "Older", lastActivityAt: "2026-01-01T00:00:00.000Z" }),
      agent({ title: "Newer", lastActivityAt: "2026-01-03T00:00:00.000Z" }),
    ];
    const recent = [...entries].sort((a, b) =>
      compareAgentsByMode(a, b, "recent"),
    );
    expect(recent.map((item) => item.title)).toEqual([
      "Newer",
      "Older",
      "Missing",
    ]);
    const oldest = [...entries].sort((a, b) =>
      compareAgentsByMode(a, b, "oldest"),
    );
    expect(oldest.map((item) => item.title)).toEqual([
      "Older",
      "Newer",
      "Missing",
    ]);
  });

  test("name_asc and name_desc use trimmed title or provider with numeric collation", () => {
    const entries = [
      agent({ title: "Job 10" }),
      agent({ title: " Job 2 " }),
      agent({ title: null, provider: "alpha" }),
      agent({ title: "  ", provider: "Beta" }),
    ];
    const asc = [...entries].sort((a, b) =>
      compareAgentsByMode(a, b, "name_asc"),
    );
    expect(asc.map((item) => item.title?.trim() || item.provider)).toEqual([
      "alpha",
      "Beta",
      "Job 2",
      "Job 10",
    ]);
    const desc = [...entries].sort((a, b) =>
      compareAgentsByMode(a, b, "name_desc"),
    );
    expect(desc.map((item) => item.title?.trim() || item.provider)).toEqual([
      "Job 10",
      "Job 2",
      "Beta",
      "alpha",
    ]);
  });
});

describe("sortProjectsByMode", () => {
  const items = ["p1", "p2", "p3", "p4", "p5"].map((key) => ({ key }));
  const metaByKey = new Map<string, ProjectSortMeta>([
    ["p1", meta("Project 10", "2026-01-02T00:00:00.000Z", 5)],
    ["p2", meta("Project 2", "2026-01-03T00:00:00.000Z", 0)],
    ["p3", meta("Alpha", null, 2)],
    ["p4", meta("Beta", "2026-01-01T00:00:00.000Z", 1)],
    ["p5", meta("Gamma", "2026-01-03T00:00:00.000Z", 3)],
  ]);

  test("custom preserves saved drag order and places unsaved items at end", () => {
    expect(
      sortProjectsByMode(items, "custom", ["p4", "p2"], metaByKey).map(
        (item) => item.key,
      ),
    ).toEqual(["p4", "p2", "p1", "p3", "p5"]);
    expect(
      sortProjectsByMode(items, "custom", undefined, metaByKey).map(
        (item) => item.key,
      ),
    ).toEqual(["p1", "p2", "p3", "p4", "p5"]);
  });

  test("attention orders by priority, newest activity, natural name, then key", () => {
    expect(
      sortProjectsByMode(items, "attention", undefined, metaByKey).map(
        (item) => item.key,
      ),
    ).toEqual(["p2", "p4", "p3", "p5", "p1"]);

    const metadata = new Map<string, ProjectSortMeta>([
      ["a", meta("Same", "2026-01-03T00:00:00.000Z", 0)],
      ["b", meta("Same", "2026-01-03T00:00:00.000Z", 0)],
    ]);
    expect(
      sortProjectsByMode([{ key: "b" }, { key: "a" }], "attention", undefined, metadata).map(
        (item) => item.key,
      ),
    ).toEqual(["a", "b"]);
  });

  test("recent and oldest order by latest activity with nulls at the bottom", () => {
    expect(
      sortProjectsByMode(items, "recent", undefined, metaByKey).map(
        (item) => item.key,
      ),
    ).toEqual(["p5", "p2", "p1", "p4", "p3"]);
    expect(
      sortProjectsByMode(items, "oldest", undefined, metaByKey).map(
        (item) => item.key,
      ),
    ).toEqual(["p4", "p1", "p5", "p2", "p3"]);
  });

  test("name_asc and name_desc use numeric natural collation and key tie-break", () => {
    expect(
      sortProjectsByMode(items, "name_asc", undefined, metaByKey).map(
        (item) => item.key,
      ),
    ).toEqual(["p3", "p4", "p5", "p2", "p1"]);
    expect(
      sortProjectsByMode(items, "name_desc", undefined, metaByKey).map(
        (item) => item.key,
      ),
    ).toEqual(["p1", "p2", "p5", "p4", "p3"]);

    const duplicate = new Map<string, ProjectSortMeta>([
      ["b", meta("Same")],
      ["a", meta("Same")],
    ]);
    for (const mode of ["name_asc", "name_desc"] as const) {
      expect(
        sortProjectsByMode(
          [{ key: "b" }, { key: "a" }],
          mode,
          undefined,
          duplicate,
        ).map((item) => item.key),
      ).toEqual(["a", "b"]);
    }
  });
});

describe("SidebarUiSettingsSchema", () => {
  test("defaults sortMode to custom and accepts all valid modes", () => {
    expect(SidebarUiSettingsSchema.parse({}).sortMode).toBe("custom");
    for (const mode of SIDEBAR_SORT_MODES) {
      expect(
        SidebarUiSettingsSchema.parse({ sortMode: mode }).sortMode,
      ).toBe(mode as SidebarSortMode);
    }
    expect(() =>
      SidebarUiSettingsSchema.parse({ sortMode: "invalid" }),
    ).toThrow();
  });
});

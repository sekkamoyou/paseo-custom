import { describe, expect, test } from "bun:test";
import {
  CategorySettingsSchema,
  DEFAULT_CATEGORY_SETTINGS,
  EXPLICIT_UNASSIGNED,
  ProjectCustomIconSchema,
  type WorkspaceProjectOrigin,
  applySavedOrder,
  applySavedWorkspaceOrder,
  createUniqueId,
  deriveBaseDirectorySuggestions,
  extractFirstGraphemeOrEmoji,
  extractParentDirectory,
  formatShortPath,
  getWorkspaceProjectRefKey,
  insertKeyRelative,
  isNoProjectRefKey,
  matchesPathPrefix,
  partitionNestedWorkspaces,
  reorderKeys,
  resolveEffectiveWorkspaceProject,
  resolveProjectCustomIcon,
  resolveProjectSection,
} from "../shared/categories";

describe("CategorySettingsSchema defaults", () => {
  test("parses empty object with autoCategorizeEnabled=false and default sections", () => {
    const parsed = CategorySettingsSchema.parse({});
    expect(parsed.autoCategorizeEnabled).toBe(false);
    expect(parsed.sections.map((s) => s.name)).toEqual(["Work", "Personal"]);
    expect(parsed.autoRules).toEqual([]);
    expect(parsed.projectAssignments).toEqual({});
    expect(parsed.projectOrderBySection).toEqual({});
    expect(parsed.workspaceOrderByProject).toEqual({});
    expect(parsed.showEmptySections).toBe(true);
  });
});

describe("matchesPathPrefix", () => {
  test("matches absolute prefixes on directory boundaries only", () => {
    expect(matchesPathPrefix("/Users/alice/Git/company-app", "/Users/alice/Git")).toBe(true);
    expect(matchesPathPrefix("/Users/alice/Git", "/Users/alice/Git/")).toBe(true);
    expect(matchesPathPrefix("/Users/alice/Git2/app", "/Users/alice/Git")).toBe(false);
  });

  test("matches tilde prefixes across macOS and Linux home paths", () => {
    expect(matchesPathPrefix("/Users/alice/Git/company-app", "~/Git")).toBe(true);
    expect(matchesPathPrefix("/home/dev/Dev/app", "~/Dev/")).toBe(true);
    expect(matchesPathPrefix("/Users/alice/DevTools/app", "~/Dev")).toBe(false);
  });
});

describe("resolveProjectSection", () => {
  const project = {
    refKey: "srv_1:prj_1",
    id: "prj_1",
    rootPath: "/Users/alice/Git/company-app",
  };

  test("does not apply auto rules when autoCategorizeEnabled is false", () => {
    const settings = {
      ...DEFAULT_CATEGORY_SETTINGS,
      autoCategorizeEnabled: false,
      autoRules: [{ id: "r1", pathPrefix: "~/Git", sectionId: "work" }],
    };
    expect(resolveProjectSection(project, settings)).toEqual({
      sectionId: null,
      source: "none",
    });
  });

  test("picks longest matching auto rule when enabled", () => {
    const settings = {
      ...DEFAULT_CATEGORY_SETTINGS,
      autoCategorizeEnabled: true,
      autoRules: [
        { id: "r1", pathPrefix: "~", sectionId: "personal" },
        { id: "r2", pathPrefix: "~/Git", sectionId: "work" },
      ],
    };
    expect(resolveProjectSection(project, settings)).toEqual({
      sectionId: "work",
      source: "auto",
      matchedRuleId: "r2",
    });
  });

  test("manual assignment and explicit unassigned always override auto rules", () => {
    const manualSettings = {
      ...DEFAULT_CATEGORY_SETTINGS,
      autoCategorizeEnabled: true,
      autoRules: [{ id: "r1", pathPrefix: "~/Git", sectionId: "work" }],
      projectAssignments: { "srv_1:prj_1": "personal" },
    };
    expect(resolveProjectSection(project, manualSettings)).toEqual({
      sectionId: "personal",
      source: "manual",
    });

    const explicitUnassignedSettings = {
      ...manualSettings,
      projectAssignments: { "srv_1:prj_1": EXPLICIT_UNASSIGNED },
    };
    expect(resolveProjectSection(project, explicitUnassignedSettings)).toEqual({
      sectionId: null,
      source: "manual",
    });
  });

  test("supports nullable id and rootPath without cross-matching", () => {
    const settings = {
      ...DEFAULT_CATEGORY_SETTINGS,
      autoCategorizeEnabled: true,
      autoRules: [{ id: "r1", pathPrefix: "~", sectionId: "work" }],
      projectAssignments: { "null": "work", p1: "personal" },
    };
    expect(
      resolveProjectSection(
        { refKey: "__no_project__:srv_1", id: null, rootPath: null },
        settings,
      ),
    ).toEqual({ sectionId: null, source: "none" });
    expect(
      resolveProjectSection({ refKey: "other", id: "p1", rootPath: null }, settings),
    ).toEqual({ sectionId: "personal", source: "manual" });
  });
});

describe("getWorkspaceProjectRefKey", () => {
  test("uses project.key for regular workspaces", () => {
    expect(
      getWorkspaceProjectRefKey({
        project: { key: "srv_1:prj_1" },
        projectId: "prj_1",
        hostId: "srv_1",
        projectRootPath: "/Users/alice/Git/app",
      }),
    ).toBe("srv_1:prj_1");
  });

  test("falls back to hostId/projectId when project is missing", () => {
    expect(
      getWorkspaceProjectRefKey({
        project: null,
        projectId: "prj_2",
        hostId: "srv_1",
        projectRootPath: null,
      }),
    ).toBe(JSON.stringify(["srv_1", "prj_2"]));
  });

  test("groups all projectless managed workspaces on the same host into one key", () => {
    const first = getWorkspaceProjectRefKey({
      project: null,
      projectId: null,
      hostId: "srv_1",
      projectRootPath: null,
      directory: "/Users/alice/.paseo/workspaces/wks_1",
      id: "ws_1",
    });
    const second = getWorkspaceProjectRefKey({
      project: null,
      projectId: null,
      hostId: "srv_1",
      projectRootPath: null,
      directory: "/Users/alice/.paseo/workspaces/wks_2",
      id: "ws_2",
    });
    expect(first).toBe("__no_project__:srv_1");
    expect(second).toBe(first);
  });

  test("keeps projectless groups distinct across hosts", () => {
    expect(
      getWorkspaceProjectRefKey({
        project: null,
        projectId: null,
        hostId: "srv_1",
        projectRootPath: null,
        directory: "/tmp/a",
        id: "ws_1",
      }),
    ).toBe("__no_project__:srv_1");
    expect(
      getWorkspaceProjectRefKey({
        project: null,
        projectId: null,
        hostId: "srv_2",
        projectRootPath: null,
        directory: "/tmp/a",
        id: "ws_2",
      }),
    ).toBe("__no_project__:srv_2");
  });

  test("detects no-project ref keys", () => {
    expect(isNoProjectRefKey("__no_project__:srv_1")).toBe(true);
    expect(isNoProjectRefKey("srv_1:prj_1")).toBe(false);
    expect(isNoProjectRefKey("")).toBe(false);
  });
});

describe("resolveEffectiveWorkspaceProject", () => {
  const origin = (
    workspaceKey: string,
    overrides: Partial<WorkspaceProjectOrigin> = {},
  ): WorkspaceProjectOrigin => ({
    workspaceKey,
    projectRefKey: null,
    projectId: null,
    projectDisplayName: null,
    projectRootPath: null,
    parentWorkspaceKey: null,
    ...overrides,
  });

  test("returns direct project details for project workspaces", () => {
    expect(
      resolveEffectiveWorkspaceProject({
        hostId: "srv_1",
        ref: { key: "wks_parent" },
        project: { key: "srv_1:prj_alpha" },
        projectId: "prj_alpha",
        projectDisplayName: "alpha",
        projectRootPath: "/Users/alice/alpha",
      }),
    ).toEqual({
      refKey: "srv_1:prj_alpha",
      id: "prj_alpha",
      displayName: "alpha",
      rootPath: "/Users/alice/alpha",
      inherited: false,
    });
  });

  test("inherits the parent workspace project for managed child workspaces", () => {
    const origins = new Map<string, WorkspaceProjectOrigin>([
      [
        "wks_parent",
        origin("wks_parent", {
          projectRefKey: "srv_1:prj_alpha",
          projectId: "prj_alpha",
          projectDisplayName: "alpha",
          projectRootPath: "/Users/alice/alpha",
        }),
      ],
    ]);
    expect(
      resolveEffectiveWorkspaceProject(
        {
          hostId: "srv_1",
          ref: { key: "wks_child" },
          project: null,
          projectId: null,
          parentWorkspace: { key: "wks_parent" },
        },
        origins,
      ),
    ).toEqual({
      refKey: "srv_1:prj_alpha",
      id: "prj_alpha",
      displayName: "alpha",
      rootPath: "/Users/alice/alpha",
      inherited: true,
    });
  });

  test("inherits through multiple ancestor hops", () => {
    const origins = new Map<string, WorkspaceProjectOrigin>([
      [
        "wks_parent",
        origin("wks_parent", {
          projectRefKey: "srv_1:prj_alpha",
          projectId: "prj_alpha",
          projectDisplayName: "alpha",
          projectRootPath: "/Users/alice/alpha",
        }),
      ],
      [
        "wks_child",
        origin("wks_child", { parentWorkspaceKey: "wks_parent" }),
      ],
    ]);
    expect(
      resolveEffectiveWorkspaceProject(
        {
          hostId: "srv_1",
          ref: { key: "wks_grandchild" },
          project: null,
          projectId: null,
          parentWorkspace: { key: "wks_child" },
        },
        origins,
      ),
    ).toEqual({
      refKey: "srv_1:prj_alpha",
      id: "prj_alpha",
      displayName: "alpha",
      rootPath: "/Users/alice/alpha",
      inherited: true,
    });
  });

  test("terminates on workspace cycles and falls back to no-project", () => {
    const origins = new Map<string, WorkspaceProjectOrigin>([
      ["wks_a", origin("wks_a", { parentWorkspaceKey: "wks_b" })],
      ["wks_b", origin("wks_b", { parentWorkspaceKey: "wks_a" })],
    ]);
    expect(
      resolveEffectiveWorkspaceProject(
        {
          hostId: "srv_1",
          ref: { key: "wks_a" },
          project: null,
          projectId: null,
          parentWorkspace: { key: "wks_b" },
        },
        origins,
      ),
    ).toEqual({
      refKey: "__no_project__:srv_1",
      id: "",
      displayName: "",
      rootPath: "",
      inherited: false,
    });
  });

  test("falls back to no-project for root-level projectless workspaces", () => {
    expect(
      resolveEffectiveWorkspaceProject({
        hostId: "srv_1",
        ref: { key: "wks_root" },
        project: null,
        projectId: null,
        parentWorkspace: null,
      }),
    ).toEqual({
      refKey: "__no_project__:srv_1",
      id: "",
      displayName: "",
      rootPath: "",
      inherited: false,
    });
  });
});

describe("partitionNestedWorkspaces", () => {
  test("nests a valid subagent child under its visible parent", () => {
    const partition = partitionNestedWorkspaces([
      {
        key: "wks_parent",
        parentWorkspaceKey: null,
        isSubagentWorkspace: false,
      },
      {
        key: "wks_child",
        parentWorkspaceKey: "wks_parent",
        isSubagentWorkspace: true,
      },
    ]);
    expect([...partition.nestedChildKeys]).toEqual(["wks_child"]);
    expect(partition.childKeysByParentKey.get("wks_parent")).toEqual([
      "wks_child",
    ]);
  });

  test("does not nest normal user worktree workspaces", () => {
    const partition = partitionNestedWorkspaces([
      {
        key: "wks_parent",
        parentWorkspaceKey: null,
        isSubagentWorkspace: false,
      },
      {
        key: "wks_worktree",
        parentWorkspaceKey: "wks_parent",
        isSubagentWorkspace: false,
      },
    ]);
    expect(partition.nestedChildKeys.size).toBe(0);
    expect(partition.childKeysByParentKey.size).toBe(0);
  });

  test("keeps child workspaces with missing parents at the top level", () => {
    const partition = partitionNestedWorkspaces([
      {
        key: "wks_orphan_child",
        parentWorkspaceKey: "wks_archived_parent",
        isSubagentWorkspace: true,
      },
    ]);
    expect(partition.nestedChildKeys.has("wks_orphan_child")).toBe(false);
    expect(partition.childKeysByParentKey.size).toBe(0);
  });

  test("supports multi-level grandchild nesting", () => {
    const partition = partitionNestedWorkspaces([
      {
        key: "wks_parent",
        parentWorkspaceKey: null,
        isSubagentWorkspace: false,
      },
      {
        key: "wks_child",
        parentWorkspaceKey: "wks_parent",
        isSubagentWorkspace: true,
      },
      {
        key: "wks_grandchild",
        parentWorkspaceKey: "wks_child",
        isSubagentWorkspace: true,
      },
    ]);
    expect(partition.nestedChildKeys.has("wks_child")).toBe(true);
    expect(partition.nestedChildKeys.has("wks_grandchild")).toBe(true);
    expect(partition.childKeysByParentKey.get("wks_parent")).toEqual([
      "wks_child",
    ]);
    expect(partition.childKeysByParentKey.get("wks_child")).toEqual([
      "wks_grandchild",
    ]);
  });

  test("breaks parent cycles without dropping workspaces", () => {
    const partition = partitionNestedWorkspaces([
      {
        key: "wks_a",
        parentWorkspaceKey: "wks_b",
        isSubagentWorkspace: true,
      },
      {
        key: "wks_b",
        parentWorkspaceKey: "wks_a",
        isSubagentWorkspace: true,
      },
    ]);
    expect(partition.nestedChildKeys.size).toBe(0);
    expect(partition.childKeysByParentKey.size).toBe(0);
  });

  test("preserves relative order of siblings from input", () => {
    const partition = partitionNestedWorkspaces([
      {
        key: "wks_parent",
        parentWorkspaceKey: null,
        isSubagentWorkspace: false,
      },
      {
        key: "wks_child_b",
        parentWorkspaceKey: "wks_parent",
        isSubagentWorkspace: true,
      },
      {
        key: "wks_child_a",
        parentWorkspaceKey: "wks_parent",
        isSubagentWorkspace: true,
      },
      {
        key: "wks_child_c",
        parentWorkspaceKey: "wks_parent",
        isSubagentWorkspace: true,
      },
    ]);
    expect(partition.childKeysByParentKey.get("wks_parent")).toEqual([
      "wks_child_b",
      "wks_child_a",
      "wks_child_c",
    ]);
  });
});

describe("path & id helpers", () => {
  test("formats short paths and extracts parent directories", () => {
    expect(formatShortPath("/Users/alice/Dev/my-app")).toBe("~/Dev/my-app");
    expect(extractParentDirectory("/Users/alice/Dev/my-app")).toBe("/Users/alice/Dev");
  });

  test("creates unique IDs for Korean and duplicate names", () => {
    const first = createUniqueId("sec", "회사", ["work", "personal"]);
    expect(first.startsWith("sec-")).toBe(true);
    const dup = createUniqueId("sec", "Work", ["work"]);
    expect(dup).toBe("work-2");
  });
});

describe("deriveBaseDirectorySuggestions", () => {
  test("groups by host, formats short paths with trailing slash, and orders by frequency", () => {
    const suggestions = deriveBaseDirectorySuggestions([
      { hostId: "local", rootPath: "/Users/alice/Dev/alpha" },
      { hostId: "local", rootPath: "/Users/alice/Dev/beta" },
      { hostId: "local", rootPath: "/Users/alice/Dev/gamma" },
      { hostId: "local", rootPath: "/Users/alice/Git/one" },
      { hostId: "local", rootPath: "/Users/alice/Git/two" },
      { hostId: "local", rootPath: "/Users/alice/Work/a" },
      { hostId: "local", rootPath: "/Users/alice/Side/b" },
      { hostId: "remote", rootPath: "/home/bob/Dev/app" },
    ]);

    expect(suggestions.get("local")).toEqual([
      "~/Dev/",
      "~/Git/",
      "~/Side/",
      "~/Work/",
    ]);
    expect(suggestions.get("remote")).toEqual(["~/Dev/"]);
  });

  test("caps suggestions per host and skips root", () => {
    const suggestions = deriveBaseDirectorySuggestions(
      [
        { hostId: "local", rootPath: "/Users/alice/A/app" },
        { hostId: "local", rootPath: "/Users/alice/B/app" },
        { hostId: "local", rootPath: "/Users/alice/C/app" },
        { hostId: "local", rootPath: "/Users/alice/D/app" },
        { hostId: "local", rootPath: "/Users/alice/E/app" },
        { hostId: "local", rootPath: "/" },
      ],
      2,
    );
    expect(suggestions.get("local")).toEqual(["~/A/", "~/B/"]);
  });
});

describe("custom project icons", () => {
  test("ProjectCustomIconSchema parses preset, emoji, and image variants with defaults", () => {
    expect(
      ProjectCustomIconSchema.parse({ kind: "preset", icon: "Code" }),
    ).toEqual({ kind: "preset", icon: "Code", color: "blue" });
    expect(
      ProjectCustomIconSchema.parse({
        kind: "preset",
        icon: "Rocket",
        color: "emerald",
      }),
    ).toEqual({ kind: "preset", icon: "Rocket", color: "emerald" });
    expect(
      ProjectCustomIconSchema.parse({ kind: "emoji", emoji: "🚀" }),
    ).toEqual({ kind: "emoji", emoji: "🚀" });
    expect(
      ProjectCustomIconSchema.parse({ kind: "image", revision: "rev-1" }),
    ).toEqual({ kind: "image", revision: "rev-1" });

    expect(() =>
      ProjectCustomIconSchema.parse({ kind: "emoji", emoji: "" }),
    ).toThrow();
    expect(() =>
      ProjectCustomIconSchema.parse({
        kind: "emoji",
        emoji: "12345678901234567",
      }),
    ).toThrow();
    expect(() =>
      ProjectCustomIconSchema.parse({ kind: "image", revision: "" }),
    ).toThrow();
  });

  test("CategorySettingsSchema defaults projectIcons and preserves parsed entries", () => {
    expect(CategorySettingsSchema.parse({}).projectIcons).toEqual({});
    const parsed = CategorySettingsSchema.parse({
      projectIcons: {
        "host:p1": { kind: "emoji", emoji: "🧠" },
        "host:p2": { kind: "image", revision: "42" },
      },
    });
    expect(parsed.projectIcons).toEqual({
      "host:p1": { kind: "emoji", emoji: "🧠" },
      "host:p2": { kind: "image", revision: "42" },
    });
  });

  test("resolveProjectCustomIcon prefers refKey and falls back to id or null", () => {
    const settings = {
      ...DEFAULT_CATEGORY_SETTINGS,
      projectIcons: {
        "host:p1": { kind: "preset", icon: "Code", color: "blue" as const },
        p2: { kind: "emoji", emoji: "🚀" },
      },
    };
    expect(
      resolveProjectCustomIcon({ refKey: "host:p1", id: "p1" }, settings),
    ).toEqual({ kind: "preset", icon: "Code", color: "blue" });
    expect(
      resolveProjectCustomIcon({ refKey: "legacy-key", id: "p2" }, settings),
    ).toEqual({ kind: "emoji", emoji: "🚀" });
    expect(
      resolveProjectCustomIcon({ refKey: "host:p3", id: "p3" }, settings),
    ).toBeNull();
  });

  test("extractFirstGraphemeOrEmoji trims, keeps one grapheme, and caps length", () => {
    expect(extractFirstGraphemeOrEmoji("  🚀 launch  ")).toBe("🚀");
    expect(extractFirstGraphemeOrEmoji("abc")).toBe("a");
    expect(extractFirstGraphemeOrEmoji("   ")).toBe("");
    expect(extractFirstGraphemeOrEmoji("👨‍👩‍👧‍👦 family")).toBe("👨‍👩‍👧‍👦");
    expect(extractFirstGraphemeOrEmoji("e\u0301clair")).toBe("e\u0301");
    const longGrapheme = `a${"\u0301".repeat(20)}`;
    const capped = extractFirstGraphemeOrEmoji(longGrapheme);
    expect(capped.startsWith("a")).toBe(true);
    expect(capped.length).toBeLessThanOrEqual(16);
  });
});

describe("ordering helpers", () => {
  test("applySavedWorkspaceOrder keeps custom order and puts new items first", () => {
    const items = [{ key: "a" }, { key: "b" }, { key: "c" }, { key: "new" }];
    const ordered = applySavedWorkspaceOrder(items, ["c", "a", "b", "deleted"]);
    expect(ordered.map((x) => x.key)).toEqual(["new", "c", "a", "b"]);
  });

  test("applySavedOrder supports placing new projects at the end", () => {
    const items = [{ key: "p1" }, { key: "p2" }, { key: "p3" }];
    const ordered = applySavedOrder(items, ["p2", "p1"], "end");
    expect(ordered.map((x) => x.key)).toEqual(["p2", "p1", "p3"]);
  });

  test("reorderKeys moves items cleanly before or after a target", () => {
    expect(reorderKeys(["a", "b", "c", "d"], "d", "b", "before")).toEqual([
      "a",
      "d",
      "b",
      "c",
    ]);
    expect(reorderKeys(["a", "b", "c", "d"], "a", "c", "after")).toEqual([
      "b",
      "c",
      "a",
      "d",
    ]);
    expect(reorderKeys(["a", "b", "c"], "b", "b", "before")).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  test("insertKeyRelative inserts into same or cross-section lists cleanly", () => {
    expect(insertKeyRelative(["p1", "p2"], "p3", "p1", "before")).toEqual([
      "p3",
      "p1",
      "p2",
    ]);
    expect(insertKeyRelative(["p1", "p2"], "p3", "p2", "after")).toEqual([
      "p1",
      "p2",
      "p3",
    ]);
    expect(insertKeyRelative(["p1", "p2"], "p3", null, "after")).toEqual([
      "p1",
      "p2",
      "p3",
    ]);
  });
});

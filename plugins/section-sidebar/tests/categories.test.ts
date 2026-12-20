import { describe, expect, test } from "bun:test";
import {
  CategorySettingsSchema,
  DEFAULT_CATEGORY_SETTINGS,
  EXPLICIT_UNASSIGNED,
  ProjectCustomIconSchema,
  applySavedOrder,
  applySavedWorkspaceOrder,
  createUniqueId,
  deriveBaseDirectorySuggestions,
  extractFirstGraphemeOrEmoji,
  extractParentDirectory,
  formatShortPath,
  insertKeyRelative,
  matchesPathPrefix,
  reorderKeys,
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

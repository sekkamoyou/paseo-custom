import { describe, expect, test } from "bun:test";
import {
  canMarkWorkspaceUnread,
  collectClearableWorkspaceKeys,
  collectSubtreeWorkspaceKeys,
  computeMenuPosition,
  hasClearableAttentionInSubtree,
  isClearableWorkspaceIndicator,
} from "../shared/workspace-read-state";

describe("isClearableWorkspaceIndicator", () => {
  test("returns true only for attention and failed indicators", () => {
    expect(isClearableWorkspaceIndicator("attention")).toBe(true);
    expect(isClearableWorkspaceIndicator("failed")).toBe(true);
    expect(isClearableWorkspaceIndicator("running")).toBe(false);
    expect(isClearableWorkspaceIndicator("needs_input")).toBe(false);
    expect(isClearableWorkspaceIndicator("waiting")).toBe(false);
    expect(isClearableWorkspaceIndicator("done")).toBe(false);
    expect(isClearableWorkspaceIndicator(null)).toBe(false);
    expect(isClearableWorkspaceIndicator(undefined)).toBe(false);
  });
});

describe("canMarkWorkspaceUnread", () => {
  test("returns true only for done indicator", () => {
    expect(canMarkWorkspaceUnread("done")).toBe(true);
    expect(canMarkWorkspaceUnread("attention")).toBe(false);
    expect(canMarkWorkspaceUnread("failed")).toBe(false);
    expect(canMarkWorkspaceUnread("running")).toBe(false);
    expect(canMarkWorkspaceUnread("waiting")).toBe(false);
    expect(canMarkWorkspaceUnread(null)).toBe(false);
    expect(canMarkWorkspaceUnread(undefined)).toBe(false);
  });
});

describe("collectSubtreeWorkspaceKeys", () => {
  test("returns root and nested descendants in stable order", () => {
    const children = new Map<string, readonly string[]>([
      ["wks_root", ["wks_child_a", "wks_child_b"]],
      ["wks_child_a", ["wks_grandchild"]],
    ]);
    expect(collectSubtreeWorkspaceKeys("wks_root", children)).toEqual([
      "wks_root",
      "wks_child_a",
      "wks_grandchild",
      "wks_child_b",
    ]);
  });

  test("dedupes shared children and breaks cycles safely", () => {
    const children = new Map<string, readonly string[]>([
      ["wks_a", ["wks_b", "wks_b"]],
      ["wks_b", ["wks_c", "wks_a"]],
      ["wks_c", ["wks_a", "wks_c"]],
    ]);
    expect(collectSubtreeWorkspaceKeys("wks_a", children)).toEqual([
      "wks_a",
      "wks_b",
      "wks_c",
    ]);
  });
});

describe("collectClearableWorkspaceKeys", () => {
  test("filters clearable indicators and dedupes candidates", () => {
    const indicators = new Map<string, string>([
      ["wks_attention", "attention"],
      ["wks_failed", "failed"],
      ["wks_running", "running"],
      ["wks_done", "done"],
    ]);
    expect(
      collectClearableWorkspaceKeys(
        [
          "wks_attention",
          "wks_running",
          "wks_failed",
          "wks_attention",
          "wks_done",
          "wks_missing",
        ],
        indicators,
      ),
    ).toEqual(["wks_attention", "wks_failed"]);
  });
});

describe("hasClearableAttentionInSubtree", () => {
  const children = new Map<string, readonly string[]>([
    ["wks_root", ["wks_child"]],
    ["wks_child", ["wks_grandchild"]],
  ]);

  test("detects clearable attention on descendants", () => {
    const indicators = new Map<string, string>([
      ["wks_root", "done"],
      ["wks_child", "done"],
      ["wks_grandchild", "failed"],
    ]);
    expect(
      hasClearableAttentionInSubtree("wks_root", children, indicators),
    ).toBe(true);
  });

  test("returns false when neither root nor descendants are clearable", () => {
    const indicators = new Map<string, string>([
      ["wks_root", "done"],
      ["wks_child", "running"],
      ["wks_grandchild", "needs_input"],
    ]);
    expect(
      hasClearableAttentionInSubtree("wks_root", children, indicators),
    ).toBe(false);
  });
});

describe("computeMenuPosition", () => {
  const container = { width: 400, height: 600 };
  const menu = { width: 200, height: 300 };

  test("places the menu at the anchor when it fits", () => {
    expect(
      computeMenuPosition({ x: 100, y: 80 }, container, menu),
    ).toEqual({ left: 100, top: 80 });
  });

  test("clamps overflow at the right and bottom edges", () => {
    expect(
      computeMenuPosition({ x: 350, y: 520 }, container, menu),
    ).toEqual({ left: 192, top: 292 });
    expect(
      computeMenuPosition({ x: 350, y: 520 }, container, menu, 12),
    ).toEqual({ left: 188, top: 288 });
  });

  test("clamps to zero inside a tiny container", () => {
    expect(
      computeMenuPosition(
        { x: 40, y: 30 },
        { width: 100, height: 100 },
        { width: 240, height: 360 },
      ),
    ).toEqual({ left: 0, top: 0 });
  });

  test("clamps anchors before the top-left margin", () => {
    expect(
      computeMenuPosition({ x: 2, y: 3 }, container, menu),
    ).toEqual({ left: 8, top: 8 });
  });
});

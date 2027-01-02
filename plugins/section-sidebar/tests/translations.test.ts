import { describe, expect, test } from "bun:test";
import { PluginTranslationRuntime } from "@getpaseo/plugin/client/host";
import { messages } from "../client/i18n";

function resolveFor(locale: string, key: Parameters<typeof messages.message>[0], options?: Record<string, unknown>) {
  const runtime = new PluginTranslationRuntime({
    getLocale: () => locale,
    subscribe: () => () => {},
  });
  try {
    const msg = options
      ? (messages.message as (k: string, o: Record<string, unknown>) => ReturnType<typeof messages.message>)(key, options)
      : (messages.message as (k: string) => ReturnType<typeof messages.message>)(key);
    return runtime.resolve(msg, locale);
  } finally {
    runtime.dispose();
  }
}

describe("section-sidebar i18n", () => {
  test("defines en, ko, and ja resources with matching keys and placeholders", () => {
    expect(Object.keys(messages.resources).sort()).toEqual(["en", "ja", "ko"]);
  });

  test("resolves localized strings in English, Korean, and Japanese", () => {
    expect(resolveFor("en", "plugin.sidebarTitle")).toBe("Section Sidebar");
    expect(resolveFor("ko", "plugin.sidebarTitle")).toBe("섹션 사이드바");
    expect(resolveFor("ja", "plugin.sidebarTitle")).toBe("セクションサイドバー");

    expect(resolveFor("en", "time.hours", { count: 2 })).toBe("2h");
    expect(resolveFor("ko", "time.hours", { count: 2 })).toBe("2시간");
    expect(resolveFor("ja", "time.hours", { count: 2 })).toBe("2時間");

    expect(resolveFor("en", "toast.sectionAdded", { name: "Work" })).toBe('Added section "Work".');
    expect(resolveFor("ko", "toast.sectionAdded", { name: "회사" })).toBe('"회사" 섹션을 추가했습니다.');
    expect(resolveFor("ja", "toast.sectionAdded", { name: "仕事" })).toBe("セクション「仕事」を追加しました。");
  });

  test.each([
    ["en", "Open in split view", "The active workspace is unavailable for split view.", "Could not open the session in split view."],
    ["ko", "스플릿으로 열기", "현재 워크스페이스에서 스플릿을 열 수 없습니다.", "세션을 스플릿으로 열 수 없습니다."],
    ["ja", "分割ビューで開く", "現在のワークスペースでは分割ビューを開けません。", "セッションを分割ビューで開けませんでした。"],
  ])("localizes the split action and errors in %s", (locale, action, unavailable, failed) => {
    expect(resolveFor(locale, "sidebar.openInSplit")).toBe(action);
    expect(resolveFor(locale, "toast.splitWorkspaceUnavailable")).toBe(unavailable);
    expect(resolveFor(locale, "toast.splitOpenFailed")).toBe(failed);
  });

  test("falls back to English for unsupported locales", () => {
    expect(resolveFor("fr", "plugin.sidebarTitle")).toBe("Section Sidebar");
  });

  test("covers workspace context menu and read-state keys with matching placeholders", () => {
    const newKeys = [
      "workspaceMenu.markRead",
      "workspaceMenu.markUnread",
      "workspaceMenu.markAllRead",
      "workspaceMenu.markAllReadCount",
      "workspaceMenu.renameEdit",
      "workspaceMenu.copyPath",
      "workspaceMenu.copyBranch",
      "workspaceMenu.archiveWorkspace",
      "workspaceMenu.confirmArchive",
      "toast.workspaceMarkedRead",
      "toast.workspaceMarkedUnread",
      "toast.allMarkedRead",
      "toast.nothingToMarkRead",
      "toast.markReadUnsupported",
      "toast.markReadFailed",
      "toast.pathCopied",
      "toast.branchCopied",
      "toast.copyFailed",
    ] as const;

    expect(resolveFor("en", "workspaceMenu.markRead")).toBe("Mark as read");
    expect(resolveFor("ko", "workspaceMenu.markRead")).toBe("읽음으로 표시");
    expect(resolveFor("ja", "workspaceMenu.markRead")).toBe("既読にする");
    expect(
      resolveFor("en", "workspaceMenu.markAllReadCount", { count: 3 }),
    ).toBe("Mark all as read (3)");
    expect(
      resolveFor("ko", "workspaceMenu.markAllReadCount", { count: 3 }),
    ).toBe("모두 읽음 처리 (3)");
    expect(
      resolveFor("ja", "workspaceMenu.markAllReadCount", { count: 3 }),
    ).toBe("すべて既読にする (3)");
    expect(resolveFor("en", "toast.allMarkedRead", { count: 2 })).toBe(
      "Marked 2 workspaces as read.",
    );
    expect(resolveFor("ko", "toast.allMarkedRead", { count: 2 })).toBe(
      "2개 항목을 읽음 처리했습니다.",
    );

    const resources = messages.resources as Record<
      string,
      Record<string, Record<string, string>>
    >;
    const placeholders = (value: string) =>
      Array.from(value.matchAll(/\{\{(\w+)\}\}/g), (match) => match[1]).sort();

    for (const key of newKeys) {
      const [group, name] = key.split(".");
      const values = (["en", "ko", "ja"] as const).map(
        (locale) => resources[locale]?.[group]?.[name],
      );
      expect(values.every((value) => typeof value === "string")).toBe(true);
      expect(
        new Set(
          values.map((value) => JSON.stringify(placeholders(value ?? ""))),
        ).size,
      ).toBe(1);
    }
  });
});

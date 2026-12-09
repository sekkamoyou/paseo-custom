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
});

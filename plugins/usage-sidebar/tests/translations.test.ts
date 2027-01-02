import { describe, expect, test } from "bun:test";
import { PluginTranslationRuntime } from "@getpaseo/plugin/client/host";
import { messages } from "../client/i18n";

type Resource = { readonly [key: string]: string | Resource };

function flattenResource(
  resource: Resource,
  prefix = "",
  out = new Map<string, string>(),
): Map<string, string> {
  for (const [key, value] of Object.entries(resource)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") {
      out.set(path, value);
    } else {
      flattenResource(value, path, out);
    }
  }
  return out;
}

function placeholders(value: string): string[] {
  return [...value.matchAll(/\{\{\s*([^},\s]+)[^}]*\}\}/g)]
    .map((match) => match[1]!)
    .sort();
}

function resolveFor(
  locale: string,
  key: Parameters<typeof messages.message>[0],
  options?: Record<string, unknown>,
) {
  const runtime = new PluginTranslationRuntime({
    getLocale: () => locale,
    subscribe: () => () => {},
  });
  try {
    const msg = options
      ? (
          messages.message as (
            k: string,
            o: Record<string, unknown>,
          ) => ReturnType<typeof messages.message>
        )(key, options)
      : (messages.message as (k: string) => ReturnType<typeof messages.message>)(
          key,
        );
    return runtime.resolve(msg, locale);
  } finally {
    runtime.dispose();
  }
}

const resources = messages.resources as unknown as Record<string, Resource>;
const en = flattenResource(resources.en!);
const ko = flattenResource(resources.ko!);
const ja = flattenResource(resources.ja!);

describe("usage-sidebar i18n", () => {
  test("defines en, ko, and ja resources", () => {
    expect(Object.keys(messages.resources).sort()).toEqual(["en", "ja", "ko"]);
  });

  test("has identical keys across locales", () => {
    expect([...ko.keys()].sort()).toEqual([...en.keys()].sort());
    expect([...ja.keys()].sort()).toEqual([...en.keys()].sort());
  });

  test("keeps placeholders identical across locales", () => {
    for (const [key, enValue] of en) {
      expect({ key, placeholders: placeholders(ko.get(key) ?? "") }).toEqual({
        key,
        placeholders: placeholders(enValue),
      });
      expect({ key, placeholders: placeholders(ja.get(key) ?? "") }).toEqual({
        key,
        placeholders: placeholders(enValue),
      });
    }
  });

  test("has no empty translations", () => {
    for (const [locale, map] of [
      ["en", en],
      ["ko", ko],
      ["ja", ja],
    ] as const) {
      for (const [key, value] of map) {
        expect({ locale, key, empty: value.trim().length === 0 }).toEqual({
          locale,
          key,
          empty: false,
        });
      }
    }
  });

  test("resolves localized plugin titles and sidebar labels", () => {
    expect(resolveFor("en", "plugin.title")).toBe("Usage Sidebar");
    expect(resolveFor("ko", "plugin.title")).toBe("사용량 사이드바");
    expect(resolveFor("ja", "plugin.title")).toBe("使用量サイドバー");

    expect(resolveFor("en", "sidebar.title")).toBe("Usage");
    expect(resolveFor("ko", "sidebar.title")).toBe("사용량");
    expect(resolveFor("ja", "sidebar.title")).toBe("使用量");
  });

  test("resolves localized dashboard mode labels and messages", () => {
    expect(resolveFor("en", "dashboard.usedMode")).toBe("Used %");
    expect(resolveFor("ko", "dashboard.usedMode")).toBe("사용 %");
    expect(resolveFor("ja", "dashboard.usedMode")).toBe("使用率");

    expect(resolveFor("en", "dashboard.remainingMode")).toBe("Remaining %");
    expect(resolveFor("ko", "dashboard.remainingMode")).toBe("남은 %");
    expect(resolveFor("ja", "dashboard.remainingMode")).toBe("残り %");

    expect(resolveFor("en", "dashboard.error", { message: "boom" })).toBe(
      "Could not load usage: boom",
    );
    expect(resolveFor("ko", "dashboard.error", { message: "boom" })).toBe(
      "사용량을 불러오지 못했습니다: boom",
    );
    expect(resolveFor("ja", "dashboard.error", { message: "boom" })).toBe(
      "使用量を読み込めませんでした: boom",
    );
  });

  test("resolves localized relative time and reset labels", () => {
    expect(resolveFor("en", "time.minutes", { count: 2 })).toBe("2m ago");
    expect(resolveFor("ko", "time.minutes", { count: 2 })).toBe("2분 전");
    expect(resolveFor("ja", "time.minutes", { count: 2 })).toBe("2分前");

    expect(resolveFor("en", "reset.soon")).toBe("<1m");
    expect(resolveFor("ko", "reset.soon")).toBe("<1분");
    expect(resolveFor("ja", "reset.soon")).toBe("<1分");
  });

  test("resolves localized settings labels", () => {
    expect(resolveFor("en", "settings.displayModeLabel")).toBe(
      "Percentage mode",
    );
    expect(resolveFor("ko", "settings.displayModeLabel")).toBe("표시 방식");
    expect(resolveFor("ja", "settings.displayModeLabel")).toBe("表示モード");

    expect(resolveFor("en", "settings.secondsOption", { seconds: 60 })).toBe(
      "60s",
    );
    expect(resolveFor("ko", "settings.secondsOption", { seconds: 60 })).toBe(
      "60초",
    );
    expect(resolveFor("ja", "settings.secondsOption", { seconds: 60 })).toBe(
      "60秒",
    );

    expect(resolveFor("en", "modal.expandLabel")).toBe(
      "Open full usage screen",
    );
    expect(resolveFor("ko", "modal.expandLabel")).toBe(
      "전체 사용량 화면 열기",
    );
    expect(resolveFor("ja", "modal.expandLabel")).toBe(
      "使用量画面を全画面で開く",
    );
  });

  test("resolves localized window period labels and pinned rename strings", () => {
    expect(resolveFor("en", "window.fiveHour")).toBe("5h");
    expect(resolveFor("ko", "window.fiveHour")).toBe("5시간");
    expect(resolveFor("ja", "window.fiveHour")).toBe("5時間");

    expect(resolveFor("en", "window.weekly")).toBe("Weekly");
    expect(resolveFor("ko", "window.weekly")).toBe("주간");
    expect(resolveFor("ja", "window.weekly")).toBe("週間");

    expect(resolveFor("en", "window.monthly")).toBe("Monthly");
    expect(resolveFor("ko", "window.monthly")).toBe("월간");
    expect(resolveFor("ja", "window.monthly")).toBe("月間");

    expect(resolveFor("en", "window.weeklyShort")).toBe("W");
    expect(resolveFor("ko", "window.weeklyShort")).toBe("주");
    expect(resolveFor("ja", "window.weeklyShort")).toBe("週");

    expect(resolveFor("en", "settings.showCompanionWeeklyLabel")).toBe(
      "Show weekly beside 5h limit",
    );
    expect(resolveFor("ko", "settings.showCompanionWeeklyLabel")).toBe(
      "5시간 제한 옆에 주간 사용량 표시",
    );
    expect(resolveFor("ja", "settings.showCompanionWeeklyLabel")).toBe(
      "5時間制限の横に週間使用量を表示",
    );

    expect(resolveFor("en", "settings.showCompanionWeeklyHint")).toBe(
      "Display the matching weekly percentage next to each pinned 5-hour meter.",
    );
    expect(resolveFor("ko", "settings.showCompanionWeeklyHint")).toBe(
      "고정된 5시간 사용량 옆에 같은 계정의 주간 퍼센트를 함께 표시합니다.",
    );
    expect(resolveFor("ja", "settings.showCompanionWeeklyHint")).toBe(
      "固定された5時間メーターの横に同じアカウントの週間パーセントを表示します。",
    );

    expect(
      resolveFor("en", "dashboard.renamePinLabel", { label: "Codex · Weekly" }),
    ).toBe("Rename Codex · Weekly");
    expect(
      resolveFor("ko", "dashboard.renamePinLabel", { label: "Codex · Weekly" }),
    ).toBe("Codex · Weekly 이름 변경");
    expect(
      resolveFor("ja", "dashboard.renamePinLabel", { label: "Codex · Weekly" }),
    ).toBe("Codex · Weekly の名前を変更");

    expect(resolveFor("en", "dashboard.renamePlaceholder")).toBe("Custom name");
    expect(resolveFor("ko", "dashboard.renamePlaceholder")).toBe("표시할 이름");
    expect(resolveFor("ja", "dashboard.renamePlaceholder")).toBe("表示名");

    expect(resolveFor("en", "dashboard.saveRenameLabel")).toBe("Save name");
    expect(resolveFor("ko", "dashboard.saveRenameLabel")).toBe("이름 저장");
    expect(resolveFor("ja", "dashboard.saveRenameLabel")).toBe("名前を保存");

    expect(resolveFor("en", "dashboard.resetRenameLabel")).toBe(
      "Reset to default name",
    );
    expect(resolveFor("ko", "dashboard.resetRenameLabel")).toBe(
      "기본 이름으로 복원",
    );
    expect(resolveFor("ja", "dashboard.resetRenameLabel")).toBe(
      "既定の名前に戻す",
    );

    expect(resolveFor("en", "dashboard.cancelRenameLabel")).toBe(
      "Cancel rename",
    );
    expect(resolveFor("ko", "dashboard.cancelRenameLabel")).toBe(
      "이름 변경 취소",
    );
    expect(resolveFor("ja", "dashboard.cancelRenameLabel")).toBe(
      "名前変更をキャンセル",
    );
  });

  test("falls back to English for unsupported locales", () => {
    expect(resolveFor("fr", "plugin.title")).toBe("Usage Sidebar");
  });
});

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

describe("prompt-suggestions i18n", () => {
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

  test("resolves localized plugin titles and action labels", () => {
    expect(resolveFor("en", "plugin.title")).toBe("Prompt Suggestions");
    expect(resolveFor("ko", "plugin.title")).toBe("예측 제안");
    expect(resolveFor("ja", "plugin.title")).toBe("予測サジェスト");

    for (const locale of ["en", "ko", "ja"]) {
      expect(resolveFor(locale, "action.accept").length).toBeGreaterThan(0);
      expect(resolveFor(locale, "action.regenerate").length).toBeGreaterThan(
        0,
      );
      expect(resolveFor(locale, "action.accept")).not.toBe(
        resolveFor(locale, "action.regenerate"),
      );
    }
  });

  test("resolves localized pill states and accessibility labels", () => {
    expect(resolveFor("en", "pill.loading")).toBe("Suggesting…");
    expect(resolveFor("ko", "pill.loading")).toBe("예측 중…");
    expect(resolveFor("ja", "pill.loading")).toBe("予測中…");

    for (const locale of ["en", "ko", "ja"]) {
      for (const key of [
        "pill.acceptLabel",
        "pill.dismissLabel",
        "pill.cancelLabel",
      ] as const) {
        expect(resolveFor(locale, key).length).toBeGreaterThan(0);
      }
    }

    expect(
      resolveFor("en", "pill.configureProvider", { provider: "OpenCode" }),
    ).toBe("Select model for OpenCode");
    expect(
      resolveFor("ko", "pill.configureProvider", { provider: "OpenCode" }),
    ).toBe("OpenCode 모델 지정 필요");
    expect(
      resolveFor("ja", "pill.configureProvider", { provider: "OpenCode" }),
    ).toBe("OpenCode のモデル設定が必要");
  });

  test("resolves localized settings labels and provider options", () => {
    expect(resolveFor("en", "settings.providerAutoOption", {
      model: "Haiku 5.5",
    })).toBe("Auto (Haiku 5.5)");
    expect(resolveFor("ko", "settings.providerAutoOption", {
      model: "Haiku 5.5",
    })).toBe("자동 (Haiku 5.5)");
    expect(resolveFor("ja", "settings.providerAutoOption", {
      model: "Haiku 5.5",
    })).toBe("自動 (Haiku 5.5)");

    expect(resolveFor("en", "settings.sectionProviders")).toBe(
      "Models by provider",
    );
    expect(resolveFor("ko", "settings.sectionProviders")).toBe(
      "제공자별 모델",
    );
    expect(resolveFor("ja", "settings.sectionProviders")).toBe(
      "プロバイダー別モデル",
    );

    expect(resolveFor("en", "settings.providerDisabledOption")).toBe(
      "Disabled",
    );
    expect(resolveFor("ko", "settings.providerDisabledOption")).toBe(
      "사용 안 함",
    );
    expect(resolveFor("ja", "settings.providerDisabledOption")).toBe(
      "無効",
    );

    expect(resolveFor("en", "settings.providerUnsetOption")).toBe(
      "Not set (configuration required)",
    );
    expect(
      resolveFor("en", "settings.providerUnconfiguredHint", {
        provider: "OpenCode Go",
      }),
    ).toContain("OpenCode Go");
    expect(
      resolveFor("ko", "settings.providerUnconfiguredHint", {
        provider: "OpenCode Go",
      }),
    ).toContain("OpenCode Go");
    expect(
      resolveFor("ja", "settings.providerUnconfiguredHint", {
        provider: "OpenCode Go",
      }),
    ).toContain("OpenCode Go");

    expect(resolveFor("en", "settings.timeoutOption", { seconds: 20 })).toBe(
      "20s",
    );
    expect(resolveFor("ko", "settings.timeoutOption", { seconds: 20 })).toBe(
      "20초",
    );
    expect(resolveFor("ja", "settings.timeoutOption", { seconds: 20 })).toBe(
      "20秒",
    );

    expect(resolveFor("en", "settings.generalTitle")).toBe("General");
    expect(resolveFor("ko", "settings.generalTitle")).toBe("일반");
    expect(resolveFor("ja", "settings.generalTitle")).toBe("一般");

    for (const locale of ["en", "ko", "ja"]) {
      expect(resolveFor(locale, "settings.shortcutHint")).toContain("Tab");
      expect(resolveFor(locale, "settings.shortcutHint")).toContain(
        "Settings → Shortcuts",
      );
    }
  });

  test("resolves localized toast messages", () => {
    for (const locale of ["en", "ko", "ja"]) {
      for (const key of [
        "toast.loadingSettings",
        "toast.saveFailed",
        "toast.regenerated",
        "toast.noSuggestion",
      ] as const) {
        expect(resolveFor(locale, key).length).toBeGreaterThan(0);
      }
    }
  });

  test("falls back to English for unsupported locales", () => {
    expect(resolveFor("fr", "plugin.title")).toBe("Prompt Suggestions");
  });
});

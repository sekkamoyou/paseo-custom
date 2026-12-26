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
  key: string,
  options?: Record<string, unknown>,
) {
  const runtime = new PluginTranslationRuntime({
    getLocale: () => locale,
    subscribe: () => () => {},
  });
  try {
    const message = (
      messages.message as (
        k: string,
        o?: Record<string, unknown>,
      ) => ReturnType<typeof messages.message>
    )(key, options);
    return runtime.resolve(message, locale);
  } finally {
    runtime.dispose();
  }
}

const resources = messages.resources as unknown as Record<string, Resource>;
const en = flattenResource(resources.en!);
const ko = flattenResource(resources.ko!);
const ja = flattenResource(resources.ja!);

describe("remote-preview i18n", () => {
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

  test("resolves localized titles and tabs", () => {
    expect(resolveFor("en", "plugin.title")).toBe("Remote Preview");
    expect(resolveFor("ko", "plugin.title")).toBe("Remote Preview");
    expect(resolveFor("ja", "plugin.title")).toBe("Remote Preview");

    expect(resolveFor("en", "plugin.filePanelTitle")).toBe("HTML Preview");
    expect(resolveFor("ko", "plugin.filePanelTitle")).toBe("HTML 미리보기");
    expect(resolveFor("ja", "plugin.filePanelTitle")).toBe("HTML プレビュー");

    expect(resolveFor("en", "tabs.tunnels")).toBe("Localhost & Tunnels");
    expect(resolveFor("ko", "tabs.tunnels")).toBe("로컬호스트 및 터널");
    expect(resolveFor("ja", "tabs.tunnels")).toBe("ローカルホストとトンネル");
  });

  test("resolves placeholders in preview, tunnels, and settings", () => {
    for (const locale of ["en", "ko", "ja"]) {
      expect(
        resolveFor(locale, "preview.skippedButton", { count: 3 }),
      ).toContain("3");
      expect(
        resolveFor(locale, "preview.meta", { count: 4, size: "12 KB" }),
      ).toContain("4");
      expect(
        resolveFor(locale, "preview.meta", { count: 4, size: "12 KB" }),
      ).toContain("12 KB");
      expect(
        resolveFor(locale, "tunnels.openUrlA11y", {
          url: "https://example.com",
        }),
      ).toContain("https://example.com");
      expect(
        resolveFor(locale, "settings.saveA11y", { label: "X" }),
      ).toContain("X");
      expect(
        resolveFor(locale, "settings.invalidRange", { min: 1, max: 25 }),
      ).toContain("25");
      expect(
        resolveFor(locale, "toast.invalidRange", { min: 2, max: 50 }),
      ).toContain("50");
    }
  });

  test("falls back to English for unsupported locales", () => {
    expect(resolveFor("fr", "plugin.commandOpen")).toBe("Open Remote Preview");
    expect(resolveFor("fr", "tunnels.privateBadge")).toBe("Private");
  });

  test("resolves composer pill preview labels", () => {
    expect(
      resolveFor("en", "pill.previewHtml", { name: "compare.html" }),
    ).toBe("Preview compare.html");
    expect(
      resolveFor("ko", "pill.previewHtml", { name: "compare.html" }),
    ).toBe("compare.html 미리보기");
    expect(
      resolveFor("ja", "pill.previewHtml", { name: "compare.html" }),
    ).toBe("compare.html をプレビュー");
    expect(
      resolveFor("en", "pill.previewTunnels", { name: "localhost:3000" }),
    ).toBe("Open localhost:3000 tunnels");
    expect(
      resolveFor("ko", "pill.previewTunnels", { name: "localhost:3000" }),
    ).toBe("localhost:3000 터널 열기");
    expect(
      resolveFor("ja", "pill.previewTunnels", { name: "localhost:3000" }),
    ).toBe("localhost:3000 のトンネルを開く");
    for (const locale of ["en", "ko", "ja"]) {
      expect(resolveFor(locale, "pill.dismissLabel").length).toBeGreaterThan(0);
    }
  });

  test("resolves per-device local-host labels and settings", () => {
    expect(resolveFor("en", "pill.hideLocalShort")).toBe("Hide locally");
    expect(resolveFor("ko", "pill.hideLocalShort")).toBe("로컬 숨김");
    expect(resolveFor("ja", "pill.hideLocalShort")).toBe("ローカル非表示");
    expect(resolveFor("en", "pill.dismissShort")).toBe("Dismiss");
    expect(resolveFor("ko", "pill.dismissShort")).toBe("닫기");
    expect(resolveFor("ja", "pill.dismissShort")).toBe("閉じる");
    expect(
      resolveFor("en", "pill.hideOnDeviceLabel", { host: "MacBook" }),
    ).toBe("Hide preview pill on this device for MacBook");
    expect(
      resolveFor("ko", "pill.hideOnDeviceLabel", { host: "MacBook" }),
    ).toBe("이 기기에서 MacBook의 미리보기 pill 숨기기");
    expect(
      resolveFor("ja", "pill.hideOnDeviceLabel", { host: "MacBook" }),
    ).toBe("このデバイスで MacBook のプレビューピルを隠す");

    for (const locale of ["en", "ko", "ja"]) {
      const toast = resolveFor(locale, "pill.hiddenOnDeviceToast", {
        host: "MacBook",
      });
      expect(toast).toContain("MacBook");
      expect(toast).toContain("Settings → Remote Preview");
      expect(resolveFor(locale, "settings.sectionDevice").length).toBeGreaterThan(0);
      expect(
        resolveFor(locale, "settings.hostLocalHint", { host: "MacBook" }),
      ).toContain("MacBook");
      expect(
        resolveFor(locale, "settings.mobileAlwaysRemoteHint").length,
      ).toBeGreaterThan(0);
      expect(resolveFor(locale, "settings.deviceOnlyHint").length).toBeGreaterThan(0);
    }
  });

  test("resolves dynamic asset loading and failure labels", () => {
    expect(resolveFor("en", "preview.loadingAssets", { count: 3 })).toBe(
      "Loading assets (3)...",
    );
    expect(resolveFor("ko", "preview.loadingAssets", { count: 3 })).toBe(
      "에셋 로딩 중 (3)...",
    );
    expect(resolveFor("ja", "preview.loadingAssets", { count: 3 })).toBe(
      "アセット読み込み中 (3)...",
    );
    expect(resolveFor("en", "preview.assetErrorsButton", { count: 2 })).toBe(
      "2 dynamic asset(s) failed to load",
    );
    expect(resolveFor("ko", "preview.assetErrorsButton", { count: 2 })).toBe(
      "동적 에셋 2개 로드 실패",
    );
    expect(resolveFor("ja", "preview.assetErrorsButton", { count: 2 })).toBe(
      "動的アセット 2件の読み込みに失敗",
    );
    expect(resolveFor("en", "preview.assetLoadFailed")).toBe(
      "Failed to load asset",
    );
    expect(resolveFor("ko", "preview.assetLoadFailed")).toBe(
      "에셋을 불러오지 못했습니다",
    );
    expect(resolveFor("ja", "preview.assetLoadFailed")).toBe(
      "アセットを読み込めませんでした",
    );
  });
});

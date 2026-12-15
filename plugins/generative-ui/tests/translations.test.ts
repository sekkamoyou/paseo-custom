import { describe, expect, test } from "bun:test";
import { PluginTranslationRuntime } from "@getpaseo/plugin/client/host";
import { messages } from "../client/i18n";

function flatten(
  resource: Record<string, unknown>,
  prefix = "",
  output: Record<string, string> = {},
): Record<string, string> {
  for (const [key, value] of Object.entries(resource)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") {
      output[fullKey] = value;
    } else if (value && typeof value === "object") {
      flatten(value as Record<string, unknown>, fullKey, output);
    }
  }
  return output;
}

function placeholders(value: string): string[] {
  return Array.from(value.matchAll(/\{\{\s*([^}\s]+)\s*\}\}/g))
    .map((match) => match[1])
    .sort();
}

function resolveFor(locale: string, key: string, options?: Record<string, unknown>) {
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

describe("generative-ui i18n", () => {
  test("defines en, ko, and ja resources with matching keys and placeholders", () => {
    const resources = messages.resources as unknown as Record<string, Record<string, unknown>>;
    expect(Object.keys(resources).sort()).toEqual(["en", "ja", "ko"]);

    const en = flatten(resources.en);
    const ko = flatten(resources.ko);
    const ja = flatten(resources.ja);

    expect(Object.keys(ko).sort()).toEqual(Object.keys(en).sort());
    expect(Object.keys(ja).sort()).toEqual(Object.keys(en).sort());

    for (const key of Object.keys(en)) {
      expect(placeholders(ko[key])).toEqual(placeholders(en[key]));
      expect(placeholders(ja[key])).toEqual(placeholders(en[key]));
      expect(ko[key].trim().length).toBeGreaterThan(0);
      expect(ja[key].trim().length).toBeGreaterThan(0);
    }
  });

  test("localizes the status pill and composer toggle labels", () => {
    for (const locale of ["en", "ko", "ja"]) {
      expect(resolveFor(locale, "composer.pillLabel")).toBe("Generative UI");
      expect(resolveFor(locale, "composer.toggleTitle")).toBe("Generative UI");
      expect(resolveFor(locale, "composer.statusOnA11y")).not.toBe(
        resolveFor(locale, "composer.statusOffA11y"),
      );
    }
    expect(resolveFor("en", "composer.statusOnA11y")).toBe(
      "Generative UI is on for this chat",
    );
    expect(resolveFor("en", "composer.statusOffA11y")).toBe(
      "Generative UI is off for this chat",
    );
  });

  test("does not keep legacy pill labels", () => {
    const resources = messages.resources as unknown as Record<string, Record<string, unknown>>;
    const en = flatten(resources.en);
    expect("composer.pillAuto" in en).toBe(false);
    expect("composer.pillOff" in en).toBe(false);
  });

  test("uses Generative UI naming consistently", () => {
    expect(resolveFor("en", "widget.building")).toBe("Building Generative UI…");
    expect(resolveFor("ko", "widget.building")).toBe("Generative UI 생성 중…");
    expect(resolveFor("ja", "widget.building")).toBe("Generative UI を生成中…");

    const resources = messages.resources as unknown as Record<string, Record<string, unknown>>;
    for (const locale of ["en", "ko", "ja"]) {
      const values = Object.values(flatten(resources[locale])).join("\n").toLowerCase();
      expect(values).not.toContain("interactive ui");
      expect(values).not.toContain("인터랙티브 ui");
      expect(values).not.toContain("インタラクティブ ui");
      expect(values).not.toContain("render_ui");
    }
  });

  test("interpolates placeholders", () => {
    expect(resolveFor("en", "settings.heightOption", { height: 760 })).toBe("760 px");
    expect(resolveFor("en", "settings.overridesCount", { count: 3 })).toBe(
      "3 chats use a per-chat override.",
    );
    expect(resolveFor("ko", "toast.overridesCleared", { count: 2 })).toContain("2");
    expect(resolveFor("ja", "toast.overridesCleared", { count: 2 })).toContain("2");
  });

  test("falls back to English for unsupported locales", () => {
    expect(resolveFor("fr", "plugin.settingsTitle")).toBe("Generative UI");
  });
});

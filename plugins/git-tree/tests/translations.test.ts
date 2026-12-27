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

describe("git-tree i18n", () => {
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

  test("resolves localized plugin titles and commands", () => {
    expect(resolveFor("en", "plugin.title")).toBe("Git Tree");
    expect(resolveFor("ko", "plugin.title")).toBe("Git Tree");
    expect(resolveFor("ja", "plugin.title")).toBe("Git Tree");
    expect(resolveFor("en", "plugin.commandOpen")).toBe("Open Git Tree");
    expect(resolveFor("ko", "plugin.commandOpen")).toBe("Git Tree 열기");
    expect(resolveFor("ja", "plugin.commandOpen")).toBe("Git Tree を開く");
  });

  test("resolves header, filter and tabs in every locale", () => {
    expect(resolveFor("en", "header.detachedHead")).toBe("HEAD · detached");
    expect(resolveFor("ko", "header.detachedHead")).toBe("HEAD · 분리됨");
    expect(resolveFor("ja", "header.detachedHead")).toBe("HEAD · 切断");

    expect(resolveFor("en", "filter.all")).toBe("All");
    expect(resolveFor("ko", "filter.all")).toBe("전체");
    expect(resolveFor("ja", "filter.all")).toBe("すべて");

    expect(resolveFor("en", "tabs.worktrees")).toBe("Worktrees");
    expect(resolveFor("ko", "tabs.worktrees")).toBe("워크트리");
    expect(resolveFor("ja", "tabs.worktrees")).toBe("ワークツリー");
  });

  test("resolves placeholders in filter, tree, detail, settings and time", () => {
    for (const locale of ["en", "ko", "ja"]) {
      expect(
        resolveFor(locale, "filter.worktreeChip", { name: "alpha" }),
      ).toContain("alpha");
      expect(
        resolveFor(locale, "repo.nestedHint", { name: "subapp" }),
      ).toContain("subapp");
      expect(
        resolveFor(locale, "repo.chipA11y", { name: "repo-b" }),
      ).toContain("repo-b");
      expect(
        resolveFor(locale, "tree.aheadShort", { count: 2 }),
      ).toContain("2");
      expect(
        resolveFor(locale, "tree.behindShort", { count: 3 }),
      ).toContain("3");
      expect(
        resolveFor(locale, "tree.folderA11y", { name: "feat" }),
      ).toContain("feat");
      expect(
        resolveFor(locale, "detail.filesTitle", { count: 4 }),
      ).toContain("4");
      expect(
        resolveFor(locale, "detail.statsFiles", { count: 4 }),
      ).toContain("4");
      expect(
        resolveFor(locale, "detail.insertions", { count: 12 }),
      ).toContain("12");
      expect(
        resolveFor(locale, "detail.deletions", { count: 3 }),
      ).toContain("3");
      expect(
        resolveFor(locale, "detail.toggleFileDiffA11y", { path: "a.txt" }),
      ).toContain("a.txt");
      expect(
        resolveFor(locale, "settings.saveA11y", { label: "X" }),
      ).toContain("X");
      expect(
        resolveFor(locale, "settings.invalidRange", { min: 25, max: 500 }),
      ).toContain("500");
      expect(
        resolveFor(locale, "settings.resetDismissedHint", { count: 2 }),
      ).toContain("2");
      expect(
        resolveFor(locale, "time.minutes", { count: 5 }),
      ).toContain("5");
    }
  });

  test("resolves localized detail and graph strings", () => {
    expect(resolveFor("en", "graph.loadMore")).toBe("Load more");
    expect(resolveFor("ko", "graph.loadMore")).toBe("더 불러오기");
    expect(resolveFor("ja", "graph.loadMore")).toBe("さらに読み込む");

    expect(resolveFor("en", "detail.copyHash")).toBe("Copy hash");
    expect(resolveFor("ko", "detail.copyHash")).toBe("해시 복사");
    expect(resolveFor("ja", "detail.copyHash")).toBe("ハッシュをコピー");

    expect(resolveFor("en", "detail.diffTruncated")).toBe(
      "Diff truncated to 1,200 lines / 200 KB.",
    );
    expect(resolveFor("ko", "detail.diffTruncated")).toContain("200 KB");
    expect(resolveFor("ja", "detail.diffTruncated")).toContain("200 KB");
  });

  test("resolves nested repository labels in every locale", () => {
    expect(resolveFor("en", "repo.nestedHint", { name: "subapp" })).toBe(
      "Nested repository: subapp",
    );
    expect(resolveFor("ko", "repo.nestedHint", { name: "subapp" })).toBe(
      "중첩 저장소: subapp",
    );
    expect(resolveFor("ja", "repo.nestedHint", { name: "subapp" })).toBe(
      "ネストされたリポジトリ: subapp",
    );

    expect(resolveFor("en", "repo.selectorLabel")).toBe(
      "Discovered repositories",
    );
    expect(resolveFor("ko", "repo.selectorLabel")).toBe("발견된 저장소");
    expect(resolveFor("ja", "repo.selectorLabel")).toBe(
      "検出されたリポジトリ",
    );

    expect(resolveFor("en", "repo.chipA11y", { name: "repo-b" })).toBe(
      "Switch to repository repo-b",
    );
    expect(resolveFor("ko", "repo.chipA11y", { name: "repo-b" })).toBe(
      "repo-b 저장소로 전환",
    );
    expect(resolveFor("ja", "repo.chipA11y", { name: "repo-b" })).toBe(
      "repo-b リポジトリに切り替え",
    );
  });

  test("resolves Explorer auto-pin setting labels in every locale", () => {
    expect(resolveFor("en", "settings.autoPinLabel")).toBe(
      "Auto-open in Explorer side panel",
    );
    expect(resolveFor("ko", "settings.autoPinLabel")).toBe(
      "탐색기 사이드 패널에 자동 열기",
    );
    expect(resolveFor("ja", "settings.autoPinLabel")).toBe(
      "エクスプローラーサイドパネルで自動的に開く",
    );

    expect(resolveFor("en", "settings.autoPinHint")).toContain(
      "nested repos",
    );
    expect(resolveFor("ko", "settings.autoPinHint")).toContain("중첩 저장소");
    expect(resolveFor("ja", "settings.autoPinHint")).toContain(
      "ネストされたリポジトリ",
    );

    expect(resolveFor("en", "settings.resetDismissedAction")).toBe("Reset");
    expect(resolveFor("ko", "settings.resetDismissedAction")).toBe("초기화");
    expect(resolveFor("ja", "settings.resetDismissedAction")).toBe(
      "リセット",
    );
  });

  test("falls back to English for unsupported locales", () => {
    expect(resolveFor("fr", "plugin.commandOpen")).toBe("Open Git Tree");
    expect(resolveFor("fr", "filter.all")).toBe("All");
    expect(resolveFor("fr", "tree.emptyLocal")).toBe("No local branches");
  });
});

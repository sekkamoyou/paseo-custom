import { expect, test } from "bun:test";
import { PluginTranslationRuntime } from "@getpaseo/plugin/client/host";
import { messages } from "../client/i18n";

test.each([
  ["en", "Split View", "Search sessions, projects, or hosts", "The destination workspace is unavailable on this host."],
  ["ko", "스플릿 뷰", "세션, 프로젝트 또는 호스트 검색", "이 호스트에서 대상 워크스페이스를 사용할 수 없습니다."],
  ["ja", "スプリットビュー", "セッション、プロジェクト、ホストを検索", "このホストでは分割先のワークスペースを利用できません。"],
] as const)("resolves the %s Split View translations", (locale, name, search, unavailable) => {
  const runtime = new PluginTranslationRuntime({
    getLocale: () => locale,
    subscribe: () => () => {},
  });
  try {
    expect(Object.keys(messages.resources[locale]).sort()).toEqual(Object.keys(messages.resources.en).sort());
    expect(runtime.resolve(messages.message("name"))).toBe(name);
    expect(runtime.resolve(messages.message("search"))).toBe(search);
    expect(runtime.resolve(messages.message("workspaceUnavailable"))).toBe(unavailable);
  } finally {
    runtime.dispose();
  }
});

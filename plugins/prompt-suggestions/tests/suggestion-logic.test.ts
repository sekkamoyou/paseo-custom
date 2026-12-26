import { describe, expect, test } from "bun:test";
import {
  DEFAULT_PROMPT_SUGGESTIONS_SETTINGS,
  ModelOptionSchema,
  PromptSuggestionsSettingsSchema,
  ProviderModelCatalogSchema,
  SuggestionStateSchema,
  promptSuggestionsSettings,
  suggestionDismissRpc,
  suggestionGetRpc,
  suggestionModelsListRpc,
  suggestionRegenerateRpc,
  suggestionWatchSubscription,
  type ModelOption,
} from "../shared/contracts";
import {
  buildSuggestionSystemPrompt,
  buildSuggestionUserPrompt,
  detectConversationLanguage,
  detectLanguageInText,
  extractRecentConversationTurns,
  isAutoSupportedProvider,
  isFastModelCandidate,
  isProviderErrorText,
  isSubagentAgent,
  normalizeProviderKey,
  parseSuggestionOutput,
  pickDefaultModelForProvider,
  pickFastestProviderModel,
  pickLightweightThinkingOptionId,
  resolveEffectiveLanguage,
  sanitizeSuggestionError,
} from "../shared/suggestion-logic";

function makeModel(
  value: string,
  overrides: Partial<ModelOption> = {},
): ModelOption {
  const [provider = "", ...rest] = value.split("/");
  const label = rest.join("/");
  return {
    value,
    label,
    provider,
    isFastCandidate: isFastModelCandidate(label),
    ...overrides,
  };
}

describe("contracts", () => {
  test("settings schema defaults match exported defaults", () => {
    expect(PromptSuggestionsSettingsSchema.parse({})).toEqual(
      DEFAULT_PROMPT_SUGGESTIONS_SETTINGS,
    );
    expect(DEFAULT_PROMPT_SUGGESTIONS_SETTINGS).toEqual({
      enabled: true,
      modelSelection: "auto",
      providerModels: {},
      language: "auto",
      showLoading: true,
      timeoutSec: 20,
    });
    expect(promptSuggestionsSettings.id).toBe("prompt-suggestions");
    expect(promptSuggestionsSettings.scope).toBe("host");
    expect(promptSuggestionsSettings.version).toBe(1);
  });

  test("settings schema validates ranges and languages", () => {
    expect(
      PromptSuggestionsSettingsSchema.safeParse({ timeoutSec: 4 }).success,
    ).toBe(false);
    expect(
      PromptSuggestionsSettingsSchema.safeParse({ timeoutSec: 46 }).success,
    ).toBe(false);
    expect(
      PromptSuggestionsSettingsSchema.safeParse({ language: "fr" }).success,
    ).toBe(false);
    expect(
      PromptSuggestionsSettingsSchema.parse({
        timeoutSec: 30,
        language: "ko",
        enabled: false,
      }),
    ).toMatchObject({
      timeoutSec: 30,
      language: "ko",
      enabled: false,
      modelSelection: "auto",
      showLoading: true,
    });
  });

  test("RPC and subscription contracts use the expected names and shapes", () => {
    expect(suggestionGetRpc.name).toBe("suggestions.get");
    expect(suggestionDismissRpc.name).toBe("suggestions.dismiss");
    expect(suggestionRegenerateRpc.name).toBe("suggestions.regenerate");
    expect(suggestionModelsListRpc.name).toBe("suggestions.models.list");
    expect(suggestionWatchSubscription.name).toBe("suggestions.watch");

    expect(
      SuggestionStateSchema.parse({
        agentId: "agent-1",
        status: "idle",
        suggestion: null,
        updatedAt: null,
        modelUsed: null,
        error: null,
      }),
    ).toMatchObject({
      provider: null,
      providerLabel: null,
    });
    expect(
      SuggestionStateSchema.parse({
        agentId: "agent-1",
        status: "unconfigured",
        suggestion: null,
        updatedAt: null,
        modelUsed: null,
        error: null,
        provider: "opencode",
        providerLabel: "OpenCode Go",
      }).status,
    ).toBe("unconfigured");
    expect(
      ModelOptionSchema.parse({
        value: "claude/claude-haiku",
        label: "Claude · Haiku",
        provider: "claude",
        isFastCandidate: true,
        legacy: false,
        description: "Fastest for quick answers",
        thinkingOptionIds: ["off", "low"],
      }).thinkingOptionIds,
    ).toEqual(["off", "low"]);
    expect(
      ProviderModelCatalogSchema.parse({
        provider: "claude",
        label: "Claude",
        hasAutoDefault: true,
        autoModelValue: "claude/claude-haiku-5-5",
        autoModelLabel: "Haiku 5.5",
        models: [],
      }).hasAutoDefault,
    ).toBe(true);
  });
});

describe("extractRecentConversationTurns", () => {
  test("filters non-message entries and supports wrapped and direct entries", () => {
    const turns = extractRecentConversationTurns([
      null,
      42,
      "nope",
      { type: "tool_call", text: "ignored" },
      { type: "reasoning", text: "thinking" },
      { item: { type: "user_message", text: "Hello there" } },
      { item: { type: "assistant_message", text: "Hi! How can I help?" } },
      { item: { type: "user_message", text: "   " } },
      { item: { type: "assistant_message", text: 123 } },
      { type: "user_message", text: "Fix the tests" },
      { item: { type: "assistant_message", text: "Sure, fixed." } },
    ]);

    expect(turns).toEqual([
      { role: "user", text: "Hello there" },
      { role: "assistant", text: "Hi! How can I help?" },
      { role: "user", text: "Fix the tests" },
      { role: "assistant", text: "Sure, fixed." },
    ]);
  });

  test("strips fenced code blocks and collapses excessive whitespace", () => {
    const turns = extractRecentConversationTurns([
      {
        item: {
          type: "assistant_message",
          text: "Run this:\n```ts\nconst secret = 1;\nconsole.log(secret);\n```\n\n\nThen check   the output.",
        },
      },
      {
        item: {
          type: "assistant_message",
          text: "Start\n```json\n{\"a\":1}",
        },
      },
    ]);

    expect(turns).toHaveLength(2);
    expect(turns[0]!.text).toBe("Run this: [code] Then check the output.");
    expect(turns[0]!.text).not.toContain("console.log");
    expect(turns[1]!.text).toBe("Start [code]");
  });

  test("keeps only the most recent messages up to maxMessages", () => {
    const entries = [
      { type: "user_message", text: "1" },
      { type: "assistant_message", text: "2" },
      { type: "user_message", text: "3" },
      { type: "assistant_message", text: "4" },
      { type: "user_message", text: "5" },
      { type: "assistant_message", text: "6" },
      { type: "user_message", text: "7" },
      { type: "assistant_message", text: "8" },
    ];

    expect(
      extractRecentConversationTurns(entries, 3).map((turn) => turn.text),
    ).toEqual(["6", "7", "8"]);
  });

  test("trims the character budget from oldest to newest and keeps the latest assistant", () => {
    const entries = [
      { type: "user_message", text: "a".repeat(100) },
      { type: "assistant_message", text: "b".repeat(100) },
      { type: "user_message", text: "c".repeat(100) },
      { type: "assistant_message", text: "d".repeat(100) },
    ];

    const turns = extractRecentConversationTurns(entries, 6, 250);
    expect(turns.map((turn) => turn.role)).toEqual(["user", "assistant"]);
    expect(turns[0]!.text).toBe("c".repeat(100));
    expect(turns[1]!.text).toBe("d".repeat(100));
    expect(
      turns.reduce((total, turn) => total + turn.text.length, 0),
    ).toBeLessThanOrEqual(250);
  });

  test("preserves and truncates the latest assistant message when it exceeds the budget", () => {
    const entries = [
      { type: "user_message", text: "short" },
      { type: "assistant_message", text: "x".repeat(300) },
    ];

    const turns = extractRecentConversationTurns(entries, 6, 120);
    expect(turns).toHaveLength(1);
    expect(turns[0]!.role).toBe("assistant");
    expect(turns[0]!.text.length).toBeLessThanOrEqual(120);
    expect(turns[0]!.text.length).toBeGreaterThan(0);
  });

  test("returns an empty list for empty or unusable entries", () => {
    expect(extractRecentConversationTurns([])).toEqual([]);
    expect(
      extractRecentConversationTurns([{ type: "tool_call" }, null, "x"]),
    ).toEqual([]);
    expect(
      extractRecentConversationTurns(
        [{ type: "user_message", text: "hello" }],
        0,
      ),
    ).toEqual([]);
    expect(
      extractRecentConversationTurns(
        [{ type: "user_message", text: "hello" }],
        6,
        0,
      ),
    ).toEqual([]);
  });

  test("strips internal paseo-message tags from conversation text", () => {
    const turns = extractRecentConversationTurns([
      {
        item: {
          type: "user_message",
          text: '<paseo-message kind="agent-message" message-id="1" source-agent-id="a" source-agent-title="Helper" length="42"/> 이 버그 좀 봐줘',
        },
      },
      {
        item: {
          type: "assistant_message",
          text: '여기 확인해볼게요. <paseo-message kind="agent-message" message-id="2"/>',
        },
      },
    ]);

    expect(turns[0]!.text).toBe("이 버그 좀 봐줘");
    expect(turns[1]!.text).toBe("여기 확인해볼게요.");
  });
});

describe("fast model selection", () => {
  test("detects fast and lightweight model keywords", () => {
    expect(isFastModelCandidate("claude-3-5-haiku-20241022")).toBe(true);
    expect(isFastModelCandidate("gemini-2.5-flash")).toBe(true);
    expect(isFastModelCandidate("gpt-4o-mini")).toBe(true);
    expect(isFastModelCandidate("gpt-4.1-nano")).toBe(true);
    expect(isFastModelCandidate("gemini-2.5-flash-lite")).toBe(true);
    expect(isFastModelCandidate("custom-fast-model")).toBe(true);
    expect(isFastModelCandidate("tiny-small")).toBe(true);

    expect(isFastModelCandidate("claude-sonnet-4")).toBe(false);
    expect(isFastModelCandidate("gemini-2.5-pro")).toBe(false);
    expect(isFastModelCandidate("claude-sonnet-4", "Claude Haiku")).toBe(true);
    expect(isFastModelCandidate("custom", "Fast Mini")).toBe(true);
    expect(isFastModelCandidate("")).toBe(false);
  });

  test("prefers fast keyword models over heavier models", () => {
    const models = [
      makeModel("claude/claude-sonnet-4"),
      makeModel("openai/gpt-4o"),
      makeModel("openai/gpt-4o-mini"),
    ];
    expect(pickFastestProviderModel(models)).toBe("openai/gpt-4o-mini");
  });

  test("prefers the matching provider slightly on ties between fast models", () => {
    const tie = [
      makeModel("claude/claude-haiku-4-5"),
      makeModel("openai/gpt-4o-mini"),
      makeModel("google/gemini-2.5-flash"),
    ];
    expect(pickFastestProviderModel(tie)).toBe("claude/claude-haiku-4-5");
    expect(pickFastestProviderModel(tie, "openai")).toBe(
      "openai/gpt-4o-mini",
    );
    expect(pickFastestProviderModel(tie, "google")).toBe(
      "google/gemini-2.5-flash",
    );
    expect(pickFastestProviderModel(tie, "claude")).toBe(
      "claude/claude-haiku-4-5",
    );
    expect(pickFastestProviderModel(tie, "missing")).toBe(
      "claude/claude-haiku-4-5",
    );
  });

  test("a fast model beats a non-fast model of the preferred provider", () => {
    const mixed = [
      makeModel("claude/claude-sonnet-4"),
      makeModel("google/gemini-2.5-flash"),
    ];
    expect(pickFastestProviderModel(mixed, "claude")).toBe(
      "google/gemini-2.5-flash",
    );
  });

  test("respects the isFastCandidate flag", () => {
    const flagged: ModelOption[] = [
      {
        value: "custom/fast-model",
        label: "Custom",
        provider: "custom",
        isFastCandidate: true,
      },
      {
        value: "claude/claude-sonnet",
        label: "Sonnet",
        provider: "claude",
        isFastCandidate: false,
      },
    ];
    expect(pickFastestProviderModel(flagged, "claude")).toBe(
      "custom/fast-model",
    );
  });

  test("falls back to the first available model when none match fast keywords", () => {
    const slow = [
      makeModel("claude/claude-opus-4"),
      makeModel("openai/gpt-4o"),
    ];
    expect(pickFastestProviderModel(slow)).toBe("claude/claude-opus-4");
    expect(pickFastestProviderModel(slow, "openai")).toBe(
      "claude/claude-opus-4",
    );
  });

  test("returns null for an empty model list", () => {
    expect(pickFastestProviderModel([])).toBeNull();
    expect(pickFastestProviderModel([], "claude")).toBeNull();
  });
});

describe("provider model selection", () => {
  test("normalizes provider keys and detects auto-supported families", () => {
    expect(normalizeProviderKey("  Claude/Claude-Haiku-5-5 ")).toBe(
      "claude",
    );
    expect(normalizeProviderKey("Codex-Alt/gpt-6-luna")).toBe(
      "codex-alt",
    );
    expect(normalizeProviderKey("OpenCode/gpt-6")).toBe("opencode");
    expect(normalizeProviderKey("")).toBe("");

    for (const provider of [
      "claude",
      "claude-enterprise",
      "codex",
      "codex-alt",
      "antigravity",
      "gemini",
      "gemini-pro",
    ]) {
      expect(isAutoSupportedProvider(provider)).toBe(true);
    }
    for (const provider of [
      "opencode",
      "copilot",
      "pi",
      "omp",
      "mistral-vibe",
      "muse",
      "openai",
      "unknown",
      "",
    ]) {
      expect(isAutoSupportedProvider(provider)).toBe(false);
    }
  });

  test("claude picks the latest non-legacy Haiku and falls back to legacy", () => {
    const claudeModels: ModelOption[] = [
      makeModel("claude/claude-haiku-4-5", {
        label: "Haiku 4.5",
        legacy: true,
      }),
      makeModel("claude/claude-haiku-5-5", {
        label: "Haiku 5.5",
        thinkingOptionIds: ["medium", "low", "off"],
      }),
      makeModel("claude/claude-sonnet-4-6", { label: "Sonnet 4.6" }),
    ];
    const picked = pickDefaultModelForProvider("claude", claudeModels);
    expect(picked?.value).toBe("claude/claude-haiku-5-5");
    expect(pickDefaultModelForProvider("claude-enterprise", claudeModels)?.value).toBe(
      "claude/claude-haiku-5-5",
    );
    expect(pickLightweightThinkingOptionId(picked)).toBe("off");

    const currentHaikuVersions = [
      makeModel("claude/claude-haiku-4-5", { label: "Haiku 4.5" }),
      makeModel("claude/claude-haiku-5-5", { label: "Haiku 5.5" }),
    ];
    expect(
      pickDefaultModelForProvider("claude", currentHaikuVersions)?.value,
    ).toBe("claude/claude-haiku-5-5");

    const nonLegacyBeatsLegacyVersion = [
      makeModel("claude/claude-haiku-4-5", { label: "Haiku 4.5" }),
      makeModel("claude/claude-haiku-5-5", {
        label: "Haiku 5.5",
        legacy: true,
      }),
    ];
    expect(
      pickDefaultModelForProvider("claude", nonLegacyBeatsLegacyVersion)
        ?.value,
    ).toBe("claude/claude-haiku-4-5");

    const legacyOnly = [
      makeModel("claude/claude-haiku-4-5", {
        label: "Haiku 4.5",
        legacy: true,
      }),
      makeModel("claude/claude-haiku-5-5", {
        label: "Haiku 5.5",
        legacy: true,
      }),
    ];
    expect(
      pickDefaultModelForProvider("claude", legacyOnly)?.value,
    ).toBe("claude/claude-haiku-5-5");
  });

  test("codex prefers mini, then luna/nano/spark, then sol/fast, with version ordering", () => {
    const codexModels: ModelOption[] = [
      makeModel("codex/gpt-6.2-sol", { label: "GPT-6.2-Sol" }),
      makeModel("codex/gpt-5.6-luna", {
        label: "GPT-5.6-Luna",
        legacy: true,
      }),
      makeModel("codex/gpt-6-luna", { label: "GPT-6-Luna" }),
    ];
    expect(pickDefaultModelForProvider("codex", codexModels)?.value).toBe(
      "codex/gpt-6-luna",
    );
    expect(
      pickDefaultModelForProvider("codex-alt", codexModels)?.value,
    ).toBe("codex/gpt-6-luna");

    const miniModels: ModelOption[] = [
      makeModel("codex/gpt-5-mini", { label: "GPT-5 mini", legacy: true }),
      makeModel("codex/gpt-6-mini", { label: "GPT-6 mini" }),
      makeModel("codex/gpt-6-luna", { label: "GPT-6-Luna" }),
      makeModel("codex/gpt-6.2-sol", { label: "GPT-6.2-Sol" }),
    ];
    expect(pickDefaultModelForProvider("codex", miniModels)?.value).toBe(
      "codex/gpt-6-mini",
    );

    const lunaVersions: ModelOption[] = [
      makeModel("codex/gpt-5.6-luna", { label: "GPT-5.6-Luna" }),
      makeModel("codex/gpt-6-luna", { label: "GPT-6-Luna" }),
    ];
    expect(
      pickDefaultModelForProvider("codex", lunaVersions)?.value,
    ).toBe("codex/gpt-6-luna");

    const solModels: ModelOption[] = [
      makeModel("codex/gpt-6.3-astra", { label: "GPT-6.3-Astra" }),
      makeModel("codex/gpt-6.2-sol", { label: "GPT-6.2-Sol" }),
    ];
    expect(pickDefaultModelForProvider("codex", solModels)?.value).toBe(
      "codex/gpt-6.2-sol",
    );

    const legacyTiers: ModelOption[] = [
      makeModel("codex/gpt-5.6-luna", {
        label: "GPT-5.6-Luna",
        legacy: true,
      }),
      makeModel("codex/gpt-5-mini", {
        label: "GPT-5 mini",
        legacy: true,
      }),
    ];
    expect(
      pickDefaultModelForProvider("codex", legacyTiers)?.value,
    ).toBe("codex/gpt-5-mini");
  });

  test("antigravity prefers Gemini flash-lite, flash, helium, then hydrogen and excludes third-party/orchestrator models", () => {
    const geminiModels: ModelOption[] = [
      makeModel("antigravity/gemini-4-hydrogen", {
        label: "Gemini 4 Hydrogen",
      }),
      makeModel("antigravity/gemini-helium", { label: "Gemini Helium" }),
      makeModel("antigravity/gemini-4-neon", { label: "Gemini 4 Neon" }),
      makeModel("antigravity/gemini-4-carbon", {
        label: "Gemini 4 Carbon",
      }),
      makeModel("antigravity/gemini-pro-orchestrator", {
        label: "Gemini Pro Orchestrator",
      }),
      makeModel("antigravity/claude-sonnet-4-6", {
        label: "Claude Sonnet 4.6",
      }),
      makeModel("antigravity/claude-opus-4-6", {
        label: "Claude Opus 4.6",
      }),
      makeModel("antigravity/gpt-6-sol", { label: "GPT-6 Sol" }),
    ];
    expect(
      pickDefaultModelForProvider("antigravity", geminiModels)?.value,
    ).toBe("antigravity/gemini-helium");
    expect(
      pickDefaultModelForProvider("gemini", geminiModels)?.value,
    ).toBe("antigravity/gemini-helium");

    const flashModels: ModelOption[] = [
      makeModel("antigravity/gemini-2.5-flash", {
        label: "Gemini 2.5 Flash",
      }),
      makeModel("antigravity/gemini-2.5-flash-lite", {
        label: "Gemini 2.5 Flash-Lite",
      }),
      makeModel("antigravity/gemini-helium", { label: "Gemini Helium" }),
    ];
    expect(
      pickDefaultModelForProvider("antigravity", flashModels)?.value,
    ).toBe("antigravity/gemini-2.5-flash-lite");
    expect(
      pickDefaultModelForProvider("antigravity", flashModels.slice(0, 1).concat(flashModels.slice(2)))?.value,
    ).toBe("antigravity/gemini-2.5-flash");

    const hydrogenOnly: ModelOption[] = [
      makeModel("antigravity/gemini-4-hydrogen", {
        label: "Gemini 4 Hydrogen",
      }),
      makeModel("antigravity/gemini-4-neon", { label: "Gemini 4 Neon" }),
      makeModel("antigravity/claude-sonnet-4", {
        label: "Claude Sonnet 4",
      }),
      makeModel("antigravity/gemini-pro-orchestrator", {
        label: "Gemini Pro Orchestrator",
      }),
    ];
    expect(
      pickDefaultModelForProvider("antigravity", hydrogenOnly)?.value,
    ).toBe("antigravity/gemini-4-hydrogen");

    const excludedOnly: ModelOption[] = [
      makeModel("antigravity/claude-sonnet-4", {
        label: "Claude Sonnet 4",
      }),
      makeModel("antigravity/gpt-6-sol", { label: "GPT-6 Sol" }),
      makeModel("antigravity/gemini-pro-orchestrator", {
        label: "Gemini Pro Orchestrator",
      }),
    ];
    expect(
      pickDefaultModelForProvider("antigravity", excludedOnly),
    ).toBeNull();
  });

  test("opencode and unknown providers never auto-pick", () => {
    const opencodeModels: ModelOption[] = [
      makeModel("opencode/gpt-6.1-codex-mini", {
        label: "GPT-6.1-Codex-Mini",
      }),
      makeModel("opencode/claude-haiku-5-5", {
        label: "Claude Haiku 5.5",
      }),
    ];
    expect(
      pickDefaultModelForProvider("opencode", opencodeModels),
    ).toBeNull();
    expect(
      pickDefaultModelForProvider("copilot", opencodeModels),
    ).toBeNull();
    expect(pickDefaultModelForProvider("unknown", [])).toBeNull();
    expect(
      pickDefaultModelForProvider("opencode", []),
    ).toBeNull();
  });

  test("pickLightweightThinkingOptionId prefers off, then low, else undefined", () => {
    expect(
      pickLightweightThinkingOptionId({
        thinkingOptionIds: ["medium", "off", "low"],
      }),
    ).toBe("off");
    expect(
      pickLightweightThinkingOptionId({
        thinkingOptionIds: ["medium", "low", "high"],
      }),
    ).toBe("low");
    expect(
      pickLightweightThinkingOptionId({
        thinkingOptionIds: ["medium", "high"],
      }),
    ).toBeUndefined();
    expect(
      pickLightweightThinkingOptionId({ thinkingOptionIds: [] }),
    ).toBeUndefined();
    expect(pickLightweightThinkingOptionId(null)).toBeUndefined();
    expect(pickLightweightThinkingOptionId(undefined)).toBeUndefined();
  });
});

describe("subagent detection", () => {
  test("isSubagentAgent detects background, parent ids, parent agent, and parent labels", () => {
    expect(isSubagentAgent(null)).toBe(false);
    expect(isSubagentAgent(undefined)).toBe(false);
    expect(isSubagentAgent({})).toBe(false);
    expect(
      isSubagentAgent({
        background: false,
        parentAgentId: null,
        parentAgent: null,
        labels: {},
      }),
    ).toBe(false);
    expect(isSubagentAgent({ background: true })).toBe(true);
    expect(isSubagentAgent({ parentAgentId: "parent-1" })).toBe(true);
    expect(isSubagentAgent({ parentAgentId: "   " })).toBe(false);
    expect(isSubagentAgent({ parentAgent: { id: "parent-1" } })).toBe(true);
    expect(
      isSubagentAgent({
        labels: { "paseo.parent-agent-id": "parent-1" },
      }),
    ).toBe(true);
    expect(
      isSubagentAgent({ labels: { "paseo.parent-agent-id": "   " } }),
    ).toBe(false);
  });
});

describe("conversation language detection", () => {
  test("detects script dominance in mixed-language single messages", () => {
    expect(detectLanguageInText("안녕하세요가 'hello'가 맞아?")).toBe("ko");
    expect(detectLanguageInText("Does '안녕하세요' mean hello?")).toBe("en");
    expect(
      detectLanguageInText("「안녕하세요」は日本語で何という意味ですか？"),
    ).toBe("ja");

    expect(
      detectConversationLanguage([
        { role: "user", text: "안녕하세요가 'hello'가 맞아?" },
      ]),
    ).toBe("ko");
    expect(
      detectConversationLanguage([
        { role: "user", text: "Does '안녕하세요' mean hello?" },
      ]),
    ).toBe("en");
    expect(
      detectConversationLanguage([
        {
          role: "user",
          text: "「안녕하세요」は日本語で何という意味ですか？",
        },
      ]),
    ).toBe("ja");
  });

  test("does not strip English contractions as quotes", () => {
    expect(detectConversationLanguage([
      { role: "user", text: "don't break it's fine" },
    ])).toBe("en");
    expect(detectLanguageInText("don't break it's fine")).toBe("en");
  });

  test("strips quoted snippets, inline code, URLs, and file paths", () => {
    expect(detectLanguageInText('He said "안녕하세요" today')).toBe("en");
    expect(detectLanguageInText("She wrote “한국어 문장” here")).toBe("en");
    expect(detectLanguageInText("『안녕하세요』 is what it says")).toBe("en");
    expect(detectLanguageInText("Use `npm run typecheck` please")).toBe("en");
    expect(
      detectLanguageInText("check https://example.com/한국어/문서 now"),
    ).toBe("en");
    expect(detectLanguageInText("경로 /Users/a/b/c.ts 확인")).toBe("ko");
  });

  test("falls back to quote-preserving normalization for quote-only messages", () => {
    expect(detectLanguageInText('"안녕하세요"')).toBe("ko");
    expect(detectLanguageInText('"hello"')).toBe("en");
    expect(detectLanguageInText("『こんにちは』")).toBe("ja");
  });

  test("handles Japanese mixed with English", () => {
    expect(
      detectConversationLanguage([
        {
          role: "user",
          text: "このエラーを直して。TypeError が消えない",
        },
      ]),
    ).toBe("ja");
  });

  test("handles Korean mixed with English errors and code", () => {
    expect(detectLanguageInText("이 에러 좀 고쳐줘")).toBe("ko");
    expect(
      detectLanguageInText(
        "`TypeError` 이 에러 좀 고쳐줘\n```ts\nthrow new Error('Something went wrong in the module');\n```",
      ),
    ).toBe("ko");
  });

  test("prefers a pure East Asian final line after pasted English errors", () => {
    expect(
      detectLanguageInText(
        "Invalid combo for keybinding accept: Alt+Right\n\n뭐하냐 니?",
      ),
    ).toBe("ko");
    expect(
      detectConversationLanguage([
        {
          role: "user",
          text: "Invalid combo for keybinding accept: Alt+Right\n\n뭐하냐 니?",
        },
      ]),
    ).toBe("ko");
    expect(
      detectLanguageInText("Some error log line\n\nこのバグ直して"),
    ).toBe("ja");
  });

  test("walks user turns from newest to oldest for mid-chat language switches", () => {
    expect(
      detectConversationLanguage([
        { role: "user", text: "이거 고쳐줘" },
        { role: "assistant", text: "수정했습니다." },
        { role: "user", text: "次はテストを追加して" },
      ]),
    ).toBe("ja");
    expect(
      detectConversationLanguage([
        { role: "user", text: "이거 고쳐줘" },
        { role: "assistant", text: "수정했습니다." },
        { role: "user", text: "Now add unit tests please" },
      ]),
    ).toBe("en");
  });

  test("falls back to newest assistant turns when user turns are indeterminate", () => {
    expect(
      detectConversationLanguage([
        { role: "user", text: "123 456 ?!" },
        { role: "user", text: "🙂" },
        { role: "assistant", text: "수정했습니다." },
      ]),
    ).toBe("ko");
    expect(
      detectConversationLanguage([
        { role: "user", text: "..." },
        { role: "assistant", text: "修正しました。" },
      ]),
    ).toBe("ja");
    expect(
      detectConversationLanguage([
        { role: "user", text: "🙂" },
        { role: "assistant", text: "수정했습니다." },
        { role: "assistant", text: "Fixed it in the repository." },
      ]),
    ).toBe("en");
  });

  test("ignores fenced code blocks, inline code, and agent-response blocks", () => {
    expect(
      detectConversationLanguage([
        {
          role: "user",
          text: "check <agent-response>한국어 내부 응답</agent-response>",
        },
        { role: "assistant", text: "I'll take a look." },
      ]),
    ).toBe("en");
    expect(
      detectConversationLanguage([
        {
          role: "user",
          text: "```ts\n// 한국어 주석\nconst error = '한국어';\n```",
        },
        { role: "assistant", text: "🤖" },
      ]),
    ).toBe("auto");
    expect(
      detectConversationLanguage([
        { role: "user", text: "`한국어 코드`" },
        { role: "assistant", text: "👍" },
      ]),
    ).toBe("auto");
  });

  test("ignores an English agent-response block when the user wrote Korean", () => {
    const turns = [
      { role: "user" as const, text: "이 부분 좀 봐줘" },
      {
        role: "assistant" as const,
        text: "<agent-response>This response is entirely in English. Check src/app.ts and run npm test.</agent-response>",
      },
    ];
    expect(detectConversationLanguage(turns)).toBe("ko");
  });

  test("returns auto for empty, emoji, and numeric-only conversations", () => {
    expect(detectConversationLanguage([])).toBe("auto");
    expect(detectLanguageInText("")).toBeNull();
    expect(detectLanguageInText("🙂🎉")).toBeNull();
    expect(detectLanguageInText("12345")).toBeNull();
    expect(
      detectConversationLanguage([
        { role: "user", text: "🙂" },
        { role: "assistant", text: "123" },
      ]),
    ).toBe("auto");
  });

  test("resolveEffectiveLanguage respects explicit overrides and resolves auto", () => {
    const koreanTurns = [
      { role: "user" as const, text: "테스트를 실행해줘" },
    ];
    const englishTurns = [
      { role: "user" as const, text: "Does '안녕하세요' mean hello?" },
    ];
    expect(resolveEffectiveLanguage("en", koreanTurns)).toBe("en");
    expect(resolveEffectiveLanguage("ja", koreanTurns)).toBe("ja");
    expect(
      resolveEffectiveLanguage("ko", [{ role: "user", text: "run tests" }]),
    ).toBe("ko");
    expect(resolveEffectiveLanguage("auto", koreanTurns)).toBe("ko");
    expect(resolveEffectiveLanguage("auto", englishTurns)).toBe("en");
    expect(
      resolveEffectiveLanguage("auto", [{ role: "user", text: "🙂" }]),
    ).toBe("auto");
  });
});

describe("prompt building", () => {
  test("buildSuggestionSystemPrompt keeps concise auto instructions", () => {
    const auto = buildSuggestionSystemPrompt("auto");
    expect(auto).toContain("NONE");
    expect(auto).toMatch(/Do NOT use any tools/i);
    expect(auto).toMatch(/quotes|code fences|markdown/i);
    expect(auto).toContain("Match the user's primary language strictly.");
    expect(auto).toMatch(/match the user's tone/i);
    expect(auto).toContain("10–45");
    expect(auto).toMatch(
      /single short, casual, natural follow-up prompt/i,
    );
    expect(auto).toMatch(/never multi-sentence instructions/i);
    expect(auto).not.toContain("Korean");
  });

  test("buildSuggestionUserPrompt formats recent turns and asks for a short natural prompt", () => {
    const prompt = buildSuggestionUserPrompt(
      [
        { role: "user", text: "Add tests" },
        { role: "assistant", text: "Added tests." },
      ],
      "auto",
    );
    expect(prompt).toContain("User: Add tests");
    expect(prompt).toContain("Assistant: Added tests.");
    expect(prompt).toMatch(/single most likely next user prompt/i);
    expect(prompt).toMatch(
      /single short, casual, natural English follow-up prompt/i,
    );
    expect(prompt).toContain("10–50");
    expect(prompt).toContain(
      "Do NOT use Korean, Japanese, or any other language; write strictly in natural English.",
    );
    expect(prompt).toContain("NONE");

    const indeterminate = buildSuggestionUserPrompt(
      [{ role: "user", text: "🙂" }],
      "auto",
    );
    expect(indeterminate).toContain(
      "Match the user's primary language strictly.",
    );
    expect(indeterminate).toContain("10–45");
  });

  test("Japanese prompts are native Japanese and explicitly forbid other languages", () => {
    const system = buildSuggestionSystemPrompt("ja");
    expect(system).toContain("日本語");
    expect(system).toContain(
      "韓国語・英語など他の言語は一切使わず、必ず自然な日本語のみで出力してください。",
    );
    expect(system).toContain("10–40");
    expect(system).toContain("NONE");
    expect(system).not.toContain("You predict");
    expect(system).not.toContain("Do NOT");

    const japaneseTurns = [
      { role: "user" as const, text: "このエラーを直して" },
      { role: "assistant" as const, text: "修正しました。" },
    ];
    const user = buildSuggestionUserPrompt(japaneseTurns, "auto");
    expect(user).toContain("最近の会話:");
    expect(user).toContain("ユーザー: このエラーを直して");
    expect(user).toContain("アシスタント: 修正しました。");
    expect(user).toContain("日本語");
    expect(user).toContain(
      "韓国語・英語など他の言語は一切使わず、必ず自然な日本語のみで出力してください。",
    );
    expect(user).toContain("10–40");
    expect(user).toContain("NONE");
    expect(user).not.toContain("You predict");
    expect(user).not.toContain("Do NOT");
  });

  test("Korean prompts are native Korean and explicitly forbid other languages", () => {
    const system = buildSuggestionSystemPrompt("ko");
    expect(system).toContain("한국어");
    expect(system).toContain(
      "영어·일본어 등 다른 언어는 쓰지 말고, 반드시 자연스러운 한국어로만 출력하세요.",
    );
    expect(system).toContain("10–45");
    expect(system).toContain("NONE");
    expect(system).not.toContain("You predict");
    expect(system).not.toContain("Do NOT");

    const koreanTurns = [
      { role: "user" as const, text: "이 에러 좀 고쳐줘" },
      {
        role: "assistant" as const,
        text: "TypeError: Cannot read properties of undefined",
      },
    ];
    const user = buildSuggestionUserPrompt(koreanTurns, "auto");
    expect(user).toContain("최근 대화:");
    expect(user).toContain("사용자: 이 에러 좀 고쳐줘");
    expect(user).toContain("어시스턴트: TypeError");
    expect(user).toContain("한국어");
    expect(user).toContain(
      "영어·일본어 등 다른 언어는 쓰지 말고, 반드시 자연스러운 한국어로만 출력하세요.",
    );
    expect(user).toContain("10–45");
    expect(user).toContain("NONE");
    expect(user).not.toContain("You predict");
    expect(user).not.toContain("Do NOT");
  });

  test("English prompts are native English and explicitly forbid other languages", () => {
    const system = buildSuggestionSystemPrompt("en");
    expect(system).toContain(
      "Do NOT use Korean, Japanese, or any other language; write strictly in natural English.",
    );
    expect(system).toContain("10–50");
    expect(system).toContain("NONE");
    expect(system).not.toContain("한국어");
    expect(system).not.toContain("日本語");

    const englishTurns = [
      { role: "user" as const, text: "Fix the failing tests" },
      { role: "assistant" as const, text: "Fixed." },
    ];
    const user = buildSuggestionUserPrompt(englishTurns, "auto");
    expect(user).toContain("Recent conversation:");
    expect(user).toContain("User: Fix the failing tests");
    expect(user).toContain("Assistant: Fixed.");
    expect(user).toContain(
      "Do NOT use Korean, Japanese, or any other language; write strictly in natural English.",
    );
    expect(user).toContain("10–50");
    expect(user).toContain("NONE");
    expect(user).not.toContain("한국어");
    expect(user).not.toContain("日本語");
  });
});

describe("parseSuggestionOutput", () => {
  test("parses clean suggestions and collapses whitespace", () => {
    expect(parseSuggestionOutput("Run the test suite again")).toBe(
      "Run the test suite again",
    );
    expect(parseSuggestionOutput("  Fix   the   lint   errors  ")).toBe(
      "Fix the lint errors",
    );
  });

  test("strips outer quotes, markdown fences, and prefixes", () => {
    expect(parseSuggestionOutput('"Fix the failing build"')).toBe(
      "Fix the failing build",
    );
    expect(parseSuggestionOutput("'Add a regression test'")).toBe(
      "Add a regression test",
    );
    expect(parseSuggestionOutput("`Refactor the parser`")).toBe(
      "Refactor the parser",
    );
    expect(parseSuggestionOutput("「テストを追加して」")).toBe(
      "テストを追加して",
    );
    expect(parseSuggestionOutput("“Update the docs”")).toBe(
      "Update the docs",
    );
    expect(parseSuggestionOutput("```text\nAdd unit tests\n```")).toBe(
      "Add unit tests",
    );
    expect(parseSuggestionOutput("```Fix the typo```")).toBe(
      "Fix the typo",
    );
    expect(parseSuggestionOutput("- Update the README")).toBe(
      "Update the README",
    );
    expect(parseSuggestionOutput("* Add error handling")).toBe(
      "Add error handling",
    );
    expect(parseSuggestionOutput("Suggestion: Check the logs")).toBe(
      "Check the logs",
    );
    expect(parseSuggestionOutput("Next prompt: Fix the crash")).toBe(
      "Fix the crash",
    );
    expect(parseSuggestionOutput("제안: 테스트를 실행해줘")).toBe(
      "테스트를 실행해줘",
    );
    expect(parseSuggestionOutput("提案: テストを追加して")).toBe(
      "テストを追加して",
    );
  });

  test("takes the first non-empty line", () => {
    expect(parseSuggestionOutput("\n\nFirst line\nSecond line")).toBe(
      "First line",
    );
    expect(parseSuggestionOutput("```\nRun tests\nExplain more\n```")).toBe(
      "Run tests",
    );
  });

  test("rejects none tokens, empty values, short strings, meta chatter, and overly long strings", () => {
    expect(parseSuggestionOutput(null)).toBeNull();
    expect(parseSuggestionOutput(undefined)).toBeNull();
    expect(parseSuggestionOutput("")).toBeNull();
    expect(parseSuggestionOutput("   ")).toBeNull();
    expect(parseSuggestionOutput("NONE")).toBeNull();
    expect(parseSuggestionOutput("none")).toBeNull();
    expect(parseSuggestionOutput("null")).toBeNull();
    expect(parseSuggestionOutput("N/A")).toBeNull();
    expect(parseSuggestionOutput("a")).toBeNull();
    expect(parseSuggestionOutput("...")).toBeNull();
    expect(
      parseSuggestionOutput(
        "Here is the most likely next prompt: run tests",
      ),
    ).toBeNull();
    expect(
      parseSuggestionOutput("Sure, I can suggest a prompt."),
    ).toBeNull();
    expect(
      parseSuggestionOutput("I think the next prompt is to run tests."),
    ).toBeNull();
    expect(parseSuggestionOutput("x".repeat(170))).toBeNull();
  });

  test("rejects provider, system, quota, and rate-limit error messages", () => {
    const providerErrors = [
      "[System Error] You've hit your 5-hour limit · resets 12am (Asia/Tokyo)",
      "[Error] Rate limit exceeded, try again later",
      "API Error: 429 Too Many Requests",
      "Your credit balance is too low to access the API",
    ];
    for (const raw of providerErrors) {
      expect(isProviderErrorText(raw)).toBe(true);
      expect(parseSuggestionOutput(raw)).toBeNull();
    }
  });

  test("keeps normal user prompts that mention error or limit", () => {
    expect(parseSuggestionOutput("에러 원인 확인해줘")).toBe(
      "에러 원인 확인해줘",
    );
    expect(
      parseSuggestionOutput("Check why the rate limit test failed"),
    ).toBe("Check why the rate limit test failed");
    expect(parseSuggestionOutput("5시간 제한 표시 고쳐줘")).toBe(
      "5시간 제한 표시 고쳐줘",
    );
    expect(isProviderErrorText("Check why the rate limit test failed")).toBe(
      false,
    );
  });

  test("caps long clean suggestions at 140 characters", () => {
    const long = Array.from(
      { length: 24 },
      (_, index) => `step${index}`,
    ).join(" ");
    expect(long.length).toBeGreaterThan(140);
    expect(long.length).toBeLessThanOrEqual(160);

    const parsed = parseSuggestionOutput(long);
    expect(parsed).not.toBeNull();
    expect(parsed!.length).toBeLessThanOrEqual(140);
    expect(parsed!.startsWith("step0")).toBe(true);
  });
});

describe("sanitizeSuggestionError", () => {
  test("redacts tokens, URLs, and paths", () => {
    const cleaned = sanitizeSuggestionError(
      "Failed Bearer abc.def.ghi sk-secret123456789 https://relay.example/secret /Users/alice/project/file.ts C:\\Users\\alice\\secret.txt",
    );
    expect(cleaned).not.toContain("abc.def.ghi");
    expect(cleaned).not.toContain("sk-secret123456789");
    expect(cleaned).not.toContain("relay.example");
    expect(cleaned).not.toContain("/Users/alice");
    expect(cleaned).not.toContain("C:\\Users\\alice");
    expect(cleaned).toContain("<redacted>");
  });

  test("handles errors, empty values, and caps length", () => {
    expect(sanitizeSuggestionError(new Error("timeout"))).toBe("timeout");
    expect(sanitizeSuggestionError(null)).toBeTruthy();
    expect(sanitizeSuggestionError(undefined)).toBeTruthy();
    expect(sanitizeSuggestionError("   ")).toBeTruthy();

    const capped = sanitizeSuggestionError("problem ".repeat(50));
    expect(capped.length).toBeLessThanOrEqual(240);
    expect(capped.endsWith("...")).toBe(true);
  });
});

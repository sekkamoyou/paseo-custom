import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const SuggestionLanguageSchema = z.enum(["auto", "en", "ko", "ja"]);
export type SuggestionLanguage = z.infer<typeof SuggestionLanguageSchema>;

export const PromptSuggestionsSettingsSchema = z.object({
  /** Automatically predict the next follow-up prompt after a turn completes. */
  enabled: z.boolean().default(true),
  /** Retained for backward compatibility; per-provider choices live in providerModels. */
  modelSelection: z.string().default("auto"),
  /**
   * Per-provider model selection keyed by normalized provider id. Values are
   * `"auto"`, `"disabled"`, `"<provider>/<modelId>"`, or `""` (unset).
   */
  providerModels: z.record(z.string(), z.string()).default({}),
  /** Language for predicted prompts; `"auto"` follows the conversation language. */
  language: SuggestionLanguageSchema.default("auto"),
  /** Show the compact "Suggesting…" pill while a prediction is in flight. */
  showLoading: z.boolean().default(true),
  /** Maximum seconds to wait for the helper agent to finish. */
  timeoutSec: z.number().int().min(5).max(45).default(20),
});

export type PromptSuggestionsSettingsValues = z.infer<
  typeof PromptSuggestionsSettingsSchema
>;

export const DEFAULT_PROMPT_SUGGESTIONS_SETTINGS: PromptSuggestionsSettingsValues =
  {
    enabled: true,
    modelSelection: "auto",
    providerModels: {},
    language: "auto",
    showLoading: true,
    timeoutSec: 20,
  };

export const promptSuggestionsSettings = defineSettings({
  id: "prompt-suggestions",
  scope: "host",
  version: 1,
  schema: PromptSuggestionsSettingsSchema,
});

export const SuggestionStatusSchema = z.enum([
  "idle",
  "loading",
  "ready",
  "error",
  "unconfigured",
]);
export type SuggestionStatus = z.infer<typeof SuggestionStatusSchema>;

export const SuggestionStateSchema = z.object({
  agentId: z.string(),
  status: SuggestionStatusSchema,
  suggestion: z.string().nullable(),
  updatedAt: z.string().nullable(),
  modelUsed: z.string().nullable(),
  error: z.string().nullable(),
  provider: z.string().nullable().default(null),
  providerLabel: z.string().nullable().default(null),
});

export type SuggestionState = z.infer<typeof SuggestionStateSchema>;

export const ModelOptionSchema = z.object({
  value: z.string(),
  label: z.string(),
  provider: z.string(),
  isFastCandidate: z.boolean(),
  legacy: z.boolean().optional(),
  description: z.string().optional(),
  thinkingOptionIds: z.array(z.string()).optional(),
});

export type ModelOption = z.infer<typeof ModelOptionSchema>;

export const ProviderModelCatalogSchema = z.object({
  provider: z.string(),
  label: z.string(),
  hasAutoDefault: z.boolean(),
  autoModelValue: z.string().nullable(),
  autoModelLabel: z.string().nullable(),
  models: z.array(ModelOptionSchema),
});

export type ProviderModelCatalog = z.infer<typeof ProviderModelCatalogSchema>;

export const suggestionGetRpc = defineRpc({
  name: "suggestions.get",
  input: z.object({ agentId: z.string().min(1) }),
  output: SuggestionStateSchema,
});

export const suggestionDismissRpc = defineRpc({
  name: "suggestions.dismiss",
  input: z.object({ agentId: z.string().min(1) }),
  output: z.object({ ok: z.boolean() }),
});

export const suggestionRegenerateRpc = defineRpc({
  name: "suggestions.regenerate",
  input: z.object({ agentId: z.string().min(1) }),
  output: SuggestionStateSchema,
});

export const suggestionModelsListRpc = defineRpc({
  name: "suggestions.models.list",
  input: z.object({}),
  output: z.object({
    models: z.array(ModelOptionSchema),
    providers: z.array(ProviderModelCatalogSchema),
  }),
});

export const suggestionWatchSubscription = defineSubscription({
  name: "suggestions.watch",
  input: z.object({ agentId: z.string().min(1) }),
  event: SuggestionStateSchema,
});

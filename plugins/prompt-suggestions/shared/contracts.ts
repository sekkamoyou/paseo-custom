import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const SuggestionLanguageSchema = z.enum(["auto", "en", "ko", "ja"]);
export type SuggestionLanguage = z.infer<typeof SuggestionLanguageSchema>;

export const PromptSuggestionsSettingsSchema = z.object({
  /** Automatically predict the next follow-up prompt after a turn completes. */
  enabled: z.boolean().default(true),
  /** `"auto"` picks the fastest available lightweight model, or a `provider/model` string. */
  modelSelection: z.string().default("auto"),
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
]);
export type SuggestionStatus = z.infer<typeof SuggestionStatusSchema>;

export const SuggestionStateSchema = z.object({
  agentId: z.string(),
  status: SuggestionStatusSchema,
  suggestion: z.string().nullable(),
  updatedAt: z.string().nullable(),
  modelUsed: z.string().nullable(),
  error: z.string().nullable(),
});

export type SuggestionState = z.infer<typeof SuggestionStateSchema>;

export const ModelOptionSchema = z.object({
  value: z.string(),
  label: z.string(),
  provider: z.string(),
  isFastCandidate: z.boolean(),
});

export type ModelOption = z.infer<typeof ModelOptionSchema>;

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
  output: z.object({ models: z.array(ModelOptionSchema) }),
});

export const suggestionWatchSubscription = defineSubscription({
  name: "suggestions.watch",
  input: z.object({ agentId: z.string().min(1) }),
  event: SuggestionStateSchema,
});

import type {
  PluginHandlerContext,
  PluginHookAgent,
} from "@getpaseo/plugin/server";
import type {
  ModelOption,
  PromptSuggestionsSettingsValues,
  SuggestionState,
} from "../shared/contracts";
import { DEFAULT_PROMPT_SUGGESTIONS_SETTINGS } from "../shared/contracts";
import {
  buildSuggestionSystemPrompt,
  buildSuggestionUserPrompt,
  extractRecentConversationTurns,
  isFastModelCandidate,
  isProviderErrorText,
  parseSuggestionOutput,
  pickFastestProviderModel,
  resolveEffectiveLanguage,
  sanitizeSuggestionError,
} from "../shared/suggestion-logic";

type PaseoApi = PluginHandlerContext["paseo"];

const MAX_TRACKED_AGENTS = 200;
const MODEL_CACHE_TTL_MS = 60_000;

interface CachedModels {
  readonly models: ModelOption[];
  readonly expiresAt: number;
}

let cachedModels: CachedModels | null = null;

export function invalidateModelOptionCache(): void {
  cachedModels = null;
}

export function createIdleSuggestionState(agentId: string): SuggestionState {
  return {
    agentId,
    status: "idle",
    suggestion: null,
    updatedAt: null,
    modelUsed: null,
    error: null,
  };
}

export async function listAvailableModels(
  paseo: PaseoApi,
): Promise<ModelOption[]> {
  if (cachedModels && cachedModels.expiresAt > Date.now()) {
    return cachedModels.models;
  }

  const models: ModelOption[] = [];
  const seen = new Set<string>();
  try {
    const snapshot = await paseo.providers.snapshot();
    const entries = Array.isArray(snapshot?.entries) ? snapshot.entries : [];
    for (const entry of entries) {
      if (!entry || entry.enabled === false) {
        continue;
      }
      if (entry.status === "unavailable" || entry.status === "error") {
        continue;
      }
      const provider = entry.provider;
      if (typeof provider !== "string" || !provider.trim()) {
        continue;
      }
      try {
        const result = await paseo.providers.listModels(provider);
        const providerModels = Array.isArray(result?.models)
          ? result.models
          : [];
        const providerLabel =
          typeof entry.label === "string" && entry.label.trim()
            ? entry.label.trim()
            : provider;
        for (const model of providerModels) {
          if (!model || typeof model.id !== "string" || !model.id.trim()) {
            continue;
          }
          if (model.isSelectable === false) {
            continue;
          }
          const modelId = model.id.trim();
          const value = `${provider}/${modelId}`;
          if (seen.has(value)) {
            continue;
          }
          seen.add(value);
          const modelLabel =
            typeof model.label === "string" && model.label.trim()
              ? model.label.trim()
              : modelId;
          models.push({
            value,
            label: `${providerLabel} · ${modelLabel}`,
            provider,
            isFastCandidate: isFastModelCandidate(modelId, modelLabel),
          });
        }
      } catch {
        // Keep the remaining providers when one fails to list models.
      }
    }
  } catch {
    return [];
  }

  cachedModels = {
    models,
    expiresAt: Date.now() + MODEL_CACHE_TTL_MS,
  };
  return models;
}

export async function resolveTargetModel(
  paseo: PaseoApi,
  settings: Pick<PromptSuggestionsSettingsValues, "modelSelection">,
  agentProvider?: string | null,
): Promise<string> {
  const selected = settings.modelSelection?.trim();
  if (selected && selected !== "auto") {
    return selected;
  }
  const models = await listAvailableModels(paseo);
  const picked = pickFastestProviderModel(models, agentProvider ?? null);
  if (picked) {
    return picked;
  }
  if (agentProvider && agentProvider.trim()) {
    return agentProvider.trim();
  }
  return models[0]?.value ?? "";
}

export interface GenerateSuggestionParams {
  paseo: PaseoApi;
  agentId: string;
  agentCwd: string;
  agentProvider: string;
  settings: PromptSuggestionsSettingsValues;
  force?: boolean;
}

export class SuggestionService {
  private readonly states = new Map<string, SuggestionState>();
  private readonly listeners = new Map<
    string,
    Set<(state: SuggestionState) => void>
  >();
  private readonly generations = new Map<string, number>();
  private readonly activeHelpers = new Map<
    string,
    { generation: number; archive(): Promise<unknown> }
  >();
  private settings: PromptSuggestionsSettingsValues = {
    ...DEFAULT_PROMPT_SUGGESTIONS_SETTINGS,
  };

  getSettings(): PromptSuggestionsSettingsValues {
    return this.settings;
  }

  setSettings(settings: PromptSuggestionsSettingsValues): void {
    this.settings = settings;
  }

  getState(agentId: string): SuggestionState {
    return this.states.get(agentId) ?? createIdleSuggestionState(agentId);
  }

  subscribe(
    agentId: string,
    listener: (state: SuggestionState) => void,
  ): () => void {
    let set = this.listeners.get(agentId);
    if (!set) {
      set = new Set();
      this.listeners.set(agentId, set);
    }
    set.add(listener);
    return () => {
      const current = this.listeners.get(agentId);
      if (!current) {
        return;
      }
      current.delete(listener);
      if (current.size === 0) {
        this.listeners.delete(agentId);
      }
    };
  }

  cancelAndReset(agentId: string): void {
    this.nextGeneration(agentId);
    this.archiveActiveHelper(agentId);
    this.setStateAndNotify(agentId, createIdleSuggestionState(agentId));
  }

  dismiss(agentId: string): { ok: boolean } {
    this.cancelAndReset(agentId);
    return { ok: true };
  }

  pruneAgent(agentId: string): void {
    this.nextGeneration(agentId);
    this.archiveActiveHelper(agentId);
    this.states.delete(agentId);
    this.listeners.delete(agentId);
    this.generations.delete(agentId);
  }

  setErrorState(
    agentId: string,
    error: string,
    modelUsed: string | null = null,
    generation?: number,
  ): SuggestionState {
    const state: SuggestionState = {
      agentId,
      status: "error",
      suggestion: null,
      updatedAt: new Date().toISOString(),
      modelUsed,
      error: sanitizeSuggestionError(error),
    };
    return this.setStateAndNotify(agentId, state, generation);
  }

  async generateForAgent({
    paseo,
    agentId,
    agentCwd,
    agentProvider,
    settings,
    force = false,
  }: GenerateSuggestionParams): Promise<SuggestionState> {
    if (!force && !settings.enabled) {
      return this.getState(agentId);
    }

    const generation = this.nextGeneration(agentId);
    this.archiveActiveHelper(agentId);

    let entries: readonly unknown[] = [];
    try {
      const payload = await paseo.agents.ref(agentId).timeline.refetch({
        direction: "tail",
        limit: 3,
        wholeTurns: true,
      });
      entries = Array.isArray(payload?.entries) ? payload.entries : [];
    } catch (err) {
      if (!this.isCurrent(agentId, generation)) {
        return this.getState(agentId);
      }
      if (force) {
        return this.setErrorState(
          agentId,
          sanitizeSuggestionError(err),
          null,
          generation,
        );
      }
      return this.setIdle(agentId, generation);
    }

    if (!this.isCurrent(agentId, generation)) {
      return this.getState(agentId);
    }

    const turns = extractRecentConversationTurns(entries);
    if (
      turns.length === 0 ||
      !turns.some((turn) => turn.role === "assistant")
    ) {
      return this.setIdle(agentId, generation);
    }

    this.setStateAndNotify(
      agentId,
      {
        agentId,
        status: "loading",
        suggestion: null,
        updatedAt: new Date().toISOString(),
        modelUsed: null,
        error: null,
      },
      generation,
    );

    let modelUsed: string | null = null;
    let helper: { archive(): Promise<unknown> } | null = null;

    try {
      modelUsed = await resolveTargetModel(paseo, settings, agentProvider);
      if (!this.isCurrent(agentId, generation)) {
        return this.getState(agentId);
      }

      const effectiveLanguage = resolveEffectiveLanguage(
        settings.language,
        turns,
      );
      const createdHelper = await paseo.agents.create({
        background: true,
        autoArchive: true,
        cwd: agentCwd || process.cwd(),
        title: "Prompt suggestion",
        config: {
          provider: modelUsed,
          systemPrompt: buildSuggestionSystemPrompt(effectiveLanguage),
        },
        prompt: buildSuggestionUserPrompt(turns, effectiveLanguage),
      });

      if (!this.isCurrent(agentId, generation)) {
        void createdHelper.archive().catch(() => {});
        return this.getState(agentId);
      }

      helper = createdHelper;
      this.activeHelpers.set(agentId, {
        generation,
        archive: () => createdHelper.archive(),
      });

      const result = await createdHelper.waitForFinish(
        settings.timeoutSec * 1000,
      );
      if (!this.isCurrent(agentId, generation)) {
        return this.getState(agentId);
      }

      const rawOutput =
        typeof result?.lastMessage === "string"
          ? result.lastMessage.trim()
          : "";
      const providerError =
        rawOutput.length > 0 && isProviderErrorText(rawOutput);
      const suggestion = providerError
        ? null
        : parseSuggestionOutput(rawOutput);
      if (suggestion) {
        const readyState: SuggestionState = {
          agentId,
          status: "ready",
          suggestion,
          updatedAt: new Date().toISOString(),
          modelUsed,
          error: null,
        };
        return this.setStateAndNotify(agentId, readyState, generation);
      }

      if (force) {
        const errorMessage = providerError
          ? rawOutput
          : result?.status === "timeout"
            ? "Suggestion timed out."
            : result?.status === "error" && result.error
              ? result.error
              : "No suggestion was generated.";
        return this.setErrorState(
          agentId,
          errorMessage,
          modelUsed,
          generation,
        );
      }
      return this.setIdle(agentId, generation);
    } catch (err) {
      if (!this.isCurrent(agentId, generation)) {
        return this.getState(agentId);
      }
      if (force) {
        return this.setErrorState(
          agentId,
          sanitizeSuggestionError(err),
          modelUsed,
          generation,
        );
      }
      return this.setIdle(agentId, generation);
    } finally {
      if (helper) {
        void helper.archive().catch(() => {});
      }
      const active = this.activeHelpers.get(agentId);
      if (active && active.generation === generation) {
        this.activeHelpers.delete(agentId);
      }
    }
  }

  async handleTurnCompleted({
    paseo,
    agent,
  }: {
    paseo: PaseoApi;
    agent: Pick<PluginHookAgent, "id" | "cwd" | "provider">;
  }): Promise<void> {
    await this.generateForAgent({
      paseo,
      agentId: agent.id,
      agentCwd: agent.cwd,
      agentProvider: agent.provider,
      settings: this.settings,
      force: false,
    });
  }

  dispose(): void {
    for (const [agentId, generation] of this.generations) {
      this.generations.set(agentId, generation + 1);
    }
    for (const helper of this.activeHelpers.values()) {
      void helper.archive().catch(() => {});
    }
    this.activeHelpers.clear();
    this.states.clear();
    this.listeners.clear();
    this.generations.clear();
  }

  private nextGeneration(agentId: string): number {
    const next = (this.generations.get(agentId) ?? 0) + 1;
    this.generations.set(agentId, next);
    return next;
  }

  private isCurrent(agentId: string, generation: number): boolean {
    return this.generations.get(agentId) === generation;
  }

  private archiveActiveHelper(agentId: string): void {
    const helper = this.activeHelpers.get(agentId);
    if (!helper) {
      return;
    }
    this.activeHelpers.delete(agentId);
    void helper.archive().catch(() => {});
  }

  private setIdle(agentId: string, generation?: number): SuggestionState {
    return this.setStateAndNotify(
      agentId,
      createIdleSuggestionState(agentId),
      generation,
    );
  }

  private setStateAndNotify(
    agentId: string,
    state: SuggestionState,
    generation?: number,
  ): SuggestionState {
    if (generation !== undefined && !this.isCurrent(agentId, generation)) {
      return this.getState(agentId);
    }
    this.storeState(agentId, state);
    this.notify(agentId, state);
    return state;
  }

  private storeState(agentId: string, state: SuggestionState): void {
    if (!this.states.has(agentId) && this.states.size >= MAX_TRACKED_AGENTS) {
      const oldest = this.states.keys().next().value as string | undefined;
      if (oldest !== undefined) {
        this.states.delete(oldest);
      }
    }
    this.states.set(agentId, state);
  }

  private notify(agentId: string, state: SuggestionState): void {
    const set = this.listeners.get(agentId);
    if (!set || set.size === 0) {
      return;
    }
    for (const listener of [...set]) {
      try {
        listener(state);
      } catch {
        // Ignore subscriber errors; other listeners still receive the update.
      }
    }
  }
}

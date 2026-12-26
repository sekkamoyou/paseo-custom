import type {
  PluginHandlerContext,
  PluginHookAgent,
} from "@getpaseo/plugin/server";
import type {
  ModelOption,
  PromptSuggestionsSettingsValues,
  ProviderModelCatalog,
  SuggestionState,
} from "../shared/contracts";
import { DEFAULT_PROMPT_SUGGESTIONS_SETTINGS } from "../shared/contracts";
import {
  buildSuggestionSystemPrompt,
  buildSuggestionUserPrompt,
  extractRecentConversationTurns,
  isAutoSupportedProvider,
  isFastModelCandidate,
  isProviderErrorText,
  isSubagentAgent,
  normalizeProviderKey,
  parseSuggestionOutput,
  pickDefaultModelForProvider,
  pickLightweightThinkingOptionId,
  resolveEffectiveLanguage,
  sanitizeSuggestionError,
} from "../shared/suggestion-logic";

type PaseoApi = PluginHandlerContext["paseo"];

const MAX_TRACKED_AGENTS = 200;
const MODEL_CACHE_TTL_MS = 60_000;

export interface ModelCatalog {
  readonly models: ModelOption[];
  readonly providers: ProviderModelCatalog[];
}

interface CachedCatalog {
  readonly catalog: ModelCatalog;
  readonly expiresAt: number;
}

let cachedCatalog: CachedCatalog | null = null;

export function invalidateModelOptionCache(): void {
  cachedCatalog = null;
}

export function createIdleSuggestionState(agentId: string): SuggestionState {
  return {
    agentId,
    status: "idle",
    suggestion: null,
    updatedAt: null,
    modelUsed: null,
    error: null,
    provider: null,
    providerLabel: null,
  };
}

function conciseModelLabel(label: string): string {
  const separatorIndex = label.indexOf(" · ");
  return separatorIndex > 0 ? label.slice(0, separatorIndex).trim() : label;
}

export async function listAvailableProviderCatalog(
  paseo: PaseoApi,
): Promise<ModelCatalog> {
  if (cachedCatalog && cachedCatalog.expiresAt > Date.now()) {
    return cachedCatalog.catalog;
  }

  const models: ModelOption[] = [];
  const providers: ProviderModelCatalog[] = [];
  const seenModels = new Set<string>();
  const seenProviders = new Set<string>();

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
      const providerKey = normalizeProviderKey(provider);
      if (!providerKey || seenProviders.has(providerKey)) {
        continue;
      }
      seenProviders.add(providerKey);

      const providerLabel =
        typeof entry.label === "string" && entry.label.trim()
          ? entry.label.trim()
          : provider;
      const providerModels: ModelOption[] = [];

      try {
        const result = await paseo.providers.listModels(provider);
        const rawModels = Array.isArray(result?.models)
          ? result.models
          : [];
        const seenProviderModels = new Set<string>();
        for (const model of rawModels) {
          if (!model || typeof model.id !== "string" || !model.id.trim()) {
            continue;
          }
          if (model.isSelectable === false) {
            continue;
          }
          const modelId = model.id.trim();
          const value = `${provider}/${modelId}`;
          if (seenProviderModels.has(value)) {
            continue;
          }
          seenProviderModels.add(value);

          const rawLabel =
            typeof model.label === "string" && model.label.trim()
              ? model.label.trim()
              : modelId;
          const description =
            typeof model.description === "string" &&
            model.description.trim()
              ? model.description.trim()
              : undefined;
          const thinkingOptionIds = Array.isArray(model.thinkingOptions)
            ? model.thinkingOptions
                .map((option) =>
                  option && typeof option.id === "string"
                    ? option.id.trim()
                    : "",
                )
                .filter(Boolean)
            : undefined;

          const option: ModelOption = {
            value,
            label: rawLabel,
            provider,
            isFastCandidate: isFastModelCandidate(modelId, rawLabel),
            legacy: model.legacy === true,
            ...(description ? { description } : {}),
            ...(thinkingOptionIds && thinkingOptionIds.length > 0
              ? { thinkingOptionIds }
              : {}),
          };
          providerModels.push(option);
        }
      } catch {
        // Keep the provider listed even when its model list fails.
      }

      const orderedModels = [
        ...providerModels.filter((model) => model.legacy !== true),
        ...providerModels.filter((model) => model.legacy === true),
      ];
      const autoModel = isAutoSupportedProvider(providerKey)
        ? pickDefaultModelForProvider(providerKey, orderedModels)
        : null;

      providers.push({
        provider,
        label: providerLabel,
        hasAutoDefault: autoModel !== null,
        autoModelValue: autoModel?.value ?? null,
        autoModelLabel: autoModel
          ? conciseModelLabel(autoModel.label)
          : null,
        models: orderedModels,
      });

      for (const model of orderedModels) {
        if (seenModels.has(model.value)) {
          continue;
        }
        seenModels.add(model.value);
        models.push(model);
      }
    }
  } catch {
    return { models: [], providers: [] };
  }

  const catalog: ModelCatalog = { models, providers };
  cachedCatalog = {
    catalog,
    expiresAt: Date.now() + MODEL_CACHE_TTL_MS,
  };
  return catalog;
}

export async function listAvailableModels(
  paseo: PaseoApi,
): Promise<ModelOption[]> {
  const catalog = await listAvailableProviderCatalog(paseo);
  return catalog.models;
}

export type ProviderTargetResolution =
  | { readonly kind: "disabled" }
  | {
      readonly kind: "unconfigured";
      readonly provider: string;
      readonly providerLabel: string;
    }
  | {
      readonly kind: "model";
      readonly value: string;
      readonly provider: string;
      readonly providerLabel: string;
      readonly thinkingOptionId?: string;
    };

export async function resolveProviderTargetModel(
  paseo: PaseoApi,
  settings: Pick<PromptSuggestionsSettingsValues, "providerModels">,
  agentProvider?: string | null,
): Promise<ProviderTargetResolution> {
  const providerKey = normalizeProviderKey(agentProvider ?? "");
  const catalog = await listAvailableProviderCatalog(paseo);
  const providerCatalog = catalog.providers.find(
    (entry) => normalizeProviderKey(entry.provider) === providerKey,
  );
  const providerLabel =
    providerCatalog?.label?.trim() || providerKey || "provider";
  const configuredRaw =
    settings.providerModels?.[providerKey]?.trim() ?? "";
  const configuredLower = configuredRaw.toLowerCase();

  if (configuredLower === "disabled") {
    return { kind: "disabled" };
  }

  if (configuredRaw && configuredLower !== "auto") {
    const selectedModel = catalog.models.find(
      (model) => model.value === configuredRaw,
    );
    const thinkingOptionId =
      pickLightweightThinkingOptionId(selectedModel);
    return {
      kind: "model",
      value: configuredRaw,
      provider: providerKey,
      providerLabel,
      ...(thinkingOptionId ? { thinkingOptionId } : {}),
    };
  }

  if (isAutoSupportedProvider(providerKey)) {
    const providerModels = providerCatalog?.models ?? catalog.models;
    const picked = pickDefaultModelForProvider(
      providerKey,
      providerModels,
    );
    if (picked) {
      const thinkingOptionId = pickLightweightThinkingOptionId(picked);
      return {
        kind: "model",
        value: picked.value,
        provider: providerKey,
        providerLabel,
        ...(thinkingOptionId ? { thinkingOptionId } : {}),
      };
    }
  }

  return {
    kind: "unconfigured",
    provider: providerKey,
    providerLabel,
  };
}

async function resolveAgentWorkspaceId(
  paseo: PaseoApi,
  agentId: string,
  providedWorkspaceId: string | null | undefined,
): Promise<string | null> {
  const direct =
    typeof providedWorkspaceId === "string"
      ? providedWorkspaceId.trim()
      : "";
  if (direct) {
    return direct;
  }

  const handle = paseo.agents.ref(agentId);
  const currentWorkspaceId = handle.current()?.workspaceId?.trim();
  if (currentWorkspaceId) {
    return currentWorkspaceId;
  }

  try {
    const refreshed = await handle.refresh();
    const refreshedWorkspaceId =
      refreshed?.agent?.workspaceId?.trim();
    if (refreshedWorkspaceId) {
      return refreshedWorkspaceId;
    }
  } catch {
    // Ignore refresh errors; fall through to missing workspace handling.
  }

  const latestWorkspaceId = handle.current()?.workspaceId?.trim();
  return latestWorkspaceId || null;
}

export interface GenerateSuggestionParams {
  paseo: PaseoApi;
  agentId: string;
  agentCwd: string;
  agentWorkspaceId: string | null;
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
    provider: string | null = null,
    providerLabel: string | null = null,
  ): SuggestionState {
    const state: SuggestionState = {
      agentId,
      status: "error",
      suggestion: null,
      updatedAt: new Date().toISOString(),
      modelUsed,
      error: sanitizeSuggestionError(error),
      provider,
      providerLabel,
    };
    return this.setStateAndNotify(agentId, state, generation);
  }

  async generateForAgent({
    paseo,
    agentId,
    agentCwd,
    agentWorkspaceId,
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

    const workspaceId = await resolveAgentWorkspaceId(
      paseo,
      agentId,
      agentWorkspaceId,
    );
    if (!this.isCurrent(agentId, generation)) {
      return this.getState(agentId);
    }
    if (!workspaceId) {
      if (force) {
        return this.setErrorState(
          agentId,
          "Agent workspace is unavailable.",
          null,
          generation,
        );
      }
      return this.setIdle(agentId, generation);
    }

    let target: ProviderTargetResolution;
    try {
      target = await resolveProviderTargetModel(
        paseo,
        settings,
        agentProvider,
      );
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

    if (target.kind === "disabled") {
      return this.setIdle(agentId, generation);
    }

    if (target.kind === "unconfigured") {
      const unconfiguredState: SuggestionState = {
        agentId,
        status: "unconfigured",
        suggestion: null,
        updatedAt: new Date().toISOString(),
        modelUsed: null,
        error: null,
        provider: target.provider,
        providerLabel: target.providerLabel,
      };
      return this.setStateAndNotify(
        agentId,
        unconfiguredState,
        generation,
      );
    }

    const modelUsed = target.value;
    const provider = target.provider;
    const providerLabel = target.providerLabel;

    this.setStateAndNotify(
      agentId,
      {
        agentId,
        status: "loading",
        suggestion: null,
        updatedAt: new Date().toISOString(),
        modelUsed: null,
        error: null,
        provider,
        providerLabel,
      },
      generation,
    );

    let helper: { archive(): Promise<unknown> } | null = null;

    try {
      const effectiveLanguage = resolveEffectiveLanguage(
        settings.language,
        turns,
      );
      const createdHelper = await paseo.workspaces
        .ref(workspaceId)
        .agents.create({
          background: true,
          autoArchive: true,
          title: "Prompt suggestion",
          config: {
            provider: modelUsed,
            ...(target.thinkingOptionId
              ? { thinkingOptionId: target.thinkingOptionId }
              : {}),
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
          provider,
          providerLabel,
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
          provider,
          providerLabel,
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
          provider,
          providerLabel,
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
    agent: Pick<PluginHookAgent, "id" | "cwd" | "workspaceId" | "provider"> & {
      background?: boolean;
      parentAgentId?: string | null;
      parentAgent?: unknown;
      labels?: Readonly<Record<string, string>> | null;
    };
  }): Promise<void> {
    if (isSubagentAgent(agent)) {
      return;
    }
    await this.generateForAgent({
      paseo,
      agentId: agent.id,
      agentCwd: agent.cwd,
      agentWorkspaceId: agent.workspaceId ?? null,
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

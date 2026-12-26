import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { SuggestionState } from "./shared/contracts";
import {
  PromptSuggestionsSettingsSchema,
  promptSuggestionsSettings,
  suggestionDismissRpc,
  suggestionGetRpc,
  suggestionModelsListRpc,
  suggestionRegenerateRpc,
  suggestionWatchSubscription,
} from "./shared/contracts";
import { isSubagentAgent } from "./shared/suggestion-logic";
import {
  SuggestionService,
  listAvailableProviderCatalog,
} from "./server/suggestion-service";

type PaseoApi = Parameters<typeof listAvailableProviderCatalog>[0];

interface AgentTarget {
  cwd: string;
  provider: string;
  workspaceId: string | null;
  background?: boolean;
  parentAgentId?: string | null;
  labels?: Readonly<Record<string, string>> | null;
}

function toAgentTarget(agent: {
  cwd: string;
  provider: string;
  workspaceId?: string;
  background?: boolean;
  labels?: Readonly<Record<string, string>>;
  parentAgentId?: string | null;
}): AgentTarget {
  return {
    cwd: agent.cwd,
    provider: agent.provider,
    workspaceId:
      typeof agent.workspaceId === "string" &&
      agent.workspaceId.trim().length > 0
        ? agent.workspaceId
        : null,
    background: agent.background,
    parentAgentId:
      (agent as { parentAgentId?: string | null }).parentAgentId ?? null,
    labels: agent.labels ?? null,
  };
}

async function resolveAgentTarget(
  paseo: PaseoApi,
  agentId: string,
): Promise<AgentTarget | null> {
  const handle = paseo.agents.ref(agentId);
  try {
    const refreshed = await handle.refresh();
    const agent = refreshed?.agent ?? handle.current();
    if (agent) {
      return toAgentTarget(agent);
    }
  } catch {
    const current = handle.current();
    if (current) {
      return toAgentTarget(current);
    }
  }
  return null;
}

export default function contribute(server: PluginServerContext) {
  const service = new SuggestionService();
  const settingsHandle = server.registerSettings(promptSuggestionsSettings);
  let disposed = false;

  const applySettingsState = (
    state: Awaited<ReturnType<typeof settingsHandle.read>>,
  ) => {
    if (disposed || state.status !== "ready") {
      return;
    }
    const parsed = PromptSuggestionsSettingsSchema.safeParse(state.values);
    if (parsed.success) {
      service.setSettings(parsed.data);
    }
  };

  void settingsHandle
    .read()
    .then((state) => applySettingsState(state))
    .catch(() => {});

  const unsubscribeSettings = settingsHandle.subscribe((state) => {
    applySettingsState(state);
  });

  server.handle(suggestionGetRpc, (input) => service.getState(input.agentId));

  server.handle(suggestionDismissRpc, (input) => service.dismiss(input.agentId));

  server.handle(suggestionRegenerateRpc, async (input, context) => {
    const target = await resolveAgentTarget(context.paseo, input.agentId);
    if (!target) {
      return service.setErrorState(
        input.agentId,
        "Agent is no longer available.",
      );
    }
    if (isSubagentAgent(target)) {
      return service.getState(input.agentId);
    }
    return service.generateForAgent({
      paseo: context.paseo,
      agentId: input.agentId,
      agentCwd: target.cwd,
      agentWorkspaceId: target.workspaceId,
      agentProvider: target.provider,
      settings: service.getSettings(),
      force: true,
    });
  });

  server.handle(suggestionModelsListRpc, async (_input, context) => {
    const catalog = await listAvailableProviderCatalog(context.paseo);
    return { models: catalog.models, providers: catalog.providers };
  });

  server.handle(suggestionWatchSubscription, (input, context) => {
    const push = (state: SuggestionState) => {
      if (context.signal.aborted) {
        return;
      }
      void context.push(state).catch(() => {});
    };
    push(service.getState(input.agentId));
    const unsubscribe = service.subscribe(input.agentId, push);
    const cleanup = () => {
      unsubscribe();
    };
    if (context.signal.aborted) {
      cleanup();
      return cleanup;
    }
    context.signal.addEventListener("abort", cleanup, { once: true });
    return () => {
      context.signal.removeEventListener("abort", cleanup);
      cleanup();
    };
  });

  const removeTurnBefore = server.addHook(
    "agent.turn.before",
    async ({ agent }) => {
      if (isSubagentAgent(agent)) {
        return;
      }
      service.cancelAndReset(agent.id);
    },
  );

  const removeTurnAfter = server.addHook(
    "agent.turn.after",
    async ({ agent, outcome }, context) => {
      if (isSubagentAgent(agent) || outcome.kind !== "completed") {
        return;
      }
      void service
        .handleTurnCompleted({ paseo: context.paseo, agent })
        .catch(() => {});
    },
  );

  const removeClose = server.addHook("agent.close.after", async ({ agent }) => {
    service.pruneAgent(agent.id);
  });

  const removeArchive = server.addHook(
    "agent.archive.after",
    async ({ agent }) => {
      service.pruneAgent(agent.id);
    },
  );

  return () => {
    disposed = true;
    removeTurnBefore();
    removeTurnAfter();
    removeClose();
    removeArchive();
    try {
      void unsubscribeSettings();
    } catch {
      // Ignore settings unsubscribe errors during plugin teardown.
    }
    service.dispose();
  };
}

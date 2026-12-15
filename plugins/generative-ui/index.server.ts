import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  clearOverridesRpc,
  generativeUiSettings,
  getOverridesSummaryRpc,
  getSessionStateRpc,
  setSessionStateRpc,
} from "./shared/contracts";
import { GENERATIVE_UI_AUTO_PROMPT } from "./server/prompt";
import { GenerativeUiStateStore } from "./server/state";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(generativeUiSettings);
  const store = new GenerativeUiStateStore(settings);
  const ready = store.init();

  server.handle(getSessionStateRpc, async (input) => {
    await ready;
    const state = store.resolveForAgent(
      input.agentId,
      undefined,
      input.metadataEnabled,
    );
    return {
      enabled: state.enabled,
      defaultEnabled: state.defaultEnabled,
      source: state.source,
      defaultMaxHeight: state.defaultMaxHeight,
    };
  });

  server.handle(setSessionStateRpc, async (input) => {
    await ready;
    store.setForAgent(input.agentId, input.enabled);
    const state = store.resolveForAgent(input.agentId);
    const source: "override" | "default" =
      state.source === "override" ? "override" : "default";
    return {
      enabled: state.enabled,
      defaultEnabled: state.defaultEnabled,
      source,
    };
  });

  server.handle(getOverridesSummaryRpc, async () => {
    await ready;
    return { count: store.getOverrideCount() };
  });

  server.handle(clearOverridesRpc, async () => {
    await ready;
    return { cleared: store.clearAllOverrides() };
  });

  const removeHook = server.addHook("agent.open.before", async ({ request }) => {
    await ready;
    if (request.purpose !== "interactive" || request.background) {
      return;
    }

    const state = store.resolveForAgent(request.agentId, request.metadata);
    if (!state.enabled) {
      return;
    }

    if (request.capabilities?.appendSystemPrompt === false) {
      return;
    }

    const existing = request.appendSystemPrompt ?? [];
    const appendSystemPrompt = existing.includes(GENERATIVE_UI_AUTO_PROMPT)
      ? existing
      : [...existing, GENERATIVE_UI_AUTO_PROMPT];

    return {
      ...request,
      appendSystemPrompt,
    };
  });

  return async () => {
    removeHook();
    store.dispose();
  };
}

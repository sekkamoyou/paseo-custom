import { PluginWorkspaceUnavailableError, type PluginClientContext } from "@getpaseo/plugin/client";
import { useSyncExternalStore } from "react";

export interface SplitViewBridgeApi {
  readonly version: 1;
  openAgentBeside(input: {
    targetWorkspaceId: string;
    agentId: string;
    hostId?: string;
    title?: string;
    projectName?: string;
  }): { ok: boolean; errorCode?: "WORKSPACE_UNAVAILABLE" | "FAILED"; error?: string };
}

const bridgeKey = Symbol.for("paseo-custom.split-view.v1");
const listenersKey = Symbol.for("paseo-custom.split-view.v1.listeners");
const customSidebarCountKey = Symbol.for(
  "paseo-custom.split-view.v1.custom-sidebar-count",
);
const customSidebarListenersKey = Symbol.for(
  "paseo-custom.split-view.v1.custom-sidebar-listeners",
);
const globals = globalThis as typeof globalThis & {
  [bridgeKey]?: SplitViewBridgeApi;
  [listenersKey]?: Set<() => void>;
  [customSidebarCountKey]?: number;
  [customSidebarListenersKey]?: Set<() => void>;
};

export function isCustomSidebarActive(): boolean {
  return (globals[customSidebarCountKey] ?? 0) > 0;
}

export function subscribeCustomSidebarActive(
  listener: () => void,
): () => void {
  const listeners = (globals[customSidebarListenersKey] ??= new Set());
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useIsCustomSidebarActive(): boolean {
  return useSyncExternalStore(
    subscribeCustomSidebarActive,
    isCustomSidebarActive,
    isCustomSidebarActive,
  );
}

export function createSplitViewBridge(client: Pick<PluginClientContext, "workspaceLayout">): SplitViewBridgeApi {
  return {
    version: 1,
    openAgentBeside({ targetWorkspaceId, ...params }) {
      try {
        client.workspaceLayout(targetWorkspaceId).open(
          { panelId: "session-chat", params },
          { placement: { type: "beside" } },
        );
        return { ok: true };
      } catch (error) {
        const unavailable = error instanceof PluginWorkspaceUnavailableError;
        return {
          ok: false,
          errorCode: unavailable ? "WORKSPACE_UNAVAILABLE" : "FAILED",
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  };
}

export function registerSplitViewBridge(bridge: SplitViewBridgeApi): () => void {
  function notify() {
    for (const listener of [...(globals[listenersKey] ?? [])]) {
      listener();
    }
  }

  globals[bridgeKey] = bridge;
  notify();

  return () => {
    if (globals[bridgeKey] === bridge) {
      delete globals[bridgeKey];
      notify();
    }
  };
}

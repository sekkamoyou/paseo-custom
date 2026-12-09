import { useSyncExternalStore } from "react";

interface SplitViewBridgeApi {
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
const globals = globalThis as typeof globalThis & {
  [bridgeKey]?: SplitViewBridgeApi;
  [listenersKey]?: Set<() => void>;
};

function subscribe(listener: () => void) {
  const listeners = (globals[listenersKey] ??= new Set());
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function getSnapshot(): SplitViewBridgeApi | null {
  const bridge = globals[bridgeKey];
  return bridge?.version === 1 && typeof bridge.openAgentBeside === "function" ? bridge : null;
}

export function useSplitBridge() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

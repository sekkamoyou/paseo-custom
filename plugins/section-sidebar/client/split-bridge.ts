import { useEffect, useSyncExternalStore } from "react";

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

function subscribe(listener: () => void) {
  const listeners = (globals[listenersKey] ??= new Set());
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function getSnapshot(): SplitViewBridgeApi | null {
  const bridge = globals[bridgeKey];
  return bridge?.version === 1 && typeof bridge.openAgentBeside === "function" ? bridge : null;
}

export function registerCustomSidebarActive(): () => void {
  const notify = () => {
    for (const listener of [...(globals[customSidebarListenersKey] ?? [])]) {
      listener();
    }
  };

  globals[customSidebarCountKey] = (globals[customSidebarCountKey] ?? 0) + 1;
  notify();

  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    const next = Math.max(0, (globals[customSidebarCountKey] ?? 0) - 1);
    if (next === 0) {
      delete globals[customSidebarCountKey];
    } else {
      globals[customSidebarCountKey] = next;
    }
    notify();
  };
}

export function useSplitBridge() {
  useEffect(() => registerCustomSidebarActive(), []);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

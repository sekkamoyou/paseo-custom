import { expect, mock, test } from "bun:test";
import { PluginWorkspaceUnavailableError, type PluginWorkspaceLayout } from "@getpaseo/plugin/client";
import {
  createSplitViewBridge,
  isCustomSidebarActive,
  registerSplitViewBridge,
  subscribeCustomSidebarActive,
  type SplitViewBridgeApi,
} from "../client/split-bridge";

const bridgeKey = Symbol.for("paseo-custom.split-view.v1");
const listenersKey = Symbol.for("paseo-custom.split-view.v1.listeners");
const globals = globalThis as typeof globalThis & {
  [bridgeKey]?: SplitViewBridgeApi;
  [listenersKey]?: Set<() => void>;
};
const customSidebarCountKey = Symbol.for(
  "paseo-custom.split-view.v1.custom-sidebar-count",
);
const customSidebarListenersKey = Symbol.for(
  "paseo-custom.split-view.v1.custom-sidebar-listeners",
);
const customSidebarGlobals = globalThis as typeof globalThis & {
  [customSidebarCountKey]?: number;
  [customSidebarListenersKey]?: Set<() => void>;
};

function setCustomSidebarCount(count: number) {
  if (count <= 0) {
    delete customSidebarGlobals[customSidebarCountKey];
  } else {
    customSidebarGlobals[customSidebarCountKey] = count;
  }
  for (const listener of [
    ...(customSidebarGlobals[customSidebarListenersKey] ?? []),
  ]) {
    listener();
  }
}

test("publishes the bridge and notifies subscribers when it starts and stops", () => {
  const bridge: SplitViewBridgeApi = { version: 1, openAgentBeside: () => ({ ok: true }) };
  const listener = mock(() => globals[bridgeKey]);
  const listeners = (globals[listenersKey] ??= new Set());
  listeners.add(listener);
  const unregister = registerSplitViewBridge(bridge);
  try {
    expect(globals[bridgeKey]).toBe(bridge);
    expect(listener.mock.results.map((result) => result.value)).toEqual([bridge]);

    unregister();
    unregister();
    expect(globals[bridgeKey]).toBeUndefined();
    expect(listener.mock.results.map((result) => result.value)).toEqual([bridge, undefined]);
  } finally {
    listeners.delete(listener);
    unregister();
  }
});

test("stale cleanup leaves a replacement bridge registered", () => {
  const first: SplitViewBridgeApi = { version: 1, openAgentBeside: () => ({ ok: true }) };
  const second = { ...first };
  const unregisterFirst = registerSplitViewBridge(first);
  const unregisterSecond = registerSplitViewBridge(second);
  try {
    unregisterFirst();
    expect(globals[bridgeKey]).toBe(second);
  } finally {
    unregisterSecond();
  }
});

test("opens a native beside tab with the source session's flat params", () => {
  const open = mock(() => ({ tabId: "chat", paneId: "side" }));
  const workspaceLayout = mock((workspaceId: string): PluginWorkspaceLayout => ({
    workspaceId,
    open,
    focus: () => {},
    close: () => {},
    move: () => ({ tabId: "chat", paneId: "side" }),
    closePane: () => {},
    explorer: { show: () => {}, hide: () => {}, toggle: () => {} },
    get: () => ({
      panes: [], tabs: [], focusedPaneId: null, focusedTabId: null, explorer: { visible: false },
    }),
    subscribe: () => () => {},
  }));
  const bridge = createSplitViewBridge({ workspaceLayout });
  const params = { agentId: "agent-1", hostId: "source-host", title: "Review", projectName: "Project" };

  expect(bridge.openAgentBeside({ targetWorkspaceId: "workspace-1", ...params })).toEqual({ ok: true });
  expect(workspaceLayout).toHaveBeenCalledWith("workspace-1");
  expect(open).toHaveBeenCalledWith({ panelId: "session-chat", params }, { placement: { type: "beside" } });
});

test("reports an unavailable workspace separately from other errors", () => {
  const input = { targetWorkspaceId: "workspace-1", agentId: "agent-1" };
  const unavailable = createSplitViewBridge({
    workspaceLayout: () => { throw new PluginWorkspaceUnavailableError("Unavailable"); },
  });
  const failed = createSplitViewBridge({
    workspaceLayout: () => { throw new Error("Failed"); },
  });

  expect(unavailable.openAgentBeside(input)).toEqual({
    ok: false, errorCode: "WORKSPACE_UNAVAILABLE", error: "Unavailable",
  });
  expect(failed.openAgentBeside(input)).toEqual({
    ok: false, errorCode: "FAILED", error: "Failed",
  });
});

test("tracks ref-counted custom sidebar mounts through the runtime Symbol protocol", () => {
  delete customSidebarGlobals[customSidebarCountKey];
  delete customSidebarGlobals[customSidebarListenersKey];
  const listener = mock(() => isCustomSidebarActive());
  const unsubscribe = subscribeCustomSidebarActive(listener);
  try {
    expect(isCustomSidebarActive()).toBe(false);

    setCustomSidebarCount(1);
    expect(isCustomSidebarActive()).toBe(true);

    // Overlapping mount: still active.
    setCustomSidebarCount(2);
    expect(isCustomSidebarActive()).toBe(true);

    // One mount cleaned up while another remains.
    setCustomSidebarCount(1);
    expect(isCustomSidebarActive()).toBe(true);

    // Final cleanup returns to inactive.
    setCustomSidebarCount(0);
    expect(isCustomSidebarActive()).toBe(false);

    expect(listener.mock.results.map((result) => result.value)).toEqual([
      true,
      true,
      true,
      false,
    ]);
  } finally {
    unsubscribe();
    delete customSidebarGlobals[customSidebarCountKey];
    delete customSidebarGlobals[customSidebarListenersKey];
  }
});

test("unsubscribing stops custom sidebar active notifications", () => {
  delete customSidebarGlobals[customSidebarCountKey];
  delete customSidebarGlobals[customSidebarListenersKey];
  const listener = mock(() => {});
  const unsubscribe = subscribeCustomSidebarActive(listener);
  try {
    setCustomSidebarCount(1);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    setCustomSidebarCount(0);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(isCustomSidebarActive()).toBe(false);
  } finally {
    unsubscribe();
    delete customSidebarGlobals[customSidebarCountKey];
    delete customSidebarGlobals[customSidebarListenersKey];
  }
});

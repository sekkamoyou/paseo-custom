import { describe, expect, mock, test } from "bun:test";
import { registerCustomSidebarActive } from "../client/split-bridge";

const countKey = Symbol.for(
  "paseo-custom.split-view.v1.custom-sidebar-count",
);
const listenersKey = Symbol.for(
  "paseo-custom.split-view.v1.custom-sidebar-listeners",
);
const globals = globalThis as typeof globalThis & {
  [countKey]?: number;
  [listenersKey]?: Set<() => void>;
};

function resetProtocolState() {
  delete globals[countKey];
  delete globals[listenersKey];
}

describe("registerCustomSidebarActive", () => {
  test("increments the shared counter, notifies listeners, and cleans up to zero", () => {
    resetProtocolState();
    const listener = mock(() => {});
    (globals[listenersKey] ??= new Set()).add(listener);
    try {
      expect(globals[countKey]).toBeUndefined();

      const release = registerCustomSidebarActive();
      expect(globals[countKey]).toBe(1);
      expect(listener).toHaveBeenCalledTimes(1);

      release();
      expect(globals[countKey]).toBeUndefined();
      expect(listener).toHaveBeenCalledTimes(2);
    } finally {
      globals[listenersKey]?.delete(listener);
      resetProtocolState();
    }
  });

  test("ref-counts overlapping mounts", () => {
    resetProtocolState();
    try {
      const releaseFirst = registerCustomSidebarActive();
      const releaseSecond = registerCustomSidebarActive();
      expect(globals[countKey]).toBe(2);

      releaseFirst();
      expect(globals[countKey]).toBe(1);

      releaseSecond();
      expect(globals[countKey]).toBeUndefined();
    } finally {
      resetProtocolState();
    }
  });

  test("is idempotent on double cleanup and does not decrement another mount", () => {
    resetProtocolState();
    const listener = mock(() => {});
    (globals[listenersKey] ??= new Set()).add(listener);
    try {
      const releaseFirst = registerCustomSidebarActive();
      const releaseSecond = registerCustomSidebarActive();
      expect(globals[countKey]).toBe(2);
      expect(listener).toHaveBeenCalledTimes(2);

      releaseFirst();
      expect(globals[countKey]).toBe(1);
      expect(listener).toHaveBeenCalledTimes(3);

      releaseFirst();
      expect(globals[countKey]).toBe(1);
      expect(listener).toHaveBeenCalledTimes(3);

      releaseSecond();
      expect(globals[countKey]).toBeUndefined();
      expect(listener).toHaveBeenCalledTimes(4);

      releaseSecond();
      expect(globals[countKey]).toBeUndefined();
      expect(listener).toHaveBeenCalledTimes(4);
    } finally {
      globals[listenersKey]?.delete(listener);
      resetProtocolState();
    }
  });

  test("clamps cleanup at zero when the shared counter is missing", () => {
    resetProtocolState();
    try {
      const release = registerCustomSidebarActive();
      expect(globals[countKey]).toBe(1);
      delete globals[countKey];
      release();
      expect(globals[countKey]).toBeUndefined();
    } finally {
      resetProtocolState();
    }
  });
});

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { PluginSettings, PluginSettingsState } from "@getpaseo/plugin/server";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import contribute from "../index.server";
import { GENERATIVE_UI_AUTO_PROMPT } from "../server/prompt";
import { GenerativeUiStateStore } from "../server/state";
import {
  DEFAULT_WIDGET_MAX_HEIGHT,
  GenerativeUiSettingsSchema,
} from "../shared/contracts";

type SettingsValues = {
  defaultEnabled: boolean;
  defaultMaxHeight: number;
};

function createFakeSettings(initial: SettingsValues) {
  let state: PluginSettingsState<typeof GenerativeUiSettingsSchema> = {
    status: "ready",
    revision: "1",
    values: initial,
  } as PluginSettingsState<typeof GenerativeUiSettingsSchema>;
  const listeners = new Set<
    (state: PluginSettingsState<typeof GenerativeUiSettingsSchema>) => void | Promise<void>
  >();

  const settings = {
    async read() {
      return state;
    },
    subscribe(
      listener: (
        state: PluginSettingsState<typeof GenerativeUiSettingsSchema>,
      ) => void | Promise<void>,
    ) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  } as unknown as PluginSettings<typeof GenerativeUiSettingsSchema>;

  return {
    settings,
    emit(next: SettingsValues) {
      state = {
        status: "ready",
        revision: String(Number(state.revision) + 1),
        values: next,
      } as PluginSettingsState<typeof GenerativeUiSettingsSchema>;
      for (const listener of listeners) {
        void listener(state);
      }
    },
    listenerCount() {
      return listeners.size;
    },
  };
}

let tempHome = "";
let originalPaseoHome: string | undefined;

beforeEach(async () => {
  originalPaseoHome = process.env.PASEO_HOME;
  tempHome = await mkdtemp(path.join(tmpdir(), "paseo-generative-ui-test-"));
  process.env.PASEO_HOME = tempHome;
});

afterEach(async () => {
  if (originalPaseoHome === undefined) {
    delete process.env.PASEO_HOME;
  } else {
    process.env.PASEO_HOME = originalPaseoHome;
  }
  if (tempHome) {
    await rm(tempHome, { recursive: true, force: true });
    tempHome = "";
  }
});

describe("GenerativeUiSettingsSchema", () => {
  test("defaults to off and 760px max height", () => {
    const parsed = GenerativeUiSettingsSchema.parse({});
    expect(parsed.defaultEnabled).toBe(false);
    expect(parsed.defaultMaxHeight).toBe(DEFAULT_WIDGET_MAX_HEIGHT);
  });
});

describe("GenerativeUiStateStore", () => {
  test("resolves metadata > override > default precedence", async () => {
    const fake = createFakeSettings({ defaultEnabled: false, defaultMaxHeight: 800 });
    const store = new GenerativeUiStateStore(fake.settings);
    await store.init();

    expect(store.resolveForAgent("agent-1")).toEqual({
      enabled: false,
      defaultEnabled: false,
      source: "default",
      defaultMaxHeight: 800,
    });

    expect(store.resolveForAgent("agent-1", { generativeUi: true })).toMatchObject({
      enabled: true,
      source: "metadata",
    });

    expect(store.resolveForAgent("agent-1", undefined, true)).toMatchObject({
      enabled: true,
      source: "metadata",
    });

    store.setForAgent("agent-1", true);
    expect(store.resolveForAgent("agent-1")).toMatchObject({
      enabled: true,
      source: "override",
    });
    expect(store.resolveForAgent("agent-1", { generativeUi: false })).toMatchObject({
      enabled: false,
      source: "metadata",
    });
    expect(store.resolveForAgent("agent-1", undefined, false)).toMatchObject({
      enabled: false,
      source: "metadata",
    });
    expect(store.resolveForAgent("agent-1", undefined, true)).toMatchObject({
      enabled: true,
      source: "metadata",
    });

    store.setForAgent("agent-1", null);
    expect(store.resolveForAgent("agent-1", { generativeUi: false })).toMatchObject({
      enabled: false,
      source: "metadata",
    });
    expect(store.resolveForAgent("agent-1")).toMatchObject({
      enabled: false,
      source: "default",
    });

    store.dispose();
    expect(fake.listenerCount()).toBe(0);
  });

  test("persists overrides to disk and reloads them", async () => {
    const fake = createFakeSettings({ defaultEnabled: true, defaultMaxHeight: 760 });
    const first = new GenerativeUiStateStore(fake.settings);
    await first.init();
    await first.setForAgent("agent-a", false);
    await first.setForAgent("agent-b", true);
    expect(first.getOverrideCount()).toBe(2);
    first.dispose();

    const second = new GenerativeUiStateStore(fake.settings);
    await second.init();
    expect(second.getOverrideCount()).toBe(2);
    expect(second.resolveForAgent("agent-a")).toMatchObject({
      enabled: false,
      source: "override",
    });
    expect(second.resolveForAgent("agent-b")).toMatchObject({
      enabled: true,
      source: "override",
    });

    const cleared = await second.clearAllOverrides();
    expect(cleared).toBe(2);
    expect(second.getOverrideCount()).toBe(0);
    second.dispose();
  });

  test("caps overrides at 250 entries using LRU eviction", async () => {
    const fake = createFakeSettings({ defaultEnabled: true, defaultMaxHeight: 760 });
    const store = new GenerativeUiStateStore(fake.settings);
    await store.init();

    for (let i = 0; i < 251; i += 1) {
      await store.setForAgent(`agent-${i}`, false);
    }
    expect(store.getOverrideCount()).toBe(250);
    expect(store.resolveForAgent("agent-0").source).toBe("default");
    expect(store.resolveForAgent("agent-250").source).toBe("override");

    store.dispose();
  });

  test("syncs default settings updates and cleans up", async () => {
    const fake = createFakeSettings({ defaultEnabled: true, defaultMaxHeight: 760 });
    const store = new GenerativeUiStateStore(fake.settings);
    await store.init();
    expect(store.getDefaultMaxHeight()).toBe(760);

    fake.emit({ defaultEnabled: false, defaultMaxHeight: 960 });
    expect(store.getDefaultMaxHeight()).toBe(960);
    expect(store.resolveForAgent("agent-x")).toMatchObject({
      enabled: false,
      defaultEnabled: false,
      source: "default",
    });

    store.dispose();
    expect(fake.listenerCount()).toBe(0);
  });
});

describe("GENERATIVE_UI_AUTO_PROMPT", () => {
  test("describes the inline fenced generative-ui block format and sandbox rules", () => {
    expect(GENERATIVE_UI_AUTO_PROMPT).toContain("```generative-ui");
    expect(GENERATIVE_UI_AUTO_PROMPT).toContain("title:");
    expect(GENERATIVE_UI_AUTO_PROMPT).toContain("subtitle:");
    expect(GENERATIVE_UI_AUTO_PROMPT).toContain("---");
    expect(GENERATIVE_UI_AUTO_PROMPT).toContain("CDN");
    expect(GENERATIVE_UI_AUTO_PROMPT).toContain("320px");
    expect(GENERATIVE_UI_AUTO_PROMPT).toContain("alert()");
    expect(GENERATIVE_UI_AUTO_PROMPT).toContain("confirm()");
    expect(GENERATIVE_UI_AUTO_PROMPT).toContain("prompt()");
    expect(GENERATIVE_UI_AUTO_PROMPT).toContain("window.paseoUI");
    expect(GENERATIVE_UI_AUTO_PROMPT).toContain("--paseo-bg");
    expect(GENERATIVE_UI_AUTO_PROMPT).toContain("--paseo-surface");
    expect(GENERATIVE_UI_AUTO_PROMPT).toContain("--paseo-surface-2");
    expect(GENERATIVE_UI_AUTO_PROMPT).toContain("--paseo-border");
    expect(GENERATIVE_UI_AUTO_PROMPT).toContain("--paseo-fg");
    expect(GENERATIVE_UI_AUTO_PROMPT).toContain("--paseo-muted");
    expect(GENERATIVE_UI_AUTO_PROMPT).toContain("--paseo-accent");
    expect(GENERATIVE_UI_AUTO_PROMPT).toContain("--paseo-blue");
    expect(GENERATIVE_UI_AUTO_PROMPT).toContain("--paseo-success");
    expect(GENERATIVE_UI_AUTO_PROMPT).toContain("--paseo-warning");
    expect(GENERATIVE_UI_AUTO_PROMPT).toContain("--paseo-danger");
    expect(GENERATIVE_UI_AUTO_PROMPT).not.toContain("render_ui");
  });
});

describe("agent.open.before hook", () => {
  function createFakeServer(settings: PluginSettings<typeof GenerativeUiSettingsSchema>) {
    const hooks = new Map<string, (payload: unknown, context: unknown) => unknown>();
    const handlers = new Map<string, (input: unknown, context: unknown) => unknown>();
    const server = {
      registerSettings() {
        return settings;
      },
      handle(contract: { name: string }, handler: (input: unknown, context: unknown) => unknown) {
        handlers.set(contract.name, handler);
      },
      addHook(name: string, handler: (payload: unknown, context: unknown) => unknown) {
        hooks.set(name, handler);
        return () => {
          hooks.delete(name);
        };
      },
    } as never;
    return { server, hooks, handlers };
  }

  function makeRequest(overrides: Record<string, unknown> = {}) {
    return {
      agentId: "agent-hook",
      workspaceId: null,
      provider: "claude",
      cwd: "/tmp",
      reason: "refresh",
      purpose: "interactive",
      title: null,
      background: false,
      labels: {},
      metadata: {},
      capabilities: {
        tools: true,
        disabledTools: [],
        appendSystemPrompt: true,
        mcpServers: true,
      },
      appendSystemPrompt: [],
      tools: [],
      env: {},
      mcpServers: {},
      ...overrides,
    };
  }

  test("injects nothing when Generative UI is off", async () => {
    const fake = createFakeSettings({ defaultEnabled: false, defaultMaxHeight: 760 });
    const { server, hooks } = createFakeServer(fake.settings);
    const cleanup = contribute(server);
    const hook = hooks.get("agent.open.before");
    expect(hook).toBeDefined();
    if (!hook) return;

    const result = await hook({ request: makeRequest() }, {});
    expect(result).toBeUndefined();
    await cleanup();
  });

  test("injects only the auto prompt when enabled, deduped", async () => {
    const fake = createFakeSettings({ defaultEnabled: false, defaultMaxHeight: 760 });
    const { server, hooks } = createFakeServer(fake.settings);
    const cleanup = contribute(server);
    const hook = hooks.get("agent.open.before");
    if (!hook) return;

    const request = makeRequest({ metadata: { generativeUi: true } });
    const result = (await hook({ request }, {})) as
      | { appendSystemPrompt?: string[]; tools?: unknown[] }
      | undefined;
    expect(result).toBeDefined();
    expect(result?.appendSystemPrompt).toEqual([GENERATIVE_UI_AUTO_PROMPT]);
    expect(result?.tools).toEqual([]);

    const deduped = (await hook(
      {
        request: makeRequest({
          metadata: { generativeUi: true },
          appendSystemPrompt: [GENERATIVE_UI_AUTO_PROMPT],
        }),
      },
      {},
    )) as { appendSystemPrompt?: string[] } | undefined;
    expect(deduped?.appendSystemPrompt).toEqual([GENERATIVE_UI_AUTO_PROMPT]);

    const noCapability = await hook(
      {
        request: makeRequest({
          metadata: { generativeUi: true },
          capabilities: {
            tools: true,
            disabledTools: [],
            appendSystemPrompt: false,
            mcpServers: true,
          },
        }),
      },
      {},
    );
    expect(noCapability).toBeUndefined();

    const nonInteractive = await hook(
      { request: makeRequest({ metadata: { generativeUi: true }, purpose: "history" }) },
      {},
    );
    expect(nonInteractive).toBeUndefined();

    await cleanup();
  });
});

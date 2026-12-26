import { beforeEach, describe, expect, test } from "bun:test";
import { DEFAULT_PROMPT_SUGGESTIONS_SETTINGS } from "../shared/contracts";
import {
  SuggestionService,
  invalidateModelOptionCache,
} from "../server/suggestion-service";

type GenerateParams = Parameters<
  SuggestionService["generateForAgent"]
>[0];
type PaseoLike = GenerateParams["paseo"];

function createFakePaseo(options: {
  snapshotWorkspaceId?: string | null;
  lastMessage?: string | null;
} = {}) {
  const calls = {
    topLevelAgentCreate: [] as unknown[],
    workspaceRefs: [] as string[],
    workspaceAgentCreate: [] as unknown[],
    refreshCalls: 0,
    currentCalls: 0,
  };

  const helper = {
    waitForFinish: async (_timeoutMs?: number) => ({
      status: "idle",
      final: null,
      error: null,
      lastMessage: options.lastMessage ?? "Add a regression test",
    }),
    archive: async () => ({
      archivedAt: "2026-12-27T00:00:00.000Z",
    }),
  };

  const snapshotAgent = {
    id: "agent-1",
    provider: "claude",
    cwd: "/workspace/project",
    workspaceId: options.snapshotWorkspaceId ?? undefined,
    background: false,
    labels: {},
    metadata: {},
    title: "Agent",
  };

  const timelineEntries = [
    {
      item: {
        type: "user_message",
        text: "Add a test for the parser",
      },
    },
    {
      item: {
        type: "assistant_message",
        text: "I added the parser test.",
      },
    },
  ];

  const workspaceHandle = {
    agents: {
      create: async (input: unknown) => {
        calls.workspaceAgentCreate.push(input);
        return helper;
      },
    },
  };

  const agentHandle = {
    timeline: {
      refetch: async () => ({ entries: timelineEntries }),
    },
    current: () => {
      calls.currentCalls += 1;
      return snapshotAgent;
    },
    refresh: async () => {
      calls.refreshCalls += 1;
      return { agent: snapshotAgent, project: null };
    },
  };

  const paseo = {
    providers: {
      snapshot: async () => ({
        entries: [
          {
            provider: "claude",
            label: "Claude",
            enabled: true,
            status: "ready",
          },
        ],
      }),
      listModels: async () => ({
        provider: "claude",
        models: [
          {
            provider: "claude",
            id: "claude-haiku-5-5",
            label: "Haiku 5.5",
            legacy: false,
            description: "Fastest for quick answers",
            thinkingOptions: [
              { id: "off", label: "Off" },
              { id: "low", label: "Low" },
            ],
          },
        ],
      }),
    },
    agents: {
      ref: (agentId: string) => {
        if (agentId !== "agent-1") {
          throw new Error("unexpected agent id");
        }
        return agentHandle;
      },
      create: async (input: unknown) => {
        calls.topLevelAgentCreate.push(input);
        throw new Error("top-level agents.create must not be called");
      },
    },
    workspaces: {
      ref: (workspaceId: string) => {
        calls.workspaceRefs.push(workspaceId);
        return workspaceHandle;
      },
    },
  } as unknown as PaseoLike;

  return { paseo, calls, helper };
}

const settings = {
  ...DEFAULT_PROMPT_SUGGESTIONS_SETTINGS,
  providerModels: {},
};

describe("SuggestionService workspace-scoped helper creation", () => {
  beforeEach(() => {
    invalidateModelOptionCache();
  });

  test("creates the helper through the agent's workspace and never calls top-level agents.create", async () => {
    const { paseo, calls } = createFakePaseo();
    const service = new SuggestionService();

    const state = await service.generateForAgent({
      paseo,
      agentId: "agent-1",
      agentCwd: "/workspace/project",
      agentWorkspaceId: "workspace-123",
      agentProvider: "claude",
      settings,
      force: false,
    });

    expect(state.status).toBe("ready");
    expect(state.suggestion).toBe("Add a regression test");
    expect(calls.workspaceRefs).toEqual(["workspace-123"]);
    expect(calls.workspaceAgentCreate).toHaveLength(1);
    expect(calls.topLevelAgentCreate).toHaveLength(0);
    expect(calls.workspaceAgentCreate[0]).toMatchObject({
      background: true,
      autoArchive: true,
      title: "Prompt suggestion",
      config: {
        provider: "claude/claude-haiku-5-5",
        thinkingOptionId: "off",
      },
    });
    expect(calls.workspaceAgentCreate[0]).not.toHaveProperty("cwd");
  });

  test("resolves a missing workspaceId from the agent handle without creating a workspace", async () => {
    const { paseo, calls } = createFakePaseo({
      snapshotWorkspaceId: "workspace-from-agent",
    });
    const service = new SuggestionService();

    const state = await service.generateForAgent({
      paseo,
      agentId: "agent-1",
      agentCwd: "/workspace/project",
      agentWorkspaceId: null,
      agentProvider: "claude",
      settings,
      force: false,
    });

    expect(state.status).toBe("ready");
    expect(calls.workspaceRefs).toEqual(["workspace-from-agent"]);
    expect(calls.workspaceAgentCreate).toHaveLength(1);
    expect(calls.topLevelAgentCreate).toHaveLength(0);
  });

  test("stays idle and never creates an agent when no workspace can be resolved", async () => {
    const { paseo, calls } = createFakePaseo({
      snapshotWorkspaceId: null,
    });
    const service = new SuggestionService();

    const state = await service.generateForAgent({
      paseo,
      agentId: "agent-1",
      agentCwd: "/workspace/project",
      agentWorkspaceId: null,
      agentProvider: "claude",
      settings,
      force: false,
    });

    expect(state.status).toBe("idle");
    expect(state.suggestion).toBeNull();
    expect(calls.workspaceRefs).toHaveLength(0);
    expect(calls.workspaceAgentCreate).toHaveLength(0);
    expect(calls.topLevelAgentCreate).toHaveLength(0);
  });

  test("returns an informative error on forced regeneration when workspace is missing", async () => {
    const { paseo, calls } = createFakePaseo({
      snapshotWorkspaceId: null,
    });
    const service = new SuggestionService();

    const state = await service.generateForAgent({
      paseo,
      agentId: "agent-1",
      agentCwd: "/workspace/project",
      agentWorkspaceId: null,
      agentProvider: "claude",
      settings,
      force: true,
    });

    expect(state.status).toBe("error");
    expect(state.error).toContain("workspace");
    expect(calls.workspaceRefs).toHaveLength(0);
    expect(calls.workspaceAgentCreate).toHaveLength(0);
    expect(calls.topLevelAgentCreate).toHaveLength(0);
  });
});

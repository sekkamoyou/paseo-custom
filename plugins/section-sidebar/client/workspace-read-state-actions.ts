import type {
  AgentRef,
  PluginPaseoApi,
  WorkspaceRef,
} from "@getpaseo/plugin/client";

type WorkspaceReadStateHandle = {
  clearAttention?: () => Promise<void>;
  markUnread?: () => Promise<void>;
};

type AgentReadStateHandle = {
  clearAttention?: () => Promise<void>;
};

export type ReadStateActionResult = "cleared" | "unsupported" | "failed";

export async function clearWorkspaceAttention(
  paseo: PluginPaseoApi,
  workspaceRef: WorkspaceRef,
): Promise<ReadStateActionResult> {
  const handle = paseo.workspaces.ref(
    workspaceRef,
  ) as unknown as WorkspaceReadStateHandle;
  if (typeof handle.clearAttention !== "function") {
    return "unsupported";
  }
  try {
    await handle.clearAttention();
    return "cleared";
  } catch {
    return "failed";
  }
}

export async function markWorkspaceUnread(
  paseo: PluginPaseoApi,
  workspaceRef: WorkspaceRef,
): Promise<ReadStateActionResult> {
  const handle = paseo.workspaces.ref(
    workspaceRef,
  ) as unknown as WorkspaceReadStateHandle;
  if (typeof handle.markUnread !== "function") {
    return "unsupported";
  }
  try {
    await handle.markUnread();
    return "cleared";
  } catch {
    return "failed";
  }
}

export async function clearAgentAttention(
  paseo: PluginPaseoApi,
  agentRef: AgentRef,
): Promise<ReadStateActionResult> {
  const handle = paseo.agents.ref(
    agentRef,
  ) as unknown as AgentReadStateHandle;
  if (typeof handle.clearAttention !== "function") {
    return "unsupported";
  }
  try {
    await handle.clearAttention();
    return "cleared";
  } catch {
    return "failed";
  }
}

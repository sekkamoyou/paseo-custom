import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const projectIconRpc = defineRpc({
  name: "project.icon.get",
  input: z.object({
    projectId: z.string().min(1),
    rootPath: z.string().min(1),
    hostId: z.string().optional(),
  }),
  output: z.object({
    dataUri: z.string().nullable(),
    svg: z.string().nullable(),
  }),
});

export const projectIconSetRpc = defineRpc({
  name: "project.icon.set",
  input: z.object({
    projectId: z.string().min(1),
    hostId: z.string().optional(),
    sourcePath: z.string().optional(),
    dataUri: z.string().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    revision: z.string().nullable(),
    error: z.string().nullable(),
  }),
});

export const projectIconClearRpc = defineRpc({
  name: "project.icon.clear",
  input: z.object({
    projectId: z.string().min(1),
    hostId: z.string().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    error: z.string().nullable(),
  }),
});

export const projectIconsBatchRpc = defineRpc({
  name: "project.icons.batch",
  input: z.object({
    projects: z
      .array(
        z.object({
          projectId: z.string().min(1),
          rootPath: z.string().min(1),
          hostId: z.string().optional(),
        }),
      )
      .max(100),
  }),
  output: z.object({
    icons: z.record(
      z.string(),
      z.object({
        dataUri: z.string().nullable(),
        svg: z.string().nullable(),
      }),
    ),
  }),
});

export const projectDirectoriesListRpc = defineRpc({
  name: "project.directories.list",
  input: z.object({
    path: z.string().optional(),
    hostId: z.string().optional(),
    showHidden: z.boolean().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    currentPath: z.string().nullable(),
    parentPath: z.string().nullable(),
    homePath: z.string().nullable(),
    entries: z.array(
      z.object({
        name: z.string(),
        path: z.string(),
        isGitRepo: z.boolean(),
      }),
    ),
    truncated: z.boolean(),
    remoteUnsupported: z.boolean(),
    error: z.string().nullable(),
  }),
});

export const projectDirectoryPickRpc = defineRpc({
  name: "project.directories.pick",
  input: z.object({
    initialPath: z.string().optional(),
    hostId: z.string().optional(),
    prompt: z.string().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    path: z.string().nullable(),
    cancelled: z.boolean(),
    remoteUnsupported: z.boolean(),
    unsupported: z.boolean(),
    error: z.string().nullable(),
  }),
});

export const projectCreateRpc = defineRpc({
  name: "project.create",
  input: z.object({
    path: z.string().min(1),
    hostId: z.string().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    projectId: z.string().nullable(),
    displayName: z.string().nullable(),
    rootPath: z.string().nullable(),
    error: z.string().nullable(),
  }),
});

export const projectRenameRpc = defineRpc({
  name: "project.rename",
  input: z.object({
    projectId: z.string().min(1),
    customName: z.string().nullable(),
    hostId: z.string().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    error: z.string().nullable(),
  }),
});

export const projectDeleteRpc = defineRpc({
  name: "project.delete",
  input: z.object({
    projectId: z.string().min(1),
    hostId: z.string().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    error: z.string().nullable(),
  }),
});

export const agentRenameRpc = defineRpc({
  name: "agent.rename",
  input: z.object({
    agentId: z.string().min(1),
    name: z.string().min(1),
    hostId: z.string().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    error: z.string().nullable(),
  }),
});

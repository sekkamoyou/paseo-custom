import { expect, test } from "bun:test";
import {
  getWorkspaceProjectGroupKey,
  resolveWorkspaceProjectDisplayName,
  type WorkspaceProjectNameOrigin,
} from "../client/workspace-project";

test("groups workspaces with a project ref by project key", () => {
  expect(
    getWorkspaceProjectGroupKey({
      project: { key: "srv_1:prj_1" },
      projectId: "prj_1",
      hostId: "srv_1",
      id: "ws_1",
    }),
  ).toBe("srv_1:prj_1");
});

test("falls back to projectId when workspace.project is null", () => {
  expect(
    getWorkspaceProjectGroupKey({
      project: null,
      projectId: "prj_2",
      hostId: "srv_1",
      id: "ws_2",
    }),
  ).toBe("prj_2");
});

test("groups projectless workspaces on the same host under one no-project key", () => {
  const first = getWorkspaceProjectGroupKey({
    project: null,
    projectId: null,
    hostId: "srv_1",
    id: "ws_3",
  });
  const second = getWorkspaceProjectGroupKey({
    project: null,
    projectId: null,
    hostId: "srv_1",
    id: "ws_4",
  });
  expect(first).toBe("__no_project__:srv_1");
  expect(second).toBe(first);

  expect(
    getWorkspaceProjectGroupKey({
      project: null,
      projectId: null,
      hostId: "srv_2",
      id: "ws_5",
    }),
  ).toBe("__no_project__:srv_2");
});

test("inherits project display name from parent workspace", () => {
  const origins = new Map<string, WorkspaceProjectNameOrigin>([
    [
      "wks_parent",
      {
        workspaceKey: "wks_parent",
        projectDisplayName: "alpha",
        parentWorkspaceKey: null,
      },
    ],
    [
      "wks_child",
      {
        workspaceKey: "wks_child",
        projectDisplayName: null,
        parentWorkspaceKey: "wks_parent",
      },
    ],
  ]);

  expect(
    resolveWorkspaceProjectDisplayName(
      {
        key: "wks_child",
        projectDisplayName: null,
        parentWorkspace: { key: "wks_parent" },
      },
      origins,
    ),
  ).toBe("alpha");
  expect(
    resolveWorkspaceProjectDisplayName(
      {
        key: "wks_grandchild",
        projectDisplayName: null,
        parentWorkspace: { key: "wks_child" },
      },
      origins,
    ),
  ).toBe("alpha");
});

test("parent workspace name resolution terminates on cycles", () => {
  const origins = new Map<string, WorkspaceProjectNameOrigin>([
    [
      "wks_a",
      {
        workspaceKey: "wks_a",
        projectDisplayName: null,
        parentWorkspaceKey: "wks_b",
      },
    ],
    [
      "wks_b",
      {
        workspaceKey: "wks_b",
        projectDisplayName: null,
        parentWorkspaceKey: "wks_a",
      },
    ],
  ]);

  expect(
    resolveWorkspaceProjectDisplayName(
      {
        key: "wks_a",
        projectDisplayName: null,
        parentWorkspace: { key: "wks_b" },
      },
      origins,
    ),
  ).toBe("");
});

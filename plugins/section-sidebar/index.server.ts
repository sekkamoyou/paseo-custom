import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  createProject,
  deleteProject,
  getProjectIcon,
  renameAgent,
  renameProject,
} from "./server/project-actions";
import { categorySettings } from "./shared/categories";
import {
  agentRenameRpc,
  projectCreateRpc,
  projectDeleteRpc,
  projectIconRpc,
  projectRenameRpc,
} from "./shared/rpc";

export default function contribute(server: PluginServerContext) {
  server.registerSettings(categorySettings);
  server.handle(projectIconRpc, getProjectIcon);
  server.handle(projectCreateRpc, createProject);
  server.handle(projectRenameRpc, renameProject);
  server.handle(projectDeleteRpc, deleteProject);
  server.handle(agentRenameRpc, renameAgent);
  return () => {};
}

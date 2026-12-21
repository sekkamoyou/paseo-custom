import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  clearProjectCustomIconImage,
  createProject,
  deleteProject,
  getProjectIcon,
  getProjectIconsBatch,
  listProjectDirectories,
  pickProjectDirectory,
  renameAgent,
  renameProject,
  setProjectCustomIconImage,
} from "./server/project-actions";
import { categorySettings } from "./shared/categories";
import {
  agentRenameRpc,
  projectCreateRpc,
  projectDeleteRpc,
  projectDirectoriesListRpc,
  projectDirectoryPickRpc,
  projectIconClearRpc,
  projectIconRpc,
  projectIconSetRpc,
  projectIconsBatchRpc,
  projectRenameRpc,
} from "./shared/rpc";

export default function contribute(server: PluginServerContext) {
  server.registerSettings(categorySettings);
  server.handle(projectIconRpc, getProjectIcon);
  server.handle(projectIconSetRpc, setProjectCustomIconImage);
  server.handle(projectIconClearRpc, clearProjectCustomIconImage);
  server.handle(projectIconsBatchRpc, getProjectIconsBatch);
  server.handle(projectDirectoriesListRpc, listProjectDirectories);
  server.handle(projectDirectoryPickRpc, pickProjectDirectory);
  server.handle(projectCreateRpc, createProject);
  server.handle(projectRenameRpc, renameProject);
  server.handle(projectDeleteRpc, deleteProject);
  server.handle(agentRenameRpc, renameAgent);
  return () => {};
}

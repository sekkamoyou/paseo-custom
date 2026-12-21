import type { PluginServerContext } from "@getpaseo/plugin/server";
import { getUsageReports } from "./server/usage-service";
import { usageReportsRpc, usageSidebarSettings } from "./shared/contracts";

export default function contribute(server: PluginServerContext) {
  server.registerSettings(usageSidebarSettings);
  server.handle(usageReportsRpc, getUsageReports);
  return () => {};
}

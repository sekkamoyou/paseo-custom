import type { PluginServerContext } from "@getpaseo/plugin/server";
import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import {
  DEFAULT_REMOTE_PREVIEW_SETTINGS,
  RemotePreviewSettingsSchema,
  detectAgentLinksRpc,
  detectWorkspaceLinksRpc,
  htmlAssetRpc,
  htmlBundleRpc,
  remotePreviewSettings,
  tunnelStartRpc,
  tunnelStatusRpc,
  tunnelStopRpc,
  type RemotePreviewSettingsValues,
} from "./shared/contracts";
import {
  bundleHtmlFile,
  loadLocalHtmlAsset,
} from "./server/html-bundler";
import {
  detectAgentLinks,
  detectWorkspaceLinks,
  resolveMissingHtmlPath,
  resolveWorkspaceDirectory,
} from "./server/link-scanner";
import { TunnelManager } from "./server/tunnel-manager";
import { normalizeInputFilePath } from "./shared/preview-logic";

const MEGABYTE = 1024 * 1024;

export default function contribute(server: PluginServerContext) {
  const settingsHandle = server.registerSettings(remotePreviewSettings);
  const tunnels = new TunnelManager();
  let disposed = false;
  let currentSettings: RemotePreviewSettingsValues = {
    ...DEFAULT_REMOTE_PREVIEW_SETTINGS,
  };

  const applySettingsState = (
    state: Awaited<ReturnType<typeof settingsHandle.read>>,
  ) => {
    if (disposed || state.status !== "ready") return;
    const parsed = RemotePreviewSettingsSchema.safeParse(state.values);
    if (!parsed.success) return;
    currentSettings = parsed.data;
    tunnels.setSettings(parsed.data);
  };

  void settingsHandle
    .read()
    .then(applySettingsState)
    .catch(() => {});

  const unsubscribeSettings = settingsHandle.subscribe((state) => {
    applySettingsState(state);
  });

  server.handle(htmlBundleRpc, async (input, context) => {
    const workspacePath = input.workspacePath?.trim()
      ? input.workspacePath
      : input.workspaceId
        ? ((await resolveWorkspaceDirectory(context.paseo, input.workspaceId)) ??
          undefined)
        : undefined;
    const resolvedPath = normalizeInputFilePath(
      input.path,
      homedir(),
      workspacePath,
    );
    const fallbackTitle =
      path.basename(resolvedPath || input.path) || "HTML";
    if (!resolvedPath) {
      return {
        ok: false,
        filePath: "",
        html: "",
        title: fallbackTitle,
        mtimeMs: 0,
        byteLength: 0,
        assetCount: 0,
        skipped: [],
        externalResourceOrigins: [],
        error: "Enter an HTML file path.",
      };
    }

    let targetPath = resolvedPath;
    let directStatFailed = false;
    try {
      await fs.stat(resolvedPath);
    } catch {
      directStatFailed = true;
    }
    if (directStatFailed) {
      const resolution = await resolveMissingHtmlPath(
        input.path,
        resolvedPath,
        context.paseo,
        input.workspaceId,
        workspacePath,
      );
      if (!resolution.path) {
        return {
          ok: false,
          filePath: resolvedPath,
          html: "",
          title: fallbackTitle,
          mtimeMs: 0,
          byteLength: 0,
          assetCount: 0,
          skipped: [],
          externalResourceOrigins: [],
          error:
            resolution.error ||
            `Could not find the HTML file. Checked path: ${resolvedPath}.`,
        };
      }
      targetPath = resolution.path;
    }

    try {
      const result = await bundleHtmlFile(targetPath, {
        workspacePath: workspacePath ?? undefined,
        maxAssetBytes: currentSettings.maxAssetSizeMb * MEGABYTE,
        maxTotalBytes: currentSettings.maxBundleSizeMb * MEGABYTE,
      });
      return {
        ok: true,
        filePath: targetPath,
        html: result.html,
        title: result.title,
        mtimeMs: result.mtimeMs,
        byteLength: result.byteLength,
        assetCount: result.assetCount,
        skipped: result.skipped,
        externalResourceOrigins: result.externalResourceOrigins,
        error: null,
      };
    } catch (error) {
      const message =
        error instanceof Error && error.message
          ? error.message
          : "Could not bundle this HTML file.";
      return {
        ok: false,
        filePath: targetPath,
        html: "",
        title: path.basename(targetPath) || fallbackTitle,
        mtimeMs: 0,
        byteLength: 0,
        assetCount: 0,
        skipped: [],
        externalResourceOrigins: [],
        error: message,
      };
    }
  });

  server.handle(htmlAssetRpc, async (input) => {
    const workspacePath = input.workspacePath?.trim() || undefined;
    const baseFilePath =
      normalizeInputFilePath(input.baseFilePath, homedir(), workspacePath) ||
      input.baseFilePath;
    return loadLocalHtmlAsset(baseFilePath, input.ref, {
      workspacePath,
      maxAssetBytes: currentSettings.maxAssetSizeMb * MEGABYTE,
    });
  });

  server.handle(detectWorkspaceLinksRpc, async (input, context) =>
    detectWorkspaceLinks(context.paseo, input.workspaceId),
  );

  server.handle(detectAgentLinksRpc, async (input, context) =>
    detectAgentLinks(context.paseo, input.agentId, input.workspaceId),
  );

  server.handle(tunnelStatusRpc, async () => ({
    tunnels: tunnels.getStatus(),
  }));

  server.handle(tunnelStartRpc, async (input) => tunnels.startTunnel(input));

  server.handle(tunnelStopRpc, async (input) =>
    tunnels.stopTunnel(input.id),
  );

  return async () => {
    disposed = true;
    try {
      await unsubscribeSettings();
    } catch {
      // Ignore settings unsubscribe errors during plugin teardown.
    }
    try {
      await tunnels.disposeAll();
    } catch {
      // Disposal is best-effort and must not reject plugin cleanup.
    }
  };
}

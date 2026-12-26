import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const RemotePreviewSettingsSchema = z.object({
  /** Allow bundled previews to load resources from external HTTPS origins. */
  allowExternalResources: z.boolean().default(true),
  /** Maximum size of a single inlined local asset, in megabytes. */
  maxAssetSizeMb: z.number().int().min(1).max(25).default(5),
  /** Maximum total bundle budget for inlined assets, in megabytes. */
  maxBundleSizeMb: z.number().int().min(2).max(50).default(15),
  /** Which tunnel provider to try first. `"auto"` tries Tailscale Serve, then cloudflared. */
  preferredTunnelProvider: z
    .enum(["auto", "tailscale-serve", "cloudflared"])
    .default("auto"),
  /** Optional absolute path to the `tailscale` binary. Empty uses PATH. */
  tailscaleBinaryPath: z.string().default(""),
  /** Optional absolute path to the `cloudflared` binary. Empty uses PATH. */
  cloudflaredBinaryPath: z.string().default(""),
});

export type RemotePreviewSettingsValues = z.infer<
  typeof RemotePreviewSettingsSchema
>;

export const DEFAULT_REMOTE_PREVIEW_SETTINGS: RemotePreviewSettingsValues = {
  allowExternalResources: true,
  maxAssetSizeMb: 5,
  maxBundleSizeMb: 15,
  preferredTunnelProvider: "auto",
  tailscaleBinaryPath: "",
  cloudflaredBinaryPath: "",
};

export const remotePreviewSettings = defineSettings({
  id: "remote-preview",
  scope: "host",
  version: 1,
  schema: RemotePreviewSettingsSchema,
});

export const SkippedAssetSchema = z.object({
  ref: z.string(),
  reason: z.string(),
});
export type SkippedAsset = z.infer<typeof SkippedAssetSchema>;

export const HtmlBundleResultSchema = z.object({
  ok: z.boolean(),
  filePath: z.string(),
  html: z.string(),
  title: z.string(),
  mtimeMs: z.number(),
  byteLength: z.number().int().nonnegative(),
  assetCount: z.number().int().nonnegative(),
  skipped: z.array(SkippedAssetSchema),
  externalResourceOrigins: z.array(z.string()),
  error: z.string().nullable(),
});
export type HtmlBundleResult = z.infer<typeof HtmlBundleResultSchema>;

export const htmlBundleRpc = defineRpc({
  name: "preview.html.bundle",
  input: z.object({
    path: z.string().min(1),
    workspacePath: z.string().optional(),
    workspaceId: z.string().optional(),
  }),
  output: HtmlBundleResultSchema,
});

export const HtmlAssetResultSchema = z.object({
  ok: z.boolean(),
  mimeType: z.string(),
  base64: z.string(),
  byteLength: z.number().int().nonnegative(),
  error: z.string().nullable(),
});
export type HtmlAssetResult = z.infer<typeof HtmlAssetResultSchema>;

export const htmlAssetRpc = defineRpc({
  name: "preview.html.asset",
  input: z.object({
    baseFilePath: z.string().min(1),
    ref: z.string().min(1),
    workspacePath: z.string().optional(),
  }),
  output: HtmlAssetResultSchema,
});

export const DetectedHtmlFileSchema = z.object({
  path: z.string(),
  name: z.string(),
  source: z.enum(["chat", "workspace"]),
});
export type DetectedHtmlFile = z.infer<typeof DetectedHtmlFileSchema>;

export const DetectedLocalhostLinkSchema = z.object({
  url: z.string(),
  host: z.string(),
  port: z.number().int().min(1).max(65535),
  source: z.literal("chat"),
});
export type DetectedLocalhostLink = z.infer<
  typeof DetectedLocalhostLinkSchema
>;

export const detectWorkspaceLinksRpc = defineRpc({
  name: "preview.links.detect",
  input: z.object({
    workspaceId: z.string().min(1),
  }),
  output: z.object({
    workspacePath: z.string().nullable(),
    htmlFiles: z.array(DetectedHtmlFileSchema),
    localhostLinks: z.array(DetectedLocalhostLinkSchema),
  }),
});

export const detectAgentLinksRpc = defineRpc({
  // Plugin RPC method names must be lowercase per the plugin SDK.
  name: "preview.links.detect_agent",
  input: z.object({
    agentId: z.string().min(1),
    workspaceId: z.string().min(1),
  }),
  output: z.object({
    htmlFiles: z.array(DetectedHtmlFileSchema),
    localhostLinks: z.array(DetectedLocalhostLinkSchema),
  }),
});

export const RemotePreviewPanelParamsSchema = z.object({
  path: z.string().optional(),
  tab: z.enum(["html", "tunnels"]).optional(),
});
export type RemotePreviewPanelParams = z.infer<
  typeof RemotePreviewPanelParamsSchema
>;

export const TunnelProviderSchema = z.enum(["tailscale-serve", "cloudflared"]);
export type TunnelProvider = z.infer<typeof TunnelProviderSchema>;

export const TunnelInfoSchema = z.object({
  id: z.string(),
  provider: TunnelProviderSchema,
  kind: z.enum(["port", "folder"]),
  url: z.string(),
  localUrl: z.string(),
  localPort: z.number().int().min(1).max(65535),
  isPrivate: z.boolean(),
  targetLabel: z.string(),
  folderPath: z.string().nullable(),
  createdAt: z.string(),
});
export type TunnelInfo = z.infer<typeof TunnelInfoSchema>;

export const tunnelStatusRpc = defineRpc({
  name: "preview.tunnel.status",
  input: z.object({}),
  output: z.object({
    tunnels: z.array(TunnelInfoSchema),
  }),
});

export const tunnelStartRpc = defineRpc({
  name: "preview.tunnel.start",
  input: z.object({
    kind: z.enum(["port", "folder"]),
    target: z.string().min(1),
    workspacePath: z.string().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    tunnel: TunnelInfoSchema.nullable(),
    error: z.string().nullable(),
  }),
});

export const tunnelStopRpc = defineRpc({
  name: "preview.tunnel.stop",
  input: z.object({
    id: z.string().min(1),
  }),
  output: z.object({
    ok: z.boolean(),
    error: z.string().nullable(),
  }),
});

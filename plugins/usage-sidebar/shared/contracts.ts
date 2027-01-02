import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const UsageDisplayModeSchema = z.enum(["used", "remaining"]);
export type UsageDisplayMode = z.infer<typeof UsageDisplayModeSchema>;

export const UsageToneSchema = z.enum(["ok", "default", "warning", "danger"]);
export type UsageTone = z.infer<typeof UsageToneSchema>;

export const UsageSidebarSettingsSchema = z.object({
  /** Ordered list of pinned window keys formatted as `${entryId}::${windowId}`. */
  pinnedKeys: z.array(z.string().min(1)).default([]),
  /** Optional custom labels for pinned window keys. */
  pinnedLabels: z.record(z.string().min(1), z.string().min(1)).default({}),
  /** Entry IDs hidden from the main dashboard list. */
  hiddenEntryIds: z.array(z.string().min(1)).default([]),
  /** Show percentage as consumed ("used") or left ("remaining"). */
  displayMode: UsageDisplayModeSchema.default("used"),
  /** Show a subtle pace marker on bars when window duration & reset time are known. */
  showPaceMarker: z.boolean().default(true),
  /** Show compact reset countdown (e.g. 32m, 5h, 3d) beside percentages. */
  showResetCountdown: z.boolean().default(true),
  /** Show the matching weekly percentage beside pinned 5-hour meters. */
  showCompanionWeekly: z.boolean().default(true),
  /** Collapse the resident mini-meters under the sidebar item. */
  compactCollapsed: z.boolean().default(false),
  /** Auto-refresh interval in seconds. */
  refreshIntervalSec: z.number().int().min(30).max(600).default(60),
});

export type UsageSidebarSettingsValues = z.infer<typeof UsageSidebarSettingsSchema>;

export const DEFAULT_USAGE_SIDEBAR_SETTINGS: UsageSidebarSettingsValues = {
  pinnedKeys: [],
  pinnedLabels: {},
  hiddenEntryIds: [],
  displayMode: "used",
  showPaceMarker: true,
  showResetCountdown: true,
  showCompanionWeekly: true,
  compactCollapsed: false,
  refreshIntervalSec: 60,
};

export const usageSidebarSettings = defineSettings({
  id: "usage-sidebar",
  scope: "host",
  version: 1,
  schema: UsageSidebarSettingsSchema,
});

export const UsageWindowSchema = z.object({
  key: z.string(),
  id: z.string(),
  label: z.string(),
  shortLabel: z.string(),
  summary: z.boolean(),
  usedPct: z.number().nullable(),
  remainingPct: z.number().nullable(),
  resetsAt: z.string().nullable(),
  durationSeconds: z.number().nullable(),
  runsOutAt: z.string().nullable(),
  tone: UsageToneSchema,
});

export type UsageWindow = z.infer<typeof UsageWindowSchema>;

export const UsageBalanceSchema = z.object({
  id: z.string(),
  label: z.string(),
  used: z.number().nullable(),
  remaining: z.number().nullable(),
  limit: z.number().nullable(),
  unit: z.string().nullable(),
  formatted: z.string().nullable(),
});

export type UsageBalance = z.infer<typeof UsageBalanceSchema>;

export const UsageDetailSchema = z.object({
  id: z.string(),
  label: z.string(),
  value: z.string(),
});

export type UsageDetail = z.infer<typeof UsageDetailSchema>;

export const UsageEntryStatusSchema = z.enum(["available", "unavailable", "error"]);
export type UsageEntryStatus = z.infer<typeof UsageEntryStatusSchema>;

export const UsageEntrySchema = z.object({
  id: z.string(),
  sourceId: z.string(),
  sourceLabel: z.string(),
  accountLabel: z.string().nullable(),
  planLabel: z.string().nullable(),
  iconSvg: z.string().nullable(),
  status: UsageEntryStatusSchema,
  errorMessage: z.string().nullable(),
  fetchedAt: z.string().nullable(),
  windows: z.array(UsageWindowSchema),
  balances: z.array(UsageBalanceSchema),
  details: z.array(UsageDetailSchema),
});

export type UsageEntry = z.infer<typeof UsageEntrySchema>;

export const usageReportsRpc = defineRpc({
  name: "usage.reports.get",
  input: z.object({
    forceRefresh: z.boolean().optional(),
  }),
  output: z.object({
    fetchedAt: z.string(),
    entries: z.array(UsageEntrySchema),
    error: z.string().nullable(),
  }),
});

export type UsageReportsOutput = z.infer<typeof usageReportsRpc.output>;

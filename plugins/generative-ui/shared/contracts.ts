import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const MESSAGE_TIMELINE_KIND = "generative-ui-message";
export const MESSAGE_TIMELINE_VERSION = 1;
export const MAX_WIDGET_HTML_BYTES = 180 * 1024;
export const DEFAULT_WIDGET_MAX_HEIGHT = 760;

export const GenerativeUiSettingsSchema = z.object({
  defaultEnabled: z.boolean().default(false),
  defaultMaxHeight: z
    .number()
    .int()
    .min(240)
    .max(1400)
    .default(DEFAULT_WIDGET_MAX_HEIGHT),
});

export type GenerativeUiSettingsValues = z.infer<typeof GenerativeUiSettingsSchema>;

export const generativeUiSettings = defineSettings({
  id: "generative-ui",
  scope: "host",
  version: 1,
  schema: GenerativeUiSettingsSchema,
});

export type SessionStateSource = "override" | "metadata" | "default";

export const getSessionStateRpc = defineRpc({
  name: "session.state.get",
  input: z.object({
    agentId: z.string().min(1),
    metadataEnabled: z.boolean().nullable().optional(),
  }),
  output: z.object({
    enabled: z.boolean(),
    defaultEnabled: z.boolean(),
    source: z.enum(["override", "metadata", "default"]),
    defaultMaxHeight: z.number().int(),
  }),
});

export const setSessionStateRpc = defineRpc({
  name: "session.state.set",
  input: z.object({
    agentId: z.string().min(1),
    enabled: z.boolean().nullable(),
  }),
  output: z.object({
    enabled: z.boolean(),
    defaultEnabled: z.boolean(),
    source: z.enum(["override", "default"]),
  }),
});

export const getOverridesSummaryRpc = defineRpc({
  name: "session.overrides.summary",
  input: z.object({}),
  output: z.object({
    count: z.number().int(),
  }),
});

export const clearOverridesRpc = defineRpc({
  name: "session.overrides.clear",
  input: z.object({}),
  output: z.object({
    cleared: z.number().int(),
  }),
});

export const WidgetSegmentSchema = z.object({
  type: z.literal("widget"),
  id: z.string(),
  status: z.enum(["building", "ready", "error"]),
  title: z.string(),
  subtitle: z.string().nullable(),
  html: z.string().nullable(),
  height: z.number().int().min(80).max(1200).nullable(),
  maxHeight: z.number().int().min(160).max(1400).nullable(),
  errorMessage: z.string().nullable(),
});

export const MarkdownSegmentSchema = z.object({
  type: z.literal("markdown"),
  text: z.string(),
});

export const MessageTimelineDataSchema = z.object({
  segments: z.array(
    z.discriminatedUnion("type", [MarkdownSegmentSchema, WidgetSegmentSchema]),
  ),
});

export type WidgetSegment = z.infer<typeof WidgetSegmentSchema>;
export type MarkdownSegment = z.infer<typeof MarkdownSegmentSchema>;
export type MessageTimelineData = z.infer<typeof MessageTimelineDataSchema>;

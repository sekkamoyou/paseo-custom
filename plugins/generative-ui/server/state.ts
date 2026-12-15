import type { PluginSettings, PluginSettingsState } from "@getpaseo/plugin/server";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import {
  DEFAULT_WIDGET_MAX_HEIGHT,
  type GenerativeUiSettingsSchema,
} from "../shared/contracts";

const MAX_OVERRIDES = 250;

export interface GenerativeUiResolution {
  enabled: boolean;
  defaultEnabled: boolean;
  source: "override" | "metadata" | "default";
  defaultMaxHeight: number;
}

interface StoredOverride {
  enabled: boolean;
  updatedAt: number;
}

interface PersistedOverrideFile {
  version: number;
  overrides: Record<string, StoredOverride>;
}

export function getSessionOverridesFilePath(): string {
  const paseoHome = process.env.PASEO_HOME || path.join(homedir(), ".paseo");
  return path.join(paseoHome, "plugin-settings", "generative-ui", "session-overrides.json");
}

export class GenerativeUiStateStore {
  private readonly settings: PluginSettings<typeof GenerativeUiSettingsSchema>;
  private defaultEnabled = false;
  private defaultMaxHeight = DEFAULT_WIDGET_MAX_HEIGHT;
  private readonly overrides = new Map<string, StoredOverride>();
  private unsubscribeSettings: (() => void) | null = null;
  private disposed = false;

  constructor(settings: PluginSettings<typeof GenerativeUiSettingsSchema>) {
    this.settings = settings;
  }

  async init(): Promise<void> {
    this.disposed = false;
    this.applySettingsState(await this.settings.read());
    await this.loadOverrides();
    if (this.unsubscribeSettings) {
      this.unsubscribeSettings();
    }
    const unsubscribe = this.settings.subscribe((state) => {
      if (!this.disposed) {
        this.applySettingsState(state);
      }
    });
    this.unsubscribeSettings = typeof unsubscribe === "function" ? unsubscribe : null;
  }

  dispose(): void {
    this.disposed = true;
    if (this.unsubscribeSettings) {
      this.unsubscribeSettings();
      this.unsubscribeSettings = null;
    }
  }

  private applySettingsState(
    state: PluginSettingsState<typeof GenerativeUiSettingsSchema>,
  ): void {
    if (state.status === "ready") {
      this.defaultEnabled = state.values.defaultEnabled;
      this.defaultMaxHeight = state.values.defaultMaxHeight;
    }
  }

  private async loadOverrides(): Promise<void> {
    this.overrides.clear();
    const filePath = getSessionOverridesFilePath();
    let raw: string;
    try {
      raw = await readFile(filePath, "utf8");
    } catch {
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    const record =
      typeof parsed === "object" && parsed !== null
        ? (parsed as Record<string, unknown>)
        : null;
    if (!record) return;

    const entries: Array<[string, unknown]> = [];
    const overridesValue = record.overrides;
    if (Array.isArray(overridesValue)) {
      for (const entry of overridesValue) {
        if (typeof entry !== "object" || entry === null) continue;
        const item = entry as Record<string, unknown>;
        if (typeof item.agentId === "string") {
          entries.push([item.agentId, item]);
        }
      }
    } else if (typeof overridesValue === "object" && overridesValue !== null) {
      entries.push(...Object.entries(overridesValue as Record<string, unknown>));
    } else {
      entries.push(...Object.entries(record).filter(([key]) => key !== "version"));
    }

    for (const [agentId, value] of entries) {
      if (!agentId) continue;
      let enabled: boolean | null = null;
      let updatedAt = Date.now();
      if (typeof value === "boolean") {
        enabled = value;
      } else if (typeof value === "object" && value !== null) {
        const item = value as Record<string, unknown>;
        if (typeof item.enabled === "boolean") {
          enabled = item.enabled;
        }
        if (typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt)) {
          updatedAt = item.updatedAt;
        }
      }
      if (enabled !== null) {
        this.overrides.set(agentId, { enabled, updatedAt });
      }
    }

    while (this.overrides.size > MAX_OVERRIDES) {
      const oldest = this.overrides.keys().next().value;
      if (oldest === undefined) break;
      this.overrides.delete(oldest);
    }
  }

  private touchOverride(agentId: string): void {
    const existing = this.overrides.get(agentId);
    if (!existing) return;
    this.overrides.delete(agentId);
    this.overrides.set(agentId, existing);
  }

  private persistOverrides(): void {
    const payload: PersistedOverrideFile = {
      version: 1,
      overrides: Object.fromEntries(
        Array.from(this.overrides.entries()).map(([agentId, entry]) => [
          agentId,
          { enabled: entry.enabled, updatedAt: entry.updatedAt },
        ]),
      ),
    };
    const filePath = getSessionOverridesFilePath();
    try {
      mkdirSync(path.dirname(filePath), { recursive: true });
      const tempPath = `${filePath}.${process.pid}.tmp`;
      writeFileSync(tempPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
      renameSync(tempPath, filePath);
    } catch {
      // Keep the in-memory override even if the disk write fails.
    }
  }

  resolveForAgent(
    agentId: string,
    metadata?: Readonly<Record<string, unknown>> | null,
    explicitMetadataEnabled?: boolean | null,
  ): GenerativeUiResolution {
    const base = {
      defaultEnabled: this.defaultEnabled,
      defaultMaxHeight: this.getDefaultMaxHeight(),
    };

    if (typeof explicitMetadataEnabled === "boolean") {
      return {
        ...base,
        enabled: explicitMetadataEnabled,
        source: "metadata",
      };
    }

    if (metadata) {
      const metadataEnabled = metadata.generativeUi;
      if (typeof metadataEnabled === "boolean") {
        return {
          ...base,
          enabled: metadataEnabled,
          source: "metadata",
        };
      }
    }

    const override = this.overrides.get(agentId);
    if (override) {
      this.touchOverride(agentId);
      return {
        ...base,
        enabled: override.enabled,
        source: "override",
      };
    }

    return {
      ...base,
      enabled: this.defaultEnabled,
      source: "default",
    };
  }

  setForAgent(agentId: string, enabled: boolean | null): void {
    if (typeof enabled !== "boolean") {
      this.overrides.delete(agentId);
    } else {
      this.overrides.delete(agentId);
      this.overrides.set(agentId, { enabled, updatedAt: Date.now() });
      while (this.overrides.size > MAX_OVERRIDES) {
        const oldest = this.overrides.keys().next().value;
        if (oldest === undefined) break;
        this.overrides.delete(oldest);
      }
    }
    this.persistOverrides();
  }

  clearAllOverrides(): number {
    const cleared = this.overrides.size;
    this.overrides.clear();
    this.persistOverrides();
    return cleared;
  }

  getOverrideCount(): number {
    return this.overrides.size;
  }

  getDefaultMaxHeight(): number {
    const value = Math.trunc(this.defaultMaxHeight);
    if (!Number.isFinite(value)) return DEFAULT_WIDGET_MAX_HEIGHT;
    return Math.max(240, Math.min(1400, value));
  }
}

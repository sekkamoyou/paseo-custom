import { findSvgIconProblem } from "@getpaseo/plugin";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { execFile } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import { access } from "node:fs/promises";
import { promisify } from "node:util";
import type {
  UsageBalance,
  UsageDetail,
  UsageEntry,
  UsageReportsOutput,
  UsageTone,
  UsageWindow,
} from "../shared/contracts";
import { makeWindowKey } from "../shared/usage-logic";

const execFileAsync = promisify(execFile);

const USAGE_CACHE_TTL_MS = 15_000;
const USAGE_CLI_TIMEOUT_MS = 25_000;
const MAX_ERROR_LENGTH = 240;

interface CachedUsageReports {
  readonly output: UsageReportsOutput;
  readonly expiresAt: number;
}

let cachedUsageReports: CachedUsageReports | null = null;

export function invalidateUsageReportsCache(): void {
  cachedUsageReports = null;
}

function stripLeadingSvgProlog(rawSvg: string): string {
  let text = rawSvg.replace(/^\uFEFF/, "");
  let previous = "";
  while (text !== previous) {
    previous = text;
    text = text
      .replace(/^\s*<\?xml[\s\S]*?\?>\s*/i, "")
      .replace(/^\s*<!DOCTYPE\b(?:[^\[\]>]|\[[\s\S]*?\])*>\s*/i, "")
      .replace(/^\s*<!--[\s\S]*?-->\s*/, "");
  }
  return text.trim();
}

function ensureRootSvgDimensions(svg: string): string {
  const rootMatch = svg.match(/^<svg\b[^>]*>/i);
  if (!rootMatch) {
    return svg;
  }
  const rootTag = rootMatch[0];
  const viewBoxMatch = rootTag.match(
    /\bviewBox\s*=\s*(?:"([^"]*)"|'([^']*)')/i,
  );
  if (!viewBoxMatch) {
    return svg;
  }
  const parts = (viewBoxMatch[1] ?? viewBoxMatch[2] ?? "")
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean);
  if (parts.length !== 4) {
    return svg;
  }
  const widthToken = parts[2]!;
  const heightToken = parts[3]!;
  const width = Number(widthToken);
  const height = Number(heightToken);
  if (
    !Number.isFinite(width) ||
    width <= 0 ||
    !Number.isFinite(height) ||
    height <= 0
  ) {
    return svg;
  }
  const additions: string[] = [];
  if (!/(?:^|\s)width\s*=/i.test(rootTag)) {
    additions.push(`width="${widthToken}"`);
  }
  if (!/(?:^|\s)height\s*=/i.test(rootTag)) {
    additions.push(`height="${heightToken}"`);
  }
  if (additions.length === 0) {
    return svg;
  }
  const ending = rootTag.match(/\s*\/?\s*>$/);
  if (!ending) {
    return svg;
  }
  const insertAt = rootTag.length - ending[0].length;
  const nextRootTag = `${rootTag.slice(0, insertAt)} ${additions.join(" ")}${rootTag.slice(insertAt)}`;
  return `${nextRootTag}${svg.slice(rootTag.length)}`;
}

/**
 * Normalizes an SVG icon so `<Icon icon={{ svg }} />` renders on every
 * platform (including macOS and Android). Returns null when unusable.
 */
export function sanitizeSvgIcon(raw?: string | null): string | null {
  if (typeof raw !== "string" || !raw.trim()) {
    return null;
  }
  const stripped = stripLeadingSvgProlog(raw);
  const processed = ensureRootSvgDimensions(stripped);
  if (!processed || findSvgIconProblem(processed) !== null) {
    return null;
  }
  return processed;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asFiniteNumberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function normalizeTone(value: unknown): UsageTone {
  return value === "ok" ||
    value === "warning" ||
    value === "danger" ||
    value === "default"
    ? value
    : "default";
}

export function sanitizeErrorMessage(
  raw: unknown,
  fallback = "Failed to load usage reports.",
): string {
  const text =
    typeof raw === "string"
      ? raw
      : raw instanceof Error
        ? raw.message
        : "";
  let cleaned = text.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  if (!cleaned) {
    return fallback;
  }
  cleaned = cleaned
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer <redacted>")
    .replace(
      /\b(?:sk|pk|rk|ghp|gho|ghu|ghs|github_pat|xox[baprs]|AIza)[-_A-Za-z0-9]{6,}\b/g,
      "<redacted>",
    )
    .replace(/(?:https?|wss?|paseo|relay):\/\/\S+/gi, "<redacted>")
    .replace(/--host\s+\S+/g, "--host <redacted>")
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, "<redacted>")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) {
    return fallback;
  }
  return cleaned.length > MAX_ERROR_LENGTH
    ? `${cleaned.slice(0, MAX_ERROR_LENGTH - 3)}...`
    : cleaned;
}

function formatNumber(value: number): string {
  if (Number.isInteger(value)) {
    return String(value);
  }
  return String(Math.round(value * 100) / 100);
}

function formatUsd(value: number): string {
  return `$${(Math.round(value * 100) / 100).toFixed(2)}`;
}

function formatBalanceValue(
  used: number | null,
  remaining: number | null,
  limit: number | null,
  unit: string | null,
): string | null {
  if (unit === "usd") {
    if (remaining !== null && limit !== null) {
      return `${formatUsd(remaining)} / ${formatUsd(limit)}`;
    }
    if (remaining !== null) {
      return formatUsd(remaining);
    }
    if (used !== null && limit !== null) {
      return `${formatUsd(used)} / ${formatUsd(limit)}`;
    }
    if (used !== null) {
      return formatUsd(used);
    }
    if (limit !== null) {
      return formatUsd(limit);
    }
    return null;
  }

  const suffix = unit ? ` ${unit}` : "";
  if (remaining !== null && limit !== null) {
    return `${formatNumber(remaining)} / ${formatNumber(limit)}${suffix}`;
  }
  if (remaining !== null) {
    return `${formatNumber(remaining)}${suffix}`;
  }
  if (used !== null && limit !== null) {
    return `${formatNumber(used)} / ${formatNumber(limit)}${suffix}`;
  }
  if (used !== null) {
    return `${formatNumber(used)}${suffix}`;
  }
  if (limit !== null) {
    return `${formatNumber(limit)}${suffix}`;
  }
  return null;
}

function normalizeWindow(raw: unknown, entryId: string): UsageWindow | null {
  const item = asRecord(raw);
  if (!item) {
    return null;
  }
  const id = asNonEmptyString(item.id) ?? "window";
  const label = asNonEmptyString(item.label) ?? id;
  const shortLabel = asNonEmptyString(item.shortLabel) ?? label;
  const usedPct = asFiniteNumberOrNull(item.usedPct);
  const remainingPct = asFiniteNumberOrNull(item.remainingPct);
  return {
    key: makeWindowKey(entryId, id),
    id,
    label,
    shortLabel,
    summary: item.summary === true,
    usedPct,
    remainingPct,
    resetsAt: asNonEmptyString(item.resetsAt),
    durationSeconds: asFiniteNumberOrNull(item.durationSeconds),
    runsOutAt: asNonEmptyString(item.runsOutAt),
    tone: normalizeTone(item.tone),
  };
}

function normalizeBalance(raw: unknown): UsageBalance | null {
  const item = asRecord(raw);
  if (!item) {
    return null;
  }
  const id = asNonEmptyString(item.id) ?? "balance";
  const label = asNonEmptyString(item.label) ?? id;
  const used = asFiniteNumberOrNull(item.used);
  const remaining = asFiniteNumberOrNull(item.remaining);
  const limit = asFiniteNumberOrNull(item.limit);
  const unit = asNonEmptyString(item.unit);
  const formatted =
    asNonEmptyString(item.formatted) ??
    formatBalanceValue(used, remaining, limit, unit);
  return {
    id,
    label,
    used,
    remaining,
    limit,
    unit,
    formatted,
  };
}

function normalizeDetail(raw: unknown): UsageDetail | null {
  const item = asRecord(raw);
  if (!item) {
    return null;
  }
  const id = asNonEmptyString(item.id) ?? "detail";
  const label = asNonEmptyString(item.label) ?? id;
  const value =
    typeof item.value === "string"
      ? item.value
      : typeof item.value === "number" && Number.isFinite(item.value)
        ? String(item.value)
        : "";
  return { id, label, value };
}

function describeUsageProblem(problem: unknown): string | null {
  const record = asRecord(problem);
  if (!record) {
    return null;
  }
  const kind = record.kind;
  if (kind === "expired") {
    const expiresAt = asNonEmptyString(record.expiresAt);
    return expiresAt ? `Login expired (${expiresAt})` : "Login expired";
  }
  if (kind === "rejected") {
    const status = asFiniteNumberOrNull(record.status);
    return status !== null
      ? `Request rejected (${status})`
      : "Request rejected";
  }
  if (kind === "no_quota") {
    return asNonEmptyString(record.detail) ?? "No quota available";
  }
  return null;
}

function normalizeEntry(raw: unknown, index: number): UsageEntry | null {
  const item = asRecord(raw);
  if (!item) {
    return null;
  }
  const rawId = asNonEmptyString(item.id);
  const sourceId =
    asNonEmptyString(item.sourceId) ??
    rawId?.split(":")[0] ??
    "usage";
  const id = rawId ?? `${sourceId}:${index}`;
  const sourceLabel = asNonEmptyString(item.sourceLabel) ?? sourceId;
  const account = asRecord(item.account);
  const accountLabel = asNonEmptyString(account?.label);
  const iconSvg = sanitizeSvgIcon(
    typeof item.icon === "string" ? item.icon : null,
  );
  const fetchedAt =
    asNonEmptyString(item.fetchedAt) ?? asNonEmptyString(item.successfulAt);
  const report = asRecord(item.report);

  if (!report) {
    return {
      id,
      sourceId,
      sourceLabel,
      accountLabel,
      planLabel: null,
      iconSvg,
      status: "unavailable",
      errorMessage: "No usage report available.",
      fetchedAt,
      windows: [],
      balances: [],
      details: [],
    };
  }

  if (report.status === "available") {
    const planLabel = asNonEmptyString(report.planLabel);
    const windows = Array.isArray(report.windows)
      ? report.windows
          .map((window) => normalizeWindow(window, id))
          .filter((window): window is UsageWindow => window !== null)
      : [];
    const balances = Array.isArray(report.balances)
      ? report.balances
          .map(normalizeBalance)
          .filter((balance): balance is UsageBalance => balance !== null)
      : [];
    const details = Array.isArray(report.details)
      ? report.details
          .map(normalizeDetail)
          .filter((detail): detail is UsageDetail => detail !== null)
      : [];
    return {
      id,
      sourceId,
      sourceLabel,
      accountLabel,
      planLabel,
      iconSvg,
      status: "available",
      errorMessage: null,
      fetchedAt,
      windows,
      balances,
      details,
    };
  }

  if (report.status === "unavailable") {
    const message =
      asNonEmptyString(report.message) ??
      asNonEmptyString(report.error) ??
      describeUsageProblem(report.problem) ??
      "Usage unavailable.";
    return {
      id,
      sourceId,
      sourceLabel,
      accountLabel,
      planLabel: null,
      iconSvg,
      status: "unavailable",
      errorMessage: sanitizeErrorMessage(message, "Usage unavailable."),
      fetchedAt,
      windows: [],
      balances: [],
      details: [],
    };
  }

  const message =
    asNonEmptyString(report.error) ??
    asNonEmptyString(report.message) ??
    (report.status === "error"
      ? "Usage fetch failed."
      : "Unexpected usage report.");
  return {
    id,
    sourceId,
    sourceLabel,
    accountLabel,
    planLabel: null,
    iconSvg,
    status: "error",
    errorMessage: sanitizeErrorMessage(message, "Usage fetch failed."),
    fetchedAt,
    windows: [],
    balances: [],
    details: [],
  };
}

export function normalizeCliUsageReports(rawJson: unknown): UsageEntry[] {
  let list: unknown[] | null = null;
  if (Array.isArray(rawJson)) {
    list = rawJson;
  } else if (typeof rawJson === "string") {
    list = extractJsonArray(rawJson);
  } else {
    const record = asRecord(rawJson);
    if (Array.isArray(record?.entries)) {
      list = record.entries;
    } else if (Array.isArray(record?.reports)) {
      list = record.reports;
    }
  }
  if (!list) {
    return [];
  }
  const entries: UsageEntry[] = [];
  for (let index = 0; index < list.length; index += 1) {
    const entry = normalizeEntry(list[index], index);
    if (entry) {
      entries.push(entry);
    }
  }
  return entries;
}

export function normalizeSdkProviderUsage(result: unknown): UsageEntry[] {
  const record = asRecord(result);
  const providers = Array.isArray(result)
    ? result
    : Array.isArray(record?.providers)
      ? record.providers
      : null;
  if (!providers) {
    return [];
  }
  const resultFetchedAt = asNonEmptyString(record?.fetchedAt);
  const entries: UsageEntry[] = [];

  for (const raw of providers) {
    const item = asRecord(raw);
    if (!item) {
      continue;
    }
    const providerId = asNonEmptyString(item.providerId) ?? "unknown";
    const displayName = asNonEmptyString(item.displayName) ?? providerId;
    const sourceLabel = asNonEmptyString(item.sourceLabel) ?? displayName;
    const status =
      item.status === "available" ||
      item.status === "unavailable" ||
      item.status === "error"
        ? item.status
        : "error";
    const planLabel = asNonEmptyString(item.planLabel);
    const fetchedAt = asNonEmptyString(item.fetchedAt) ?? resultFetchedAt;
    const windows = Array.isArray(item.windows)
      ? item.windows
          .map((window) => normalizeWindow(window, providerId))
          .filter((window): window is UsageWindow => window !== null)
      : [];
    const balances = Array.isArray(item.balances)
      ? item.balances
          .map(normalizeBalance)
          .filter((balance): balance is UsageBalance => balance !== null)
      : [];
    const details = Array.isArray(item.details)
      ? item.details
          .map(normalizeDetail)
          .filter((detail): detail is UsageDetail => detail !== null)
      : [];

    let errorMessage: string | null = null;
    if (status !== "available") {
      const fallback =
        status === "unavailable" ? "Usage unavailable." : "Usage fetch failed.";
      errorMessage = sanitizeErrorMessage(
        asNonEmptyString(item.error) ?? fallback,
        fallback,
      );
    }

    entries.push({
      id: providerId,
      sourceId: providerId,
      sourceLabel,
      accountLabel: null,
      planLabel,
      iconSvg: null,
      status,
      errorMessage,
      fetchedAt,
      windows,
      balances,
      details,
    });
  }

  return entries;
}

function extractJsonArray(raw: string): unknown[] | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return parsed;
    }
    const record = asRecord(parsed);
    if (Array.isArray(record?.entries)) {
      return record.entries;
    }
    if (Array.isArray(record?.reports)) {
      return record.reports;
    }
  } catch {
    // Fall through to balanced-array scanning for extra log lines.
  }

  for (let start = 0; start < trimmed.length; start += 1) {
    if (trimmed[start] !== "[") {
      continue;
    }
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < trimmed.length; index += 1) {
      const char = trimmed[index];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (char === "\\") {
          escaped = true;
        } else if (char === '"') {
          inString = false;
        }
        continue;
      }
      if (char === '"') {
        inString = true;
      } else if (char === "[") {
        depth += 1;
      } else if (char === "]") {
        depth -= 1;
        if (depth === 0) {
          try {
            const parsed: unknown = JSON.parse(trimmed.slice(start, index + 1));
            if (Array.isArray(parsed)) {
              return parsed;
            }
          } catch {
            // Try the next candidate array.
          }
          break;
        }
      }
    }
  }
  return null;
}

async function resolvePaseoBinary(): Promise<string> {
  const candidates = [
    process.env.PASEO_CLI_BIN,
    "/opt/homebrew/bin/paseo",
    "/Applications/Paseo.app/Contents/Resources/bin/paseo",
    "/usr/local/bin/paseo",
  ].filter((value): value is string => Boolean(value));

  for (const candidate of candidates) {
    try {
      await access(candidate, fsConstants.X_OK);
      return candidate;
    } catch {
      // Try next candidate.
    }
  }
  return "paseo";
}

function extractStdout(result: unknown): string {
  if (typeof result === "string") {
    return result;
  }
  const record = result as { stdout?: unknown } | null;
  if (typeof record?.stdout === "string") {
    return record.stdout;
  }
  if (Buffer.isBuffer(record?.stdout)) {
    return record.stdout.toString("utf8");
  }
  return "";
}

function firstMeaningfulLine(text: string): string | null {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed) {
      return trimmed;
    }
  }
  return null;
}

function extractCliErrorMessage(err: unknown): string {
  const record = err as {
    stderr?: unknown;
    stdout?: unknown;
    message?: unknown;
  } | null;
  const stderr =
    typeof record?.stderr === "string"
      ? record.stderr.trim()
      : Buffer.isBuffer(record?.stderr)
        ? record.stderr.toString("utf8").trim()
        : "";
  const stdout =
    typeof record?.stdout === "string"
      ? record.stdout.trim()
      : Buffer.isBuffer(record?.stdout)
        ? record.stdout.toString("utf8").trim()
        : "";
  const candidate =
    firstMeaningfulLine(stderr) ??
    firstMeaningfulLine(stdout) ??
    (typeof record?.message === "string" ? record.message : "");
  return sanitizeErrorMessage(candidate, "Failed to load usage reports.");
}

export async function getUsageReports(
  { forceRefresh }: { forceRefresh?: boolean },
  context: PluginHandlerContext,
): Promise<UsageReportsOutput> {
  if (!forceRefresh && cachedUsageReports) {
    if (cachedUsageReports.expiresAt > Date.now()) {
      return cachedUsageReports.output;
    }
    cachedUsageReports = null;
  }

  let cliEntries: UsageEntry[] | null = null;
  let cliError: string | null = null;

  try {
    const bin = await resolvePaseoBinary();
    const args = forceRefresh
      ? ["usage", "ls", "--refresh", "--json"]
      : ["usage", "ls", "--json"];
    const result = await execFileAsync(bin, args, {
      timeout: USAGE_CLI_TIMEOUT_MS,
    });
    const stdout = extractStdout(result);
    const parsed = extractJsonArray(stdout);
    if (parsed) {
      cliEntries = normalizeCliUsageReports(parsed);
    } else {
      cliError = "Usage CLI returned an unexpected response.";
    }
  } catch (err) {
    cliError = extractCliErrorMessage(err);
  }

  let output: UsageReportsOutput;
  if (cliEntries !== null) {
    output = {
      fetchedAt: new Date().toISOString(),
      entries: cliEntries,
      error: null,
    };
  } else {
    let sdkEntries: UsageEntry[] | null = null;
    let sdkError: string | null = null;
    try {
      const result = await context.paseo.providers.listUsage();
      sdkEntries = normalizeSdkProviderUsage(result);
    } catch (err) {
      sdkError = sanitizeErrorMessage(
        err instanceof Error ? err.message : err,
        "Provider usage is unavailable.",
      );
    }
    if (sdkEntries !== null) {
      output = {
        fetchedAt: new Date().toISOString(),
        entries: sdkEntries,
        error: null,
      };
    } else {
      output = {
        fetchedAt: new Date().toISOString(),
        entries: [],
        error: sanitizeErrorMessage(
          cliError ?? sdkError,
          "Failed to load usage reports.",
        ),
      };
    }
  }

  cachedUsageReports = {
    output,
    expiresAt: Date.now() + USAGE_CACHE_TTL_MS,
  };
  return output;
}

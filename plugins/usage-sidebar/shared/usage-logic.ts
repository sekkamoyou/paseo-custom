import type {
  UsageDisplayMode,
  UsageEntry,
  UsageTone,
  UsageWindow,
} from "./contracts";

export interface ResetCountdownLabels {
  readonly d: string;
  readonly h: string;
  readonly m: string;
  readonly soon: string;
}

export interface SidebarMeterSettings {
  readonly pinnedKeys: readonly string[];
  readonly hiddenEntryIds: readonly string[];
}

export interface SidebarMeter {
  readonly key: string;
  readonly entry: UsageEntry;
  readonly window: UsageWindow;
}

export interface CollapsedProviderSummaryGroup {
  readonly entry: UsageEntry;
  readonly meters: readonly SidebarMeter[];
}

export function groupSidebarMetersByEntry(
  meters: readonly SidebarMeter[],
): CollapsedProviderSummaryGroup[] {
  const groups: Array<{ entry: UsageEntry; meters: SidebarMeter[] }> = [];
  const indexByEntryId = new Map<string, number>();
  for (const meter of meters) {
    const existingIndex = indexByEntryId.get(meter.entry.id);
    if (existingIndex === undefined) {
      indexByEntryId.set(meter.entry.id, groups.length);
      groups.push({ entry: meter.entry, meters: [meter] });
    } else {
      groups[existingIndex]?.meters.push(meter);
    }
  }
  return groups;
}

export interface WindowPeriodLabels {
  readonly fiveHour: string;
  readonly weekly: string;
  readonly monthly: string;
}

export type WindowPeriodKey = keyof WindowPeriodLabels;

const WINDOW_PERIOD_TOKENS: ReadonlyArray<{
  readonly token: string;
  readonly key: WindowPeriodKey;
}> = [
  { token: "five_hour", key: "fiveHour" },
  { token: "5 hours", key: "fiveHour" },
  { token: "5 hour", key: "fiveHour" },
  { token: "5-hour", key: "fiveHour" },
  { token: "5hrs", key: "fiveHour" },
  { token: "5hr", key: "fiveHour" },
  { token: "5h", key: "fiveHour" },
  { token: "rolling", key: "fiveHour" },
  { token: "weekly", key: "weekly" },
  { token: "7 days", key: "weekly" },
  { token: "7-day", key: "weekly" },
  { token: "week", key: "weekly" },
  { token: "7d", key: "weekly" },
  { token: "wk", key: "weekly" },
  { token: "monthly", key: "monthly" },
  { token: "30 days", key: "monthly" },
  { token: "30-day", key: "monthly" },
  { token: "month", key: "monthly" },
  { token: "30d", key: "monthly" },
  { token: "mon", key: "monthly" },
  { token: "mo", key: "monthly" },
];

const SORTED_WINDOW_PERIOD_TOKENS = [...WINDOW_PERIOD_TOKENS].sort(
  (a, b) => b.token.length - a.token.length,
);

const WINDOW_PERIOD_TOKEN_MAP = new Map<string, WindowPeriodKey>(
  WINDOW_PERIOD_TOKENS.map((entry) => [entry.token, entry.key]),
);

const TRAILING_SEPARATOR_PATTERN = /(\s+|\s*·\s*|\s*-\s*|\s*\/\s*)$/;

interface WindowPeriodTextMatch {
  readonly key: WindowPeriodKey;
  readonly prefix: string;
  readonly separator: string;
}

function normalizePeriodText(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function matchWindowPeriodText(rawText: string): WindowPeriodTextMatch | null {
  const raw = rawText.trim();
  if (!raw) {
    return null;
  }

  const exactKey = WINDOW_PERIOD_TOKEN_MAP.get(normalizePeriodText(raw));
  if (exactKey) {
    return { key: exactKey, prefix: "", separator: "" };
  }

  const lowerRaw = raw.toLowerCase();
  for (const { token, key } of SORTED_WINDOW_PERIOD_TOKENS) {
    if (!lowerRaw.endsWith(token)) {
      continue;
    }
    const prefixEnd = raw.length - token.length;
    if (prefixEnd <= 0) {
      continue;
    }
    const before = raw.slice(0, prefixEnd);
    const separatorMatch = before.match(TRAILING_SEPARATOR_PATTERN);
    if (!separatorMatch) {
      continue;
    }
    const separator = separatorMatch[0];
    const prefix = before.slice(0, before.length - separator.length);
    if (!prefix.trim()) {
      continue;
    }
    return { key, prefix, separator };
  }

  return null;
}

export function formatLocalizedWindowShortLabel(
  window: Pick<UsageWindow, "id" | "label" | "shortLabel">,
  labels: WindowPeriodLabels,
): string {
  const raw =
    window.shortLabel.trim() || window.label.trim() || window.id.trim();
  if (!raw) {
    return raw;
  }

  const match = matchWindowPeriodText(raw);
  if (!match) {
    return raw;
  }
  if (!match.prefix) {
    return labels[match.key];
  }
  return `${match.prefix}${match.separator}${labels[match.key]}`;
}

function classifyPeriodText(rawText: string): WindowPeriodKey | null {
  return matchWindowPeriodText(rawText)?.key ?? null;
}

export function classifyWindowPeriod(
  window: Pick<UsageWindow, "id" | "label" | "shortLabel" | "durationSeconds">,
): WindowPeriodKey | null {
  for (const text of [window.id, window.shortLabel, window.label]) {
    const key = classifyPeriodText(text);
    if (key) {
      return key;
    }
  }

  const duration = window.durationSeconds;
  if (typeof duration === "number" && Number.isFinite(duration)) {
    if (duration >= 14_400 && duration <= 21_600) {
      return "fiveHour";
    }
    if (duration >= 518_400 && duration <= 691_200) {
      return "weekly";
    }
    if (duration >= 2_332_800 && duration <= 2_764_800) {
      return "monthly";
    }
  }
  return null;
}

const GENERIC_WEEKLY_PREFIXES = new Set(["all", "overall", "total"]);

function isPrimaryOverallWeeklyWindow(window: UsageWindow): boolean {
  let matchedWeekly = false;
  for (const text of [window.label, window.shortLabel, window.id]) {
    if (!text || !text.trim()) {
      continue;
    }
    const match = matchWindowPeriodText(text);
    if (!match || match.key !== "weekly") {
      continue;
    }
    matchedWeekly = true;
    if (!match.prefix) {
      continue;
    }
    const normalizedPrefix = match.prefix
      .replace(/^[\s·\-/]+|[\s·\-/]+$/g, "")
      .trim()
      .toLowerCase();
    if (!GENERIC_WEEKLY_PREFIXES.has(normalizedPrefix)) {
      return false;
    }
  }
  return matchedWeekly;
}

export function findCompanionWeeklyWindow(
  meter: SidebarMeter,
  displayedMeters: readonly SidebarMeter[],
): UsageWindow | null {
  if (classifyWindowPeriod(meter.window) !== "fiveHour") {
    return null;
  }

  const alreadyHasWeekly = displayedMeters.some(
    (displayed) =>
      displayed.entry.id === meter.entry.id &&
      classifyWindowPeriod(displayed.window) === "weekly",
  );
  if (alreadyHasWeekly) {
    return null;
  }

  const weeklyCandidates = meter.entry.windows.filter(
    (window) =>
      window.id !== meter.window.id &&
      classifyWindowPeriod(window) === "weekly",
  );
  if (weeklyCandidates.length === 0) {
    return null;
  }

  const primarySummary = weeklyCandidates.find(
    (window) => window.summary && isPrimaryOverallWeeklyWindow(window),
  );
  if (primarySummary) {
    return primarySummary;
  }

  const primary = weeklyCandidates.find((window) =>
    isPrimaryOverallWeeklyWindow(window),
  );
  if (primary) {
    return primary;
  }

  const anySummary = weeklyCandidates.find((window) => window.summary);
  if (anySummary) {
    return anySummary;
  }

  return weeklyCandidates[0] ?? null;
}

export function expandCollapsedGroupMeters(
  group: CollapsedProviderSummaryGroup,
  displayedMeters: readonly SidebarMeter[],
  showCompanionWeekly: boolean,
): SidebarMeter[] {
  if (!showCompanionWeekly) {
    return [...group.meters];
  }

  const expanded: SidebarMeter[] = [];
  const presentWindowIds = new Set(
    group.meters.map((meter) => meter.window.id),
  );
  const presentKeys = new Set(group.meters.map((meter) => meter.key));

  for (const meter of group.meters) {
    expanded.push(meter);
    const companion = findCompanionWeeklyWindow(meter, displayedMeters);
    if (!companion || presentWindowIds.has(companion.id)) {
      continue;
    }
    const companionKey =
      companion.key || makeWindowKey(group.entry.id, companion.id);
    if (presentKeys.has(companionKey)) {
      continue;
    }
    expanded.push({
      key: companionKey,
      entry: group.entry,
      window: companion,
    });
    presentWindowIds.add(companion.id);
    presentKeys.add(companionKey);
  }

  return expanded;
}

export function resolvePinnedMeterLabel(
  key: string,
  defaultLabel: string,
  pinnedLabels?: Readonly<Record<string, string>>,
): string {
  if (
    pinnedLabels &&
    Object.prototype.hasOwnProperty.call(pinnedLabels, key)
  ) {
    const custom = pinnedLabels[key];
    if (typeof custom === "string") {
      const trimmed = custom.trim();
      if (trimmed) {
        return trimmed;
      }
    }
  }
  return defaultLabel;
}

export function setPinnedLabelInMap(
  pinnedLabels: Readonly<Record<string, string>>,
  key: string,
  nextLabel: string | null | undefined,
  defaultLabel?: string,
): Record<string, string> {
  const next: Record<string, string> = { ...pinnedLabels };
  const trimmed =
    typeof nextLabel === "string"
      ? nextLabel.trim().slice(0, 60)
      : "";
  const defaultTrimmed =
    typeof defaultLabel === "string" ? defaultLabel.trim() : "";
  if (!trimmed || (defaultTrimmed && trimmed === defaultTrimmed)) {
    delete next[key];
    return next;
  }
  next[key] = trimmed;
  return next;
}

export function removePinnedLabelFromMap(
  pinnedLabels: Readonly<Record<string, string>>,
  key: string,
): Record<string, string> {
  const next: Record<string, string> = { ...pinnedLabels };
  delete next[key];
  return next;
}

export function makeWindowKey(entryId: string, windowId: string): string {
  return `${entryId}::${windowId}`;
}

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function computeDisplayPct(
  window: Pick<UsageWindow, "usedPct" | "remainingPct">,
  displayMode: UsageDisplayMode,
): number | null {
  const used = isFiniteNumber(window.usedPct) ? window.usedPct : null;
  const remaining = isFiniteNumber(window.remainingPct) ? window.remainingPct : null;

  if (displayMode === "remaining") {
    if (remaining !== null) {
      return clampPct(remaining);
    }
    if (used !== null) {
      return clampPct(100 - used);
    }
    return null;
  }

  if (used !== null) {
    return clampPct(used);
  }
  if (remaining !== null) {
    return clampPct(100 - remaining);
  }
  return null;
}

export function computePaceMarkerPct(
  window: Pick<UsageWindow, "durationSeconds" | "resetsAt">,
  displayMode: UsageDisplayMode,
  nowMs: number,
): number | null {
  const durationSeconds = window.durationSeconds;
  if (!isFiniteNumber(durationSeconds) || durationSeconds <= 0) {
    return null;
  }
  if (typeof window.resetsAt !== "string" || !window.resetsAt.trim()) {
    return null;
  }
  const resetsAtMs = Date.parse(window.resetsAt);
  if (!Number.isFinite(resetsAtMs)) {
    return null;
  }

  const durationMs = durationSeconds * 1000;
  const remainingMs = resetsAtMs - nowMs;
  if (remainingMs <= 0 || remainingMs >= durationMs) {
    return null;
  }

  const elapsedFraction = Math.max(
    0.02,
    Math.min(0.98, 1 - remainingMs / durationMs),
  );

  return displayMode === "remaining"
    ? (1 - elapsedFraction) * 100
    : elapsedFraction * 100;
}

export function resolveEffectiveTone(
  window: Pick<UsageWindow, "tone">,
  usedPct: number | null,
  paceUsedPct: number | null,
): UsageTone {
  if (window.tone === "danger" || window.tone === "warning") {
    return window.tone;
  }
  if (!isFiniteNumber(usedPct)) {
    return "ok";
  }
  if (usedPct >= 90) {
    return "danger";
  }
  if (usedPct >= 75) {
    return "warning";
  }
  if (
    isFiniteNumber(paceUsedPct) &&
    usedPct - paceUsedPct >= 20 &&
    usedPct >= 50
  ) {
    return "warning";
  }
  return "ok";
}

export function formatResetCountdown(
  resetsAt: string | null,
  nowMs: number,
  labels: ResetCountdownLabels,
): string | null {
  if (typeof resetsAt !== "string" || !resetsAt.trim()) {
    return null;
  }
  const resetsAtMs = Date.parse(resetsAt);
  if (!Number.isFinite(resetsAtMs)) {
    return null;
  }
  const diffMs = resetsAtMs - nowMs;
  if (diffMs <= 0) {
    return null;
  }
  if (diffMs < 60_000) {
    return labels.soon;
  }

  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) {
    return hours > 0 ? `${days}${labels.d} ${hours}${labels.h}` : `${days}${labels.d}`;
  }
  if (hours > 0) {
    return minutes > 0
      ? `${hours}${labels.h} ${minutes}${labels.m}`
      : `${hours}${labels.h}`;
  }
  return `${minutes}${labels.m}`;
}

function shortenAccountLabel(accountLabel: string | null): string | null {
  if (typeof accountLabel !== "string") {
    return null;
  }
  let candidate = accountLabel.trim();
  if (!candidate) {
    return null;
  }
  const dotIndex = candidate.lastIndexOf("·");
  if (dotIndex >= 0) {
    const tail = candidate.slice(dotIndex + 1).trim();
    if (tail) {
      candidate = tail;
    }
  }
  const atIndex = candidate.indexOf("@");
  if (atIndex > 0) {
    candidate = candidate.slice(0, atIndex).trim();
  }
  return candidate || null;
}

const PLAN_TOKEN_ALIASES: Readonly<Record<string, string>> = {
  prolite: "ProLite",
  chatgpt: "ChatGPT",
  api: "API",
  plus: "Plus",
  team: "Team",
  business: "Business",
  pro: "Pro",
  max: "Max",
  free: "Free",
  starter: "Starter",
  basic: "Basic",
  standard: "Standard",
  premium: "Premium",
  enterprise: "Enterprise",
  ultra: "Ultra",
};

function formatPlanToken(token: string): string {
  const lower = token.toLowerCase();
  const alias = PLAN_TOKEN_ALIASES[lower];
  if (alias) {
    return alias;
  }
  // Preserve intentional internal capitalization (e.g. "ProLite", "ChatGPT").
  if (/[A-Z]/.test(token.slice(1))) {
    return token;
  }
  return `${token.charAt(0).toUpperCase()}${token.slice(1).toLowerCase()}`;
}

export function formatPlanLabel(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const stripped = trimmed.replace(/^self[_-]serve[_-]+/i, "");
  const tokens = stripped
    .split(/[_-]+/)
    .map((token) => token.trim())
    .filter(Boolean);
  if (tokens.length === 0) {
    return null;
  }
  return tokens.map(formatPlanToken).join(" ");
}

const MAX_PLAN_DISAMBIGUATION_LENGTH = 24;

function capPlanLabel(label: string): string {
  if (label.length <= MAX_PLAN_DISAMBIGUATION_LENGTH) {
    return label;
  }
  return `${label.slice(0, MAX_PLAN_DISAMBIGUATION_LENGTH - 1).trimEnd()}…`;
}

function pickConcisePlanLabel(
  formattedPlan: string,
  siblingPlanLabels?: readonly (string | null | undefined)[],
): string {
  const words = formattedPlan.split(/\s+/).filter(Boolean);
  if (words.length <= 1) {
    return capPlanLabel(formattedPlan);
  }
  const firstWord = words[0]!;
  if (siblingPlanLabels && siblingPlanLabels.length > 0) {
    const firstWordLower = firstWord.toLowerCase();
    const collides = siblingPlanLabels.some((rawSibling) => {
      const formattedSibling = formatPlanLabel(rawSibling);
      if (!formattedSibling) {
        return false;
      }
      const siblingWords = formattedSibling.split(/\s+/).filter(Boolean);
      return siblingWords[0]?.toLowerCase() === firstWordLower;
    });
    if (collides) {
      return capPlanLabel(formattedPlan);
    }
  }
  return capPlanLabel(firstWord);
}

export function buildProviderDisplayLabel(
  entry: Pick<UsageEntry, "sourceId" | "sourceLabel" | "planLabel" | "accountLabel">,
  duplicateSourceCounts: ReadonlyMap<string, number>,
  siblingPlanLabels?: readonly (string | null | undefined)[],
): string {
  const sourceLabel = entry.sourceLabel.trim() || entry.sourceId;
  const duplicateCount = duplicateSourceCounts.get(entry.sourceId) ?? 0;
  if (duplicateCount <= 1) {
    return sourceLabel;
  }

  const planLabel = formatPlanLabel(entry.planLabel);
  if (planLabel) {
    const concisePlan = pickConcisePlanLabel(planLabel, siblingPlanLabels);
    return `${sourceLabel} · ${concisePlan}`;
  }

  const accountLabel = shortenAccountLabel(entry.accountLabel);
  if (accountLabel) {
    return `${sourceLabel} · ${accountLabel}`;
  }

  return sourceLabel;
}

export function countEntriesBySource(
  entries: readonly Pick<UsageEntry, "sourceId">[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    counts.set(entry.sourceId, (counts.get(entry.sourceId) ?? 0) + 1);
  }
  return counts;
}

function buildDefaultMeters(
  entries: readonly UsageEntry[],
  hiddenEntryIds: ReadonlySet<string>,
  maxDefault: number,
): SidebarMeter[] {
  if (maxDefault <= 0) {
    return [];
  }

  const providerOrder: string[] = [];
  const buckets = new Map<string, SidebarMeter[]>();

  for (const entry of entries) {
    if (entry.status !== "available" || hiddenEntryIds.has(entry.id)) {
      continue;
    }
    if (entry.windows.length === 0) {
      continue;
    }

    let bucket = buckets.get(entry.sourceId);
    if (!bucket) {
      bucket = [];
      buckets.set(entry.sourceId, bucket);
      providerOrder.push(entry.sourceId);
    }

    for (const window of entry.windows) {
      bucket.push({
        key: window.key || makeWindowKey(entry.id, window.id),
        entry,
        window,
      });
    }
  }

  // Prefer summary windows within each provider, keeping the first
  // non-summary window as a fallback when a provider has no summary windows.
  const orderedBuckets = new Map<string, SidebarMeter[]>();
  for (const providerId of providerOrder) {
    const bucket = buckets.get(providerId) ?? [];
    const summaries = bucket.filter((meter) => meter.window.summary);
    const rest = bucket.filter((meter) => !meter.window.summary);
    orderedBuckets.set(providerId, [...summaries, ...rest]);
  }

  const selected: SidebarMeter[] = [];
  const cursors = new Map<string, number>();
  for (const providerId of providerOrder) {
    cursors.set(providerId, 0);
  }

  // Round-robin across distinct providers so every provider gets a chance to
  // appear before any provider takes a second window.
  while (selected.length < maxDefault) {
    let addedInRound = false;
    for (const providerId of providerOrder) {
      if (selected.length >= maxDefault) {
        break;
      }
      const bucket = orderedBuckets.get(providerId) ?? [];
      const cursor = cursors.get(providerId) ?? 0;
      if (cursor >= bucket.length) {
        continue;
      }
      const meter = bucket[cursor];
      if (meter) {
        selected.push(meter);
        cursors.set(providerId, cursor + 1);
        addedInRound = true;
      }
    }
    if (!addedInRound) {
      break;
    }
  }

  return selected;
}

export function selectSidebarMeters(
  entries: readonly UsageEntry[],
  settings: SidebarMeterSettings,
  maxDefault = 4,
): SidebarMeter[] {
  const hiddenEntryIds = new Set(settings.hiddenEntryIds);
  const lookup = new Map<string, SidebarMeter>();

  for (const entry of entries) {
    if (entry.status !== "available" || hiddenEntryIds.has(entry.id)) {
      continue;
    }
    for (const window of entry.windows) {
      const key = window.key || makeWindowKey(entry.id, window.id);
      const meter: SidebarMeter = { key, entry, window };
      lookup.set(key, meter);
      const canonicalKey = makeWindowKey(entry.id, window.id);
      if (!lookup.has(canonicalKey)) {
        lookup.set(canonicalKey, meter);
      }
    }
  }

  if (settings.pinnedKeys.length > 0) {
    const pinned: SidebarMeter[] = [];
    const seen = new Set<string>();
    for (const key of settings.pinnedKeys) {
      if (seen.has(key)) {
        continue;
      }
      const meter = lookup.get(key);
      if (meter) {
        pinned.push(meter);
        seen.add(key);
      }
    }
    return pinned;
  }

  return buildDefaultMeters(entries, hiddenEntryIds, maxDefault);
}

export function togglePinKey(
  pinnedKeys: readonly string[],
  key: string,
): string[] {
  if (pinnedKeys.includes(key)) {
    return pinnedKeys.filter((item) => item !== key);
  }
  return [...pinnedKeys, key];
}

export function movePinnedKey(
  pinnedKeys: readonly string[],
  key: string,
  direction: "up" | "down",
): string[] {
  const index = pinnedKeys.indexOf(key);
  if (index < 0) {
    return [...pinnedKeys];
  }
  const targetIndex = direction === "up" ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= pinnedKeys.length) {
    return [...pinnedKeys];
  }
  const next = [...pinnedKeys];
  const [item] = next.splice(index, 1);
  if (item === undefined) {
    return [...pinnedKeys];
  }
  next.splice(targetIndex, 0, item);
  return next;
}

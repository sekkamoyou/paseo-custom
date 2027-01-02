import { describe, expect, test } from "bun:test";
import { findSvgIconProblem } from "@getpaseo/plugin";
import {
  DEFAULT_USAGE_SIDEBAR_SETTINGS,
  UsageSidebarSettingsSchema,
  usageSidebarSettings,
  type UsageEntry,
  type UsageWindow,
} from "../shared/contracts";
import {
  buildProviderDisplayLabel,
  classifyWindowPeriod,
  computeDisplayPct,
  computePaceMarkerPct,
  countEntriesBySource,
  expandCollapsedGroupMeters,
  findCompanionWeeklyWindow,
  formatLocalizedWindowShortLabel,
  formatPlanLabel,
  formatResetCountdown,
  groupSidebarMetersByEntry,
  makeWindowKey,
  movePinnedKey,
  removePinnedLabelFromMap,
  resolveEffectiveTone,
  resolvePinnedMeterLabel,
  selectSidebarMeters,
  setPinnedLabelInMap,
  togglePinKey,
  type SidebarMeter,
  type WindowPeriodLabels,
} from "../shared/usage-logic";
import {
  normalizeCliUsageReports,
  normalizeSdkProviderUsage,
  sanitizeErrorMessage,
  sanitizeSvgIcon,
} from "../server/usage-service";

function makeWindow(overrides: Partial<UsageWindow> = {}): UsageWindow {
  return {
    key: "entry-1::window-1",
    id: "window-1",
    label: "Weekly",
    shortLabel: "wk",
    summary: true,
    usedPct: 50,
    remainingPct: 50,
    resetsAt: null,
    durationSeconds: null,
    runsOutAt: null,
    tone: "default",
    ...overrides,
  };
}

function win(
  entryId: string,
  windowId: string,
  overrides: Partial<UsageWindow> = {},
): UsageWindow {
  return makeWindow({
    key: makeWindowKey(entryId, windowId),
    id: windowId,
    ...overrides,
  });
}

function makeEntry(
  id: string,
  sourceId: string,
  windows: UsageWindow[],
  overrides: Partial<UsageEntry> = {},
): UsageEntry {
  return {
    id,
    sourceId,
    sourceLabel: sourceId,
    accountLabel: null,
    planLabel: null,
    iconSvg: null,
    status: "available",
    errorMessage: null,
    fetchedAt: "2026-12-21T00:00:00.000Z",
    windows,
    balances: [],
    details: [],
    ...overrides,
  };
}

function makeMeter(entry: UsageEntry, window: UsageWindow): SidebarMeter {
  return {
    key: window.key || makeWindowKey(entry.id, window.id),
    entry,
    window,
  };
}

const NOW = Date.parse("2026-12-21T00:00:00.000Z");
const EN_LABELS = { d: "d", h: "h", m: "m", soon: "<1m" };

describe("contracts", () => {
  test("settings schema defaults match the exported defaults", () => {
    const parsed = UsageSidebarSettingsSchema.parse({});
    expect(parsed).toEqual(DEFAULT_USAGE_SIDEBAR_SETTINGS);
    expect(usageSidebarSettings.id).toBe("usage-sidebar");
    expect(usageSidebarSettings.scope).toBe("host");
    expect(usageSidebarSettings.version).toBe(1);
  });
});

describe("makeWindowKey", () => {
  test("joins entry and window ids", () => {
    expect(makeWindowKey("codex:acct", "weekly")).toBe("codex:acct::weekly");
  });
});

describe("computeDisplayPct", () => {
  test("computes used percentage from usedPct and falls back to remainingPct", () => {
    expect(computeDisplayPct({ usedPct: 43, remainingPct: 57 }, "used")).toBe(43);
    expect(computeDisplayPct({ usedPct: null, remainingPct: 57 }, "used")).toBe(43);
  });

  test("computes remaining percentage from remainingPct and falls back to usedPct", () => {
    expect(computeDisplayPct({ usedPct: 43, remainingPct: 57 }, "remaining")).toBe(57);
    expect(computeDisplayPct({ usedPct: 43, remainingPct: null }, "remaining")).toBe(57);
  });

  test("clamps results to 0..100", () => {
    expect(computeDisplayPct({ usedPct: -10, remainingPct: 120 }, "used")).toBe(0);
    expect(computeDisplayPct({ usedPct: 150, remainingPct: -20 }, "used")).toBe(100);
    expect(computeDisplayPct({ usedPct: -20, remainingPct: 130 }, "remaining")).toBe(100);
    expect(computeDisplayPct({ usedPct: 130, remainingPct: -5 }, "remaining")).toBe(0);
  });

  test("returns null when neither percentage is available", () => {
    expect(computeDisplayPct({ usedPct: null, remainingPct: null }, "used")).toBeNull();
    expect(
      computeDisplayPct({ usedPct: Number.NaN, remainingPct: null }, "remaining"),
    ).toBeNull();
  });
});

describe("computePaceMarkerPct", () => {
  test("maps elapsed window fraction to used and remaining modes", () => {
    const window = {
      durationSeconds: 5 * 3600,
      resetsAt: new Date(NOW + 3.75 * 3600 * 1000).toISOString(),
    };
    expect(computePaceMarkerPct(window, "used", NOW)).toBeCloseTo(25, 5);
    expect(computePaceMarkerPct(window, "remaining", NOW)).toBeCloseTo(75, 5);
  });

  test("clamps elapsed fraction between 0.02 and 0.98", () => {
    const almostStart = {
      durationSeconds: 18000,
      resetsAt: new Date(NOW + 17999 * 1000).toISOString(),
    };
    expect(computePaceMarkerPct(almostStart, "used", NOW)).toBeCloseTo(2, 5);
    expect(computePaceMarkerPct(almostStart, "remaining", NOW)).toBeCloseTo(98, 5);

    const almostEnd = {
      durationSeconds: 18000,
      resetsAt: new Date(NOW + 1000).toISOString(),
    };
    expect(computePaceMarkerPct(almostEnd, "used", NOW)).toBeCloseTo(98, 5);
    expect(computePaceMarkerPct(almostEnd, "remaining", NOW)).toBeCloseTo(2, 5);
  });

  test("returns null at extremes, invalid timestamps, or missing duration", () => {
    expect(
      computePaceMarkerPct(
        { durationSeconds: 18000, resetsAt: new Date(NOW).toISOString() },
        "used",
        NOW,
      ),
    ).toBeNull();
    expect(
      computePaceMarkerPct(
        { durationSeconds: 18000, resetsAt: new Date(NOW - 1000).toISOString() },
        "used",
        NOW,
      ),
    ).toBeNull();
    expect(
      computePaceMarkerPct(
        {
          durationSeconds: 18000,
          resetsAt: new Date(NOW + 18000 * 1000).toISOString(),
        },
        "used",
        NOW,
      ),
    ).toBeNull();
    expect(
      computePaceMarkerPct({ durationSeconds: 0, resetsAt: new Date(NOW + 1000).toISOString() }, "used", NOW),
    ).toBeNull();
    expect(
      computePaceMarkerPct({ durationSeconds: null, resetsAt: new Date(NOW + 1000).toISOString() }, "used", NOW),
    ).toBeNull();
    expect(
      computePaceMarkerPct({ durationSeconds: 18000, resetsAt: "not-a-date" }, "used", NOW),
    ).toBeNull();
    expect(
      computePaceMarkerPct({ durationSeconds: 18000, resetsAt: null }, "used", NOW),
    ).toBeNull();
  });
});

describe("resolveEffectiveTone", () => {
  test("respects explicit danger and warning tones first", () => {
    expect(resolveEffectiveTone({ tone: "danger" }, 10, null)).toBe("danger");
    expect(resolveEffectiveTone({ tone: "warning" }, 10, null)).toBe("warning");
  });

  test("escalates by used percentage thresholds", () => {
    expect(resolveEffectiveTone({ tone: "default" }, 90, null)).toBe("danger");
    expect(resolveEffectiveTone({ tone: "ok" }, 95, null)).toBe("danger");
    expect(resolveEffectiveTone({ tone: "ok" }, 75, null)).toBe("warning");
    expect(resolveEffectiveTone({ tone: "ok" }, 74.9, null)).toBe("ok");
  });

  test("warns when usage runs far ahead of pace", () => {
    expect(resolveEffectiveTone({ tone: "ok" }, 50, 30)).toBe("warning");
    expect(resolveEffectiveTone({ tone: "ok" }, 60, 41)).toBe("ok");
    expect(resolveEffectiveTone({ tone: "ok" }, 49, 20)).toBe("ok");
    expect(resolveEffectiveTone({ tone: "ok" }, 50, null)).toBe("ok");
  });

  test("returns ok when usedPct is unavailable", () => {
    expect(resolveEffectiveTone({ tone: "default" }, null, null)).toBe("ok");
  });
});

describe("formatResetCountdown", () => {
  test("formats compact minutes, hours, and days", () => {
    const at = (ms: number) => new Date(NOW + ms).toISOString();
    expect(formatResetCountdown(at(32 * 60_000), NOW, EN_LABELS)).toBe("32m");
    expect(
      formatResetCountdown(at((5 * 3600 + 12 * 60) * 1000), NOW, EN_LABELS),
    ).toBe("5h 12m");
    expect(
      formatResetCountdown(at((3 * 86400 + 4 * 3600) * 1000), NOW, EN_LABELS),
    ).toBe("3d 4h");
    expect(formatResetCountdown(at(5 * 3600 * 1000), NOW, EN_LABELS)).toBe("5h");
    expect(formatResetCountdown(at(3 * 86400 * 1000), NOW, EN_LABELS)).toBe("3d");
    expect(formatResetCountdown(at(60_000), NOW, EN_LABELS)).toBe("1m");
  });

  test("uses the soon label under one minute", () => {
    const at = (ms: number) => new Date(NOW + ms).toISOString();
    expect(formatResetCountdown(at(30_000), NOW, EN_LABELS)).toBe("<1m");
    expect(formatResetCountdown(at(59_999), NOW, EN_LABELS)).toBe("<1m");
  });

  test("supports localized labels", () => {
    const ko = { d: "일", h: "시간", m: "분", soon: "<1분" };
    const at = (ms: number) => new Date(NOW + ms).toISOString();
    expect(
      formatResetCountdown(at((5 * 3600 + 12 * 60) * 1000), NOW, ko),
    ).toBe("5시간 12분");
    expect(formatResetCountdown(at(30_000), NOW, ko)).toBe("<1분");
  });

  test("returns null for past or invalid reset times", () => {
    expect(formatResetCountdown(new Date(NOW - 1000).toISOString(), NOW, EN_LABELS)).toBeNull();
    expect(formatResetCountdown(new Date(NOW).toISOString(), NOW, EN_LABELS)).toBeNull();
    expect(formatResetCountdown("bad", NOW, EN_LABELS)).toBeNull();
    expect(formatResetCountdown(null, NOW, EN_LABELS)).toBeNull();
  });
});

describe("formatLocalizedWindowShortLabel", () => {
  const EN: WindowPeriodLabels = {
    fiveHour: "5h",
    weekly: "Weekly",
    monthly: "Monthly",
  };
  const KO: WindowPeriodLabels = {
    fiveHour: "5시간",
    weekly: "주간",
    monthly: "월간",
  };
  const JA: WindowPeriodLabels = {
    fiveHour: "5時間",
    weekly: "週間",
    monthly: "月間",
  };

  function windowText(shortLabel: string, label = "", id = "window") {
    return { id, label, shortLabel };
  }

  test("localizes exact five-hour, weekly, and monthly tokens across locales", () => {
    expect(formatLocalizedWindowShortLabel(windowText("5h"), EN)).toBe("5h");
    expect(formatLocalizedWindowShortLabel(windowText("5h"), KO)).toBe("5시간");
    expect(formatLocalizedWindowShortLabel(windowText("5h"), JA)).toBe("5時間");

    expect(formatLocalizedWindowShortLabel(windowText("5hr"), KO)).toBe("5시간");
    expect(formatLocalizedWindowShortLabel(windowText("5hrs"), JA)).toBe("5時間");
    expect(formatLocalizedWindowShortLabel(windowText("5-hour"), KO)).toBe(
      "5시간",
    );
    expect(formatLocalizedWindowShortLabel(windowText("5 hour"), JA)).toBe(
      "5時間",
    );
    expect(formatLocalizedWindowShortLabel(windowText("5 hours"), KO)).toBe(
      "5시간",
    );
    expect(formatLocalizedWindowShortLabel(windowText("five_hour"), JA)).toBe(
      "5時間",
    );

    expect(formatLocalizedWindowShortLabel(windowText("wk"), EN)).toBe(
      "Weekly",
    );
    expect(formatLocalizedWindowShortLabel(windowText("wk"), KO)).toBe("주간");
    expect(formatLocalizedWindowShortLabel(windowText("wk"), JA)).toBe("週間");
    expect(formatLocalizedWindowShortLabel(windowText("week"), KO)).toBe("주간");
    expect(formatLocalizedWindowShortLabel(windowText("weekly"), JA)).toBe(
      "週間",
    );
    expect(formatLocalizedWindowShortLabel(windowText("7d"), KO)).toBe("주간");
    expect(formatLocalizedWindowShortLabel(windowText("7 days"), JA)).toBe(
      "週間",
    );
    expect(formatLocalizedWindowShortLabel(windowText("7-day"), KO)).toBe(
      "주간",
    );

    expect(formatLocalizedWindowShortLabel(windowText("mo"), EN)).toBe(
      "Monthly",
    );
    expect(formatLocalizedWindowShortLabel(windowText("mo"), KO)).toBe("월간");
    expect(formatLocalizedWindowShortLabel(windowText("mo"), JA)).toBe("月間");
    expect(formatLocalizedWindowShortLabel(windowText("mon"), KO)).toBe("월간");
    expect(formatLocalizedWindowShortLabel(windowText("month"), JA)).toBe(
      "月間",
    );
    expect(formatLocalizedWindowShortLabel(windowText("monthly"), KO)).toBe(
      "월간",
    );
    expect(formatLocalizedWindowShortLabel(windowText("Monthly"), JA)).toBe(
      "月間",
    );
    expect(formatLocalizedWindowShortLabel(windowText("30d"), KO)).toBe("월간");
    expect(formatLocalizedWindowShortLabel(windowText("30 days"), JA)).toBe(
      "月間",
    );
    expect(formatLocalizedWindowShortLabel(windowText("30-day"), KO)).toBe(
      "월간",
    );
  });

  test("preserves compound prefixes and separators", () => {
    expect(formatLocalizedWindowShortLabel(windowText("Gemini wk"), EN)).toBe(
      "Gemini Weekly",
    );
    expect(formatLocalizedWindowShortLabel(windowText("Gemini wk"), KO)).toBe(
      "Gemini 주간",
    );
    expect(formatLocalizedWindowShortLabel(windowText("Gemini wk"), JA)).toBe(
      "Gemini 週間",
    );

    expect(formatLocalizedWindowShortLabel(windowText("Gemini 5h"), EN)).toBe(
      "Gemini 5h",
    );
    expect(formatLocalizedWindowShortLabel(windowText("Gemini 5h"), KO)).toBe(
      "Gemini 5시간",
    );
    expect(formatLocalizedWindowShortLabel(windowText("Gemini 5h"), JA)).toBe(
      "Gemini 5時間",
    );

    expect(
      formatLocalizedWindowShortLabel(windowText("Claude and GPT wk"), KO),
    ).toBe("Claude and GPT 주간");
    expect(
      formatLocalizedWindowShortLabel(windowText("Claude and GPT 5h"), JA),
    ).toBe("Claude and GPT 5時間");
    expect(
      formatLocalizedWindowShortLabel(windowText("Gemini · Weekly"), KO),
    ).toBe("Gemini · 주간");
    expect(
      formatLocalizedWindowShortLabel(windowText("Gemini · Weekly"), JA),
    ).toBe("Gemini · 週間");
  });

  test("localizes rolling window labels across locales", () => {
    expect(
      formatLocalizedWindowShortLabel(
        { id: "rolling", label: "Rolling", shortLabel: "" },
        EN,
      ),
    ).toBe("5h");
    expect(
      formatLocalizedWindowShortLabel(
        { id: "rolling", label: "Rolling", shortLabel: "" },
        KO,
      ),
    ).toBe("5시간");
    expect(
      formatLocalizedWindowShortLabel(
        { id: "rolling", label: "Rolling", shortLabel: "" },
        JA,
      ),
    ).toBe("5時間");

    expect(
      formatLocalizedWindowShortLabel(
        { id: "rolling", label: "Rolling", shortLabel: "Rolling" },
        EN,
      ),
    ).toBe("5h");
    expect(
      formatLocalizedWindowShortLabel(
        { id: "rolling", label: "Rolling", shortLabel: "Rolling" },
        KO,
      ),
    ).toBe("5시간");
    expect(
      formatLocalizedWindowShortLabel(
        { id: "rolling", label: "Rolling", shortLabel: "Rolling" },
        JA,
      ),
    ).toBe("5時間");
  });

  test("falls back to label or id when shortLabel is empty", () => {
    expect(
      formatLocalizedWindowShortLabel(windowText("", "Weekly", "weekly"), KO),
    ).toBe("주간");
    expect(
      formatLocalizedWindowShortLabel(windowText("   ", "Custom", "custom"), KO),
    ).toBe("Custom");
    expect(
      formatLocalizedWindowShortLabel(windowText("", "", "five_hour"), JA),
    ).toBe("5時間");
  });

  test("leaves unmatched labels unchanged across locales", () => {
    for (const labels of [EN, KO, JA]) {
      expect(
        formatLocalizedWindowShortLabel(windowText("Burst"), labels),
      ).toBe("Burst");
      expect(
        formatLocalizedWindowShortLabel(
          windowText("", "Claude and GPT · Custom"),
          labels,
        ),
      ).toBe("Claude and GPT · Custom");
    }
  });
});

describe("pinned label helpers", () => {
  test("resolvePinnedMeterLabel returns trimmed custom label or default", () => {
    expect(
      resolvePinnedMeterLabel("a::1", "Codex · Weekly", {
        "a::1": "  My Codex  ",
      }),
    ).toBe("My Codex");
    expect(
      resolvePinnedMeterLabel("a::1", "Codex · Weekly", {
        "a::1": "   ",
      }),
    ).toBe("Codex · Weekly");
    expect(
      resolvePinnedMeterLabel("a::1", "Codex · Weekly", {
        "b::2": "Other",
      }),
    ).toBe("Codex · Weekly");
    expect(resolvePinnedMeterLabel("a::1", "Codex · Weekly")).toBe(
      "Codex · Weekly",
    );
  });

  test("setPinnedLabelInMap sets, trims, and caps labels at 60 chars", () => {
    const original = { "a::1": "Old" };
    const next = setPinnedLabelInMap(original, "b::2", "  My Label  ");
    expect(next).toEqual({ "a::1": "Old", "b::2": "My Label" });
    expect(original).toEqual({ "a::1": "Old" });

    const long = "x".repeat(80);
    const capped = setPinnedLabelInMap({}, "a::1", `  ${long}  `);
    expect(capped["a::1"]).toHaveLength(60);
    expect(capped["a::1"]).toBe("x".repeat(60));
  });

  test("setPinnedLabelInMap deletes on empty, null, undefined, or default match", () => {
    const original = { "a::1": "Custom", "b::2": "Keep" };
    expect(setPinnedLabelInMap(original, "a::1", "")).toEqual({
      "b::2": "Keep",
    });
    expect(setPinnedLabelInMap(original, "a::1", "   ")).toEqual({
      "b::2": "Keep",
    });
    expect(setPinnedLabelInMap(original, "a::1", null)).toEqual({
      "b::2": "Keep",
    });
    expect(setPinnedLabelInMap(original, "a::1", undefined)).toEqual({
      "b::2": "Keep",
    });
    expect(
      setPinnedLabelInMap(original, "a::1", "  Codex · Weekly  ", "Codex · Weekly"),
    ).toEqual({ "b::2": "Keep" });
    expect(original).toEqual({ "a::1": "Custom", "b::2": "Keep" });
  });

  test("removePinnedLabelFromMap removes keys immutably", () => {
    const original = { "a::1": "One", "b::2": "Two" };
    const removed = removePinnedLabelFromMap(original, "a::1");
    expect(removed).toEqual({ "b::2": "Two" });
    expect(original).toEqual({ "a::1": "One", "b::2": "Two" });

    const missing = removePinnedLabelFromMap(original, "missing");
    expect(missing).toEqual(original);
    expect(missing).not.toBe(original);
  });
});

describe("formatPlanLabel", () => {
  test("returns null for missing or empty input", () => {
    expect(formatPlanLabel(null)).toBeNull();
    expect(formatPlanLabel(undefined)).toBeNull();
    expect(formatPlanLabel("")).toBeNull();
    expect(formatPlanLabel("   ")).toBeNull();
    expect(formatPlanLabel("self_serve_")).toBeNull();
  });

  test("strips self_serve prefix and prettifies snake and kebab tokens", () => {
    expect(formatPlanLabel("self_serve_business_prolite")).toBe(
      "Business ProLite",
    );
    expect(formatPlanLabel("SELF_SERVE_business_prolite")).toBe(
      "Business ProLite",
    );
    expect(formatPlanLabel("self-serve-business-prolite")).toBe(
      "Business ProLite",
    );
    expect(formatPlanLabel("plus")).toBe("Plus");
    expect(formatPlanLabel("Team")).toBe("Team");
    expect(formatPlanLabel("chatgpt_plus")).toBe("ChatGPT Plus");
    expect(formatPlanLabel("api")).toBe("API");
    expect(formatPlanLabel("pro_max")).toBe("Pro Max");
    expect(formatPlanLabel("enterprise_team")).toBe("Enterprise Team");
  });
});

describe("buildProviderDisplayLabel", () => {
  test("returns the source label when the provider is unique", () => {
    const counts = new Map([["claude", 1]]);
    expect(
      buildProviderDisplayLabel(
        {
          sourceId: "claude",
          sourceLabel: "Claude",
          planLabel: "Team",
          accountLabel: "alice@example.com",
        },
        counts,
      ),
    ).toBe("Claude");
  });

  test("disambiguates duplicate providers with formatted plan, then account, then email prefix", () => {
    const counts = new Map([["codex", 2]]);
    expect(
      buildProviderDisplayLabel(
        {
          sourceId: "codex",
          sourceLabel: "Codex",
          planLabel: "Plus",
          accountLabel: "alice@example.com",
        },
        counts,
      ),
    ).toBe("Codex · Plus");
    expect(
      buildProviderDisplayLabel(
        {
          sourceId: "codex",
          sourceLabel: "Codex",
          planLabel: "self_serve_business_prolite",
          accountLabel: "alice@example.com",
        },
        counts,
      ),
    ).toBe("Codex · Business");
    expect(
      buildProviderDisplayLabel(
        {
          sourceId: "codex",
          sourceLabel: "Codex",
          planLabel: null,
          accountLabel: "alice@example.com",
        },
        counts,
      ),
    ).toBe("Codex · alice");
    expect(
      buildProviderDisplayLabel(
        {
          sourceId: "codex",
          sourceLabel: "Codex",
          planLabel: "  ",
          accountLabel: "OpenAI Codex · alice@example.com",
        },
        counts,
      ),
    ).toBe("Codex · alice");
    expect(
      buildProviderDisplayLabel(
        {
          sourceId: "codex",
          sourceLabel: "Codex",
          planLabel: null,
          accountLabel: null,
        },
        counts,
      ),
    ).toBe("Codex");
  });

  test("keeps concise plan word when unique among siblings and falls back to full label when not", () => {
    const counts = new Map([["codex", 2]]);
    const entry = {
      sourceId: "codex",
      sourceLabel: "Codex",
      planLabel: "self_serve_business_prolite",
      accountLabel: null,
    };
    expect(
      buildProviderDisplayLabel(entry, counts, ["plus"]),
    ).toBe("Codex · Business");
    expect(
      buildProviderDisplayLabel(entry, counts, [
        "self_serve_business_team",
      ]),
    ).toBe("Codex · Business ProLite");
  });

  test("caps overly long plan labels cleanly", () => {
    const counts = new Map([["codex", 2]]);
    const label = buildProviderDisplayLabel(
      {
        sourceId: "codex",
        sourceLabel: "Codex",
        planLabel: "enterprise_organization_workspace_plus",
        accountLabel: null,
      },
      counts,
      ["enterprise_other_plan"],
    );
    expect(label.startsWith("Codex · ")).toBe(true);
    expect(label.endsWith("…")).toBe(true);
    expect(label.length).toBeLessThanOrEqual("Codex · ".length + 24);
  });

  test("counts entries by source", () => {
    const counts = countEntriesBySource([
      { sourceId: "codex" },
      { sourceId: "claude" },
      { sourceId: "codex" },
    ]);
    expect(counts.get("codex")).toBe(2);
    expect(counts.get("claude")).toBe(1);
  });
});

describe("selectSidebarMeters", () => {
  function buildEntries() {
    return [
      makeEntry("antigravity:1", "antigravity", [
        win("antigravity:1", "gemini-weekly", { label: "Gemini · Weekly", summary: true }),
        win("antigravity:1", "gemini-5h", { label: "Gemini · 5h", summary: false }),
        win("antigravity:1", "3p-weekly", { label: "Claude and GPT · Weekly", summary: true }),
      ], { sourceLabel: "Antigravity" }),
      makeEntry("claude:1", "claude", [
        win("claude:1", "five_hour", { label: "Session", summary: true }),
        win("claude:1", "weekly", { label: "Weekly", summary: true }),
      ], { sourceLabel: "Claude" }),
      makeEntry("codex:1", "codex", [
        win("codex:1", "five_hour", { label: "5-hour", summary: true }),
        win("codex:1", "weekly", { label: "Weekly", summary: true }),
      ], { sourceLabel: "Codex", planLabel: "Plus" }),
      makeEntry("codex:2", "codex", [
        win("codex:2", "weekly", { label: "Weekly", summary: true }),
      ], { sourceLabel: "Codex", planLabel: "ProLite" }),
      makeEntry("opencode-go:1", "opencode-go", [
        win("opencode-go:1", "rolling", { label: "Rolling", summary: false }),
        win("opencode-go:1", "weekly", { label: "Weekly", summary: false }),
        win("opencode-go:1", "monthly", { label: "Monthly", summary: false }),
      ], { sourceLabel: "OpenCode Go" }),
    ];
  }

  test("round-robins summary windows across distinct providers and falls back to first windows", () => {
    const entries = buildEntries();
    const meters = selectSidebarMeters(entries, {
      pinnedKeys: [],
      hiddenEntryIds: [],
    });
    expect(meters.map((meter) => meter.key)).toEqual([
      "antigravity:1::gemini-weekly",
      "claude:1::five_hour",
      "codex:1::five_hour",
      "opencode-go:1::rolling",
    ]);
    expect(new Set(meters.map((meter) => meter.entry.sourceId)).size).toBe(4);
  });

  test("continues round-robin for additional windows up to maxDefault", () => {
    const entries = buildEntries();
    const meters = selectSidebarMeters(
      entries,
      { pinnedKeys: [], hiddenEntryIds: [] },
      6,
    );
    expect(meters.map((meter) => meter.key)).toEqual([
      "antigravity:1::gemini-weekly",
      "claude:1::five_hour",
      "codex:1::five_hour",
      "opencode-go:1::rolling",
      "antigravity:1::3p-weekly",
      "claude:1::weekly",
    ]);
  });

  test("skips hidden and unavailable entries in defaults", () => {
    const entries = buildEntries();
    entries[1] = { ...entries[1]!, status: "unavailable", windows: [] };
    const meters = selectSidebarMeters(
      entries,
      { pinnedKeys: [], hiddenEntryIds: ["codex:1"] },
      4,
    );
    expect(meters.map((meter) => meter.key)).toEqual([
      "antigravity:1::gemini-weekly",
      "codex:2::weekly",
      "opencode-go:1::rolling",
      "antigravity:1::3p-weekly",
    ]);
  });

  test("returns pinned windows in saved order and skips missing keys", () => {
    const entries = buildEntries();
    const meters = selectSidebarMeters(entries, {
      pinnedKeys: [
        "opencode-go:1::monthly",
        "missing::key",
        "claude:1::weekly",
        "antigravity:1::gemini-weekly",
      ],
      hiddenEntryIds: [],
    });
    expect(meters.map((meter) => meter.key)).toEqual([
      "opencode-go:1::monthly",
      "claude:1::weekly",
      "antigravity:1::gemini-weekly",
    ]);
  });

  test("skips pinned windows on hidden entries", () => {
    const entries = buildEntries();
    const meters = selectSidebarMeters(entries, {
      pinnedKeys: ["claude:1::weekly", "codex:1::weekly"],
      hiddenEntryIds: ["claude:1"],
    });
    expect(meters.map((meter) => meter.key)).toEqual(["codex:1::weekly"]);
  });

  test("returns an empty list when all pinned keys are missing", () => {
    const entries = buildEntries();
    const meters = selectSidebarMeters(entries, {
      pinnedKeys: ["gone::window"],
      hiddenEntryIds: [],
    });
    expect(meters).toEqual([]);
  });

  test("respects maxDefault of zero", () => {
    const entries = buildEntries();
    expect(
      selectSidebarMeters(entries, { pinnedKeys: [], hiddenEntryIds: [] }, 0),
    ).toEqual([]);
  });
});

describe("classifyWindowPeriod", () => {
  test("classifies exact and trailing period tokens", () => {
    expect(
      classifyWindowPeriod({
        id: "five_hour",
        label: "Session",
        shortLabel: "5h",
        durationSeconds: null,
      }),
    ).toBe("fiveHour");
    expect(
      classifyWindowPeriod({
        id: "weekly",
        label: "Weekly",
        shortLabel: "wk",
        durationSeconds: null,
      }),
    ).toBe("weekly");
    expect(
      classifyWindowPeriod({
        id: "monthly",
        label: "Monthly",
        shortLabel: "mo",
        durationSeconds: null,
      }),
    ).toBe("monthly");
    expect(
      classifyWindowPeriod({
        id: "rolling",
        label: "Rolling",
        shortLabel: "",
        durationSeconds: null,
      }),
    ).toBe("fiveHour");
    expect(
      classifyWindowPeriod({
        id: "gemini-5h",
        label: "Gemini · 5h",
        shortLabel: "Gemini 5h",
        durationSeconds: null,
      }),
    ).toBe("fiveHour");
    expect(
      classifyWindowPeriod({
        id: "gemini-weekly",
        label: "Gemini · Weekly",
        shortLabel: "Gemini wk",
        durationSeconds: null,
      }),
    ).toBe("weekly");
    expect(
      classifyWindowPeriod({
        id: "monthly-30d",
        label: "Monthly",
        shortLabel: "30d",
        durationSeconds: null,
      }),
    ).toBe("monthly");
    expect(
      classifyWindowPeriod({
        id: "custom",
        label: "Claude and GPT 5h",
        shortLabel: "",
        durationSeconds: null,
      }),
    ).toBe("fiveHour");
    expect(
      classifyWindowPeriod({
        id: "custom",
        label: "All · 7 days",
        shortLabel: "",
        durationSeconds: null,
      }),
    ).toBe("weekly");
  });

  test("falls back to durationSeconds ranges", () => {
    const check = (durationSeconds: number) =>
      classifyWindowPeriod({
        id: "primary",
        label: "Burst",
        shortLabel: "",
        durationSeconds,
      });

    expect(check(14_400)).toBe("fiveHour");
    expect(check(18_000)).toBe("fiveHour");
    expect(check(21_600)).toBe("fiveHour");
    expect(check(14_399)).toBeNull();
    expect(check(21_601)).toBeNull();

    expect(check(518_400)).toBe("weekly");
    expect(check(604_800)).toBe("weekly");
    expect(check(691_200)).toBe("weekly");
    expect(check(518_399)).toBeNull();
    expect(check(691_201)).toBeNull();

    expect(check(2_332_800)).toBe("monthly");
    expect(check(2_592_000)).toBe("monthly");
    expect(check(2_764_800)).toBe("monthly");
    expect(check(2_332_799)).toBeNull();
    expect(check(2_764_801)).toBeNull();
  });

  test("prefers matching text over durationSeconds and returns null when unknown", () => {
    expect(
      classifyWindowPeriod({
        id: "weekly",
        label: "Weekly",
        shortLabel: "wk",
        durationSeconds: 18_000,
      }),
    ).toBe("weekly");
    expect(
      classifyWindowPeriod({
        id: "custom",
        label: "Burst",
        shortLabel: "B",
        durationSeconds: null,
      }),
    ).toBeNull();
    expect(
      classifyWindowPeriod({
        id: "custom",
        label: "Burst",
        shortLabel: "",
        durationSeconds: 3_600,
      }),
    ).toBeNull();
  });
});

describe("findCompanionWeeklyWindow", () => {
  test("pairs a 5-hour meter with the entry's weekly window", () => {
    const entry = makeEntry(
      "provider:1",
      "provider",
      [
        win("provider:1", "five_hour", {
          label: "5-hour",
          shortLabel: "5h",
          summary: true,
          usedPct: 42,
          remainingPct: 58,
        }),
        win("provider:1", "weekly", {
          label: "Weekly",
          shortLabel: "wk",
          summary: true,
          usedPct: 18,
          remainingPct: 82,
        }),
      ],
      { sourceLabel: "Provider", accountLabel: "sample@example.com" },
    );
    const fiveHourMeter = makeMeter(entry, entry.windows[0]!);
    expect(findCompanionWeeklyWindow(fiveHourMeter, [fiveHourMeter])).toBe(
      entry.windows[1],
    );
  });

  test("supports duration-only weekly windows", () => {
    const entry = makeEntry("provider:1", "provider", [
      win("provider:1", "primary", {
        label: "Burst",
        shortLabel: "",
        summary: true,
        durationSeconds: 18_000,
      }),
      win("provider:1", "secondary", {
        label: "Custom",
        shortLabel: "",
        summary: false,
        durationSeconds: 604_800,
      }),
    ]);
    const fiveHourMeter = makeMeter(entry, entry.windows[0]!);
    expect(findCompanionWeeklyWindow(fiveHourMeter, [fiveHourMeter])).toBe(
      entry.windows[1],
    );
  });

  test("prefers the primary overall weekly window over model-specific weekly windows", () => {
    const fiveHour = win("entry:1", "five_hour", {
      label: "5-hour",
      shortLabel: "5h",
      summary: true,
    });
    const modelWeekly = win("entry:1", "sonnet-weekly", {
      label: "Sonnet · 7d",
      shortLabel: "Sonnet 7d",
      summary: true,
    });
    const overallWeekly = win("entry:1", "weekly", {
      label: "Weekly",
      shortLabel: "wk",
      summary: true,
    });
    const entry = makeEntry("entry:1", "provider", [
      fiveHour,
      modelWeekly,
      overallWeekly,
    ]);
    const meter = makeMeter(entry, fiveHour);
    expect(findCompanionWeeklyWindow(meter, [meter])?.id).toBe("weekly");
  });

  test("prefers a generic overall weekly window even when a model-specific window is summary", () => {
    const fiveHour = win("entry:1", "five_hour", {
      label: "5-hour",
      shortLabel: "5h",
      summary: true,
    });
    const modelWeekly = win("entry:1", "model-weekly", {
      label: "Model · Weekly",
      shortLabel: "Model wk",
      summary: true,
    });
    const genericOverall = win("entry:1", "all-weekly", {
      label: "All · Weekly",
      shortLabel: "All wk",
      summary: false,
    });
    const entry = makeEntry("entry:1", "provider", [
      fiveHour,
      modelWeekly,
      genericOverall,
    ]);
    const meter = makeMeter(entry, fiveHour);
    expect(findCompanionWeeklyWindow(meter, [meter])?.id).toBe("all-weekly");
  });

  test("falls back to a summary weekly window and then the first weekly window", () => {
    const fiveHour = win("entry:1", "five_hour", {
      label: "5-hour",
      shortLabel: "5h",
      summary: true,
    });
    const firstModel = win("entry:1", "model-a-weekly", {
      label: "Model A · Weekly",
      shortLabel: "A wk",
      summary: false,
    });
    const summaryModel = win("entry:1", "model-b-weekly", {
      label: "Model B · 7d",
      shortLabel: "B 7d",
      summary: true,
    });
    const entryWithSummary = makeEntry("entry:1", "provider", [
      fiveHour,
      firstModel,
      summaryModel,
    ]);
    const meterWithSummary = makeMeter(entryWithSummary, fiveHour);
    expect(
      findCompanionWeeklyWindow(meterWithSummary, [meterWithSummary])?.id,
    ).toBe("model-b-weekly");

    const fiveHourNoSummary = win("entry:2", "five_hour", {
      label: "5-hour",
      shortLabel: "5h",
      summary: true,
    });
    const entryNoSummary = makeEntry("entry:2", "provider", [
      fiveHourNoSummary,
      win("entry:2", "model-a-weekly", {
        label: "Model A · Weekly",
        shortLabel: "A wk",
        summary: false,
      }),
      win("entry:2", "model-b-weekly", {
        label: "Model B · 7d",
        shortLabel: "B 7d",
        summary: false,
      }),
    ]);
    const meterNoSummary = makeMeter(entryNoSummary, fiveHourNoSummary);
    expect(
      findCompanionWeeklyWindow(meterNoSummary, [meterNoSummary])?.id,
    ).toBe("model-a-weekly");
  });

  test("suppresses duplicate weekly windows already displayed for the same entry", () => {
    const fiveHour = win("entry:1", "five_hour", {
      label: "5-hour",
      shortLabel: "5h",
      summary: true,
    });
    const weekly = win("entry:1", "weekly", {
      label: "Weekly",
      shortLabel: "wk",
      summary: true,
    });
    const entry = makeEntry("entry:1", "provider", [fiveHour, weekly]);
    const fiveHourMeter = makeMeter(entry, fiveHour);
    const weeklyMeter = makeMeter(entry, weekly);
    expect(
      findCompanionWeeklyWindow(fiveHourMeter, [
        fiveHourMeter,
        weeklyMeter,
      ]),
    ).toBeNull();
  });

  test("does not suppress weekly from a different account", () => {
    const fiveHour = win("entry:1", "five_hour", {
      label: "5-hour",
      shortLabel: "5h",
      summary: true,
    });
    const weekly = win("entry:1", "weekly", {
      label: "Weekly",
      shortLabel: "wk",
      summary: true,
    });
    const entry1 = makeEntry("entry:1", "provider", [fiveHour, weekly]);
    const otherWeekly = win("entry:2", "weekly", {
      label: "Weekly",
      shortLabel: "wk",
      summary: true,
    });
    const entry2 = makeEntry("entry:2", "provider", [
      win("entry:2", "five_hour", {
        label: "5-hour",
        shortLabel: "5h",
        summary: true,
      }),
      otherWeekly,
    ]);
    const meter1 = makeMeter(entry1, fiveHour);
    const otherWeeklyMeter = makeMeter(entry2, otherWeekly);
    expect(
      findCompanionWeeklyWindow(meter1, [meter1, otherWeeklyMeter]),
    ).toBe(weekly);
  });

  test("returns null for non-5-hour meters", () => {
    const fiveHour = win("entry:1", "five_hour", {
      label: "5-hour",
      shortLabel: "5h",
    });
    const weekly = win("entry:1", "weekly", {
      label: "Weekly",
      shortLabel: "wk",
    });
    const monthly = win("entry:1", "monthly", {
      label: "Monthly",
      shortLabel: "mo",
      durationSeconds: 2_592_000,
    });
    const entry = makeEntry("entry:1", "provider", [
      fiveHour,
      weekly,
      monthly,
    ]);
    const weeklyMeter = makeMeter(entry, weekly);
    const monthlyMeter = makeMeter(entry, monthly);
    expect(findCompanionWeeklyWindow(weeklyMeter, [weeklyMeter])).toBeNull();
    expect(findCompanionWeeklyWindow(monthlyMeter, [monthlyMeter])).toBeNull();
  });
});

describe("expandCollapsedGroupMeters", () => {
  test("inserts the companion weekly window after its 5-hour meter when enabled", () => {
    const fiveHour = win("entry:1", "five_hour", {
      label: "5-hour",
      shortLabel: "5h",
      summary: true,
    });
    const weekly = win("entry:1", "weekly", {
      label: "Weekly",
      shortLabel: "wk",
      summary: true,
    });
    const entry = makeEntry("entry:1", "provider", [fiveHour, weekly]);
    const fiveHourMeter = makeMeter(entry, fiveHour);
    const group = { entry, meters: [fiveHourMeter] };
    const expanded = expandCollapsedGroupMeters(
      group,
      [fiveHourMeter],
      true,
    );
    expect(expanded.map((meter) => meter.key)).toEqual([
      "entry:1::five_hour",
      "entry:1::weekly",
    ]);
    expect(expanded[1]?.entry.id).toBe("entry:1");
    expect(expanded[1]?.window).toBe(weekly);
    expect(group.meters).toHaveLength(1);
  });

  test("skips companion weekly when the setting is disabled", () => {
    const fiveHour = win("entry:1", "five_hour", {
      label: "5-hour",
      shortLabel: "5h",
      summary: true,
    });
    const weekly = win("entry:1", "weekly", {
      label: "Weekly",
      shortLabel: "wk",
      summary: true,
    });
    const entry = makeEntry("entry:1", "provider", [fiveHour, weekly]);
    const fiveHourMeter = makeMeter(entry, fiveHour);
    const group = { entry, meters: [fiveHourMeter] };
    const expanded = expandCollapsedGroupMeters(
      group,
      [fiveHourMeter],
      false,
    );
    expect(expanded).toEqual([fiveHourMeter]);
    expect(expanded).not.toBe(group.meters);
  });

  test("does not duplicate a weekly window already present in the group", () => {
    const fiveHour = win("entry:1", "five_hour", {
      label: "5-hour",
      shortLabel: "5h",
      summary: true,
    });
    const weekly = win("entry:1", "weekly", {
      label: "Weekly",
      shortLabel: "wk",
      summary: true,
    });
    const entry = makeEntry("entry:1", "provider", [fiveHour, weekly]);
    const fiveHourMeter = makeMeter(entry, fiveHour);
    const weeklyMeter = makeMeter(entry, weekly);
    const group = { entry, meters: [fiveHourMeter, weeklyMeter] };
    const expanded = expandCollapsedGroupMeters(
      group,
      [fiveHourMeter, weeklyMeter],
      true,
    );
    expect(expanded.map((meter) => meter.key)).toEqual([
      "entry:1::five_hour",
      "entry:1::weekly",
    ]);
  });

  test("leaves non-5-hour groups unchanged", () => {
    const weekly = win("entry:1", "weekly", {
      label: "Weekly",
      shortLabel: "wk",
      summary: true,
    });
    const entry = makeEntry("entry:1", "provider", [weekly]);
    const weeklyMeter = makeMeter(entry, weekly);
    expect(
      expandCollapsedGroupMeters(
        { entry, meters: [weeklyMeter] },
        [weeklyMeter],
        true,
      ),
    ).toEqual([weeklyMeter]);
  });
});

describe("groupSidebarMetersByEntry", () => {
  test("returns an empty array for no meters", () => {
    expect(groupSidebarMetersByEntry([])).toEqual([]);
  });

  test("preserves entry order and meter order for single meters", () => {
    const entryA = makeEntry("a", "claude", [win("a", "five_hour")], {
      sourceLabel: "Claude",
    });
    const entryB = makeEntry("b", "codex", [win("b", "weekly")], {
      sourceLabel: "Codex",
    });
    const meters = [
      {
        key: makeWindowKey("b", "weekly"),
        entry: entryB,
        window: entryB.windows[0]!,
      },
      {
        key: makeWindowKey("a", "five_hour"),
        entry: entryA,
        window: entryA.windows[0]!,
      },
    ];
    const groups = groupSidebarMetersByEntry(meters);
    expect(groups.map((group) => group.entry.id)).toEqual(["b", "a"]);
    expect(groups[0]?.meters.map((meter) => meter.key)).toEqual(["b::weekly"]);
    expect(groups[1]?.meters.map((meter) => meter.key)).toEqual(["a::five_hour"]);
  });

  test("merges non-adjacent meters for the same entry at the first-seen position", () => {
    const entryA = makeEntry("a", "claude", [
      win("a", "five_hour"),
      win("a", "weekly"),
    ]);
    const entryB = makeEntry("b", "codex", [win("b", "weekly")]);
    const meters = [
      {
        key: makeWindowKey("a", "five_hour"),
        entry: entryA,
        window: entryA.windows[0]!,
      },
      {
        key: makeWindowKey("b", "weekly"),
        entry: entryB,
        window: entryB.windows[0]!,
      },
      {
        key: makeWindowKey("a", "weekly"),
        entry: entryA,
        window: entryA.windows[1]!,
      },
    ];
    const groups = groupSidebarMetersByEntry(meters);
    expect(groups).toHaveLength(2);
    expect(groups.map((group) => group.entry.id)).toEqual(["a", "b"]);
    expect(groups[0]?.meters.map((meter) => meter.key)).toEqual([
      "a::five_hour",
      "a::weekly",
    ]);
  });

  test("keeps separate accounts of the same provider in separate groups", () => {
    const entryA1 = makeEntry("codex:1", "codex", [win("codex:1", "weekly")], {
      sourceLabel: "Codex",
      planLabel: "plus",
    });
    const entryA2 = makeEntry("codex:2", "codex", [win("codex:2", "weekly")], {
      sourceLabel: "Codex",
      planLabel: "prolite",
    });
    const meters = [
      {
        key: makeWindowKey("codex:1", "weekly"),
        entry: entryA1,
        window: entryA1.windows[0]!,
      },
      {
        key: makeWindowKey("codex:2", "weekly"),
        entry: entryA2,
        window: entryA2.windows[0]!,
      },
    ];
    const groups = groupSidebarMetersByEntry(meters);
    expect(groups).toHaveLength(2);
    expect(groups.map((group) => group.entry.id)).toEqual([
      "codex:1",
      "codex:2",
    ]);
  });
});

describe("pin helpers", () => {
  test("togglePinKey adds and removes keys immutably", () => {
    const original = ["a::1"];
    const added = togglePinKey(original, "b::2");
    expect(added).toEqual(["a::1", "b::2"]);
    expect(original).toEqual(["a::1"]);
    const removed = togglePinKey(added, "a::1");
    expect(removed).toEqual(["b::2"]);
    expect(added).toEqual(["a::1", "b::2"]);
  });

  test("movePinnedKey swaps neighbors and leaves boundaries untouched", () => {
    const original = ["a::1", "b::2", "c::3"];
    const up = movePinnedKey(original, "b::2", "up");
    expect(up).toEqual(["b::2", "a::1", "c::3"]);
    const down = movePinnedKey(original, "b::2", "down");
    expect(down).toEqual(["a::1", "c::3", "b::2"]);
    expect(movePinnedKey(original, "a::1", "up")).toEqual(original);
    expect(movePinnedKey(original, "c::3", "down")).toEqual(original);
    expect(movePinnedKey(original, "missing::x", "up")).toEqual(original);
    expect(original).toEqual(["a::1", "b::2", "c::3"]);
    expect(movePinnedKey(original, "a::1", "up")).not.toBe(original);
  });
});

describe("sanitizeSvgIcon", () => {
  test("strips prolog, comments, BOM, and adds dimensions from viewBox", () => {
    const raw =
      '\uFEFF<?xml version="1.0" encoding="UTF-8"?>\n<!-- generated -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24v24H0z"/></svg>\n';
    const svg = sanitizeSvgIcon(raw);
    expect(svg).not.toBeNull();
    expect(svg!.startsWith("<svg")).toBe(true);
    expect(svg).toContain('width="24"');
    expect(svg).toContain('height="24"');
    expect(findSvgIconProblem(svg!)).toBeNull();
  });

  test("preserves existing width and height", () => {
    const raw =
      '<svg width="54" height="30" viewBox="0 0 54 30" xmlns="http://www.w3.org/2000/svg"><path d="M0 0h54v30H0z"/></svg>';
    const svg = sanitizeSvgIcon(raw);
    expect(svg).toContain('width="54"');
    expect(svg).toContain('height="30"');
    expect(svg).not.toContain('width="30"');
  });

  test("rejects missing or unsafe SVGs", () => {
    expect(sanitizeSvgIcon(null)).toBeNull();
    expect(sanitizeSvgIcon(undefined)).toBeNull();
    expect(sanitizeSvgIcon("")).toBeNull();
    expect(sanitizeSvgIcon("<div>no</div>")).toBeNull();
    expect(
      sanitizeSvgIcon('<svg viewBox="0 0 24 24"><script>alert(1)</script></svg>'),
    ).toBeNull();
    expect(
      sanitizeSvgIcon(
        '<svg viewBox="0 0 24 24"><style>path{fill:red}</style></svg>',
      ),
    ).toBeNull();
    expect(
      sanitizeSvgIcon(
        '<svg viewBox="0 0 24 24"><image href="https://example.com/x.png"/></svg>',
      ),
    ).toBeNull();
  });
});

describe("normalizeCliUsageReports", () => {
  const raw = [
    {
      id: "codex:acct-1",
      sourceId: "codex",
      sourceLabel: "Codex",
      icon: '\uFEFF<?xml version="1.0"?>\n<!-- logo -->\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24v24H0z"/></svg>',
      account: { label: "alice@example.com" },
      fetchedAt: "2026-12-21T05:04:32.419Z",
      report: {
        status: "available",
        planLabel: "plus",
        windows: [
          {
            id: "five_hour",
            label: "5-hour",
            shortLabel: "5h",
            summary: true,
            usedPct: 26,
            remainingPct: 74,
            resetsAt: "2026-12-21T10:04:32.000Z",
            durationSeconds: 18000,
            tone: "ok",
          },
          {
            id: "rolling",
            label: "Rolling",
            shortLabel: "",
            usedPct: 0.7,
            remainingPct: 99.3,
            resetsAt: null,
            tone: "warning",
          },
        ],
        balances: [
          { id: "credits", label: "Credits", remaining: 0, unit: "credits", tone: "danger" },
          { id: "cash", label: "Cash", used: 3, remaining: 7, limit: 10, unit: "usd" },
          {
            id: "custom",
            label: "Custom",
            remaining: 5,
            unit: "requests",
            formatted: "5 reqs",
          },
        ],
        details: [{ id: "extra_usage", label: "Extra usage", value: "Disabled" }],
      },
    },
    {
      id: "omp:acct-2",
      sourceId: "omp",
      sourceLabel: "Oh My Pi",
      icon: "<svg xmlns='http://www.w3.org/2000/svg'><path d='M0 0'/></svg>",
      account: {},
      fetchedAt: "2026-12-21T05:04:34.229Z",
      report: { status: "unavailable", problem: { kind: "rejected", status: 401 } },
    },
    {
      id: "broken:acct-3",
      sourceId: "broken",
      sourceLabel: "Broken",
      account: { label: "bob@example.com" },
      fetchedAt: "2026-12-21T05:04:34.229Z",
      report: {
        status: "error",
        error:
          "Upstream failed with Bearer sk-secret123456789 and https://relay.example/secret",
      },
    },
    {
      id: "no-report:acct-4",
      sourceId: "no-report",
      sourceLabel: "No Report",
      account: {},
      fetchedAt: "2026-12-21T05:04:34.229Z",
    },
  ];

  test("normalizes available entries, windows, balances, and details", () => {
    const entries = normalizeCliUsageReports(raw);
    expect(entries).toHaveLength(4);

    const codex = entries[0]!;
    expect(codex.id).toBe("codex:acct-1");
    expect(codex.sourceId).toBe("codex");
    expect(codex.sourceLabel).toBe("Codex");
    expect(codex.accountLabel).toBe("alice@example.com");
    expect(codex.planLabel).toBe("plus");
    expect(codex.status).toBe("available");
    expect(codex.errorMessage).toBeNull();
    expect(codex.fetchedAt).toBe("2026-12-21T05:04:32.419Z");
    expect(codex.iconSvg).not.toBeNull();
    expect(codex.iconSvg!.startsWith("<svg")).toBe(true);
    expect(codex.iconSvg).toContain('width="24"');
    expect(findSvgIconProblem(codex.iconSvg!)).toBeNull();

    expect(codex.windows).toHaveLength(2);
    expect(codex.windows[0]).toMatchObject({
      key: "codex:acct-1::five_hour",
      id: "five_hour",
      label: "5-hour",
      shortLabel: "5h",
      summary: true,
      usedPct: 26,
      remainingPct: 74,
      resetsAt: "2026-12-21T10:04:32.000Z",
      durationSeconds: 18000,
      runsOutAt: null,
      tone: "ok",
    });
    expect(codex.windows[1]).toMatchObject({
      key: "codex:acct-1::rolling",
      id: "rolling",
      label: "Rolling",
      shortLabel: "Rolling",
      summary: false,
      resetsAt: null,
      tone: "warning",
    });

    expect(codex.balances).toHaveLength(3);
    expect(codex.balances[0]).toMatchObject({
      id: "credits",
      label: "Credits",
      remaining: 0,
      unit: "credits",
      formatted: "0 credits",
    });
    expect(codex.balances[1]?.formatted).toBe("$7.00 / $10.00");
    expect(codex.balances[2]?.formatted).toBe("5 reqs");
    expect(codex.details).toEqual([
      { id: "extra_usage", label: "Extra usage", value: "Disabled" },
    ]);
  });

  test("normalizes unavailable and error entries with sanitized messages", () => {
    const entries = normalizeCliUsageReports(raw);
    const unavailable = entries[1]!;
    expect(unavailable.status).toBe("unavailable");
    expect(unavailable.errorMessage).toBe("Request rejected (401)");
    expect(unavailable.windows).toEqual([]);
    expect(unavailable.accountLabel).toBeNull();

    const errorEntry = entries[2]!;
    expect(errorEntry.status).toBe("error");
    expect(errorEntry.errorMessage).not.toBeNull();
    expect(errorEntry.errorMessage).not.toContain("sk-secret123456789");
    expect(errorEntry.errorMessage).not.toContain("relay.example");
    expect(errorEntry.errorMessage).toContain("<redacted>");

    const missingReport = entries[3]!;
    expect(missingReport.status).toBe("unavailable");
    expect(missingReport.errorMessage).toBe("No usage report available.");
  });

  test("uses report.message when present", () => {
    const entries = normalizeCliUsageReports([
      {
        id: "x:1",
        sourceId: "x",
        sourceLabel: "X",
        report: { status: "unavailable", message: "Login expired, please sign in." },
      },
    ]);
    expect(entries[0]?.errorMessage).toBe("Login expired, please sign in.");
  });

  test("accepts JSON text with extra log lines and rejects invalid input", () => {
    const text = `log: starting\n${JSON.stringify(raw.slice(0, 1))}\nlog: done`;
    const entries = normalizeCliUsageReports(text);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.id).toBe("codex:acct-1");

    expect(normalizeCliUsageReports("not json")).toEqual([]);
    expect(normalizeCliUsageReports(null)).toEqual([]);
    expect(normalizeCliUsageReports({})).toEqual([]);
    expect(normalizeCliUsageReports([null, "nope", 42])).toEqual([]);
  });
});

describe("sanitizeErrorMessage", () => {
  test("redacts tokens, URLs, and host flags", () => {
    const cleaned = sanitizeErrorMessage(
      "failed Bearer abc.def.ghi sk-abcdef123456 https://example.com/x --host relay.example:6767",
    );
    expect(cleaned).not.toContain("abc.def.ghi");
    expect(cleaned).not.toContain("sk-abcdef123456");
    expect(cleaned).not.toContain("example.com");
    expect(cleaned).not.toContain("relay.example");
    expect(cleaned).toContain("<redacted>");
  });

  test("returns fallback for empty input", () => {
    expect(sanitizeErrorMessage("", "fallback")).toBe("fallback");
    expect(sanitizeErrorMessage(null, "fallback")).toBe("fallback");
  });
});

describe("normalizeSdkProviderUsage", () => {
  test("maps provider usage results into normalized entries", () => {
    const entries = normalizeSdkProviderUsage({
      requestId: "req",
      fetchedAt: "2026-12-21T05:00:00.000Z",
      providers: [
        {
          providerId: "claude",
          displayName: "Claude",
          status: "available",
          planLabel: "Team",
          windows: [
            {
              id: "five_hour",
              label: "Session",
              shortLabel: "",
              summary: true,
              usedPct: 26,
              remainingPct: 74,
              durationSeconds: 18000,
              tone: "ok",
            },
          ],
          balances: [
            { id: "credits", label: "Credits", remaining: 2, limit: 10, unit: "credits" },
          ],
          details: [{ id: "extra", label: "Extra usage", value: "Disabled" }],
        },
        {
          providerId: "codex",
          displayName: "Codex",
          status: "error",
          planLabel: null,
          windows: [],
          error: "failed with Bearer secret-token",
        },
      ],
    });

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      id: "claude",
      sourceId: "claude",
      sourceLabel: "Claude",
      planLabel: "Team",
      status: "available",
      errorMessage: null,
      iconSvg: null,
      fetchedAt: "2026-12-21T05:00:00.000Z",
    });
    expect(entries[0]?.windows[0]).toMatchObject({
      key: "claude::five_hour",
      shortLabel: "Session",
      summary: true,
    });
    expect(entries[0]?.balances[0]?.formatted).toBe("2 / 10 credits");
    expect(entries[0]?.details[0]).toEqual({
      id: "extra",
      label: "Extra usage",
      value: "Disabled",
    });

    expect(entries[1]?.status).toBe("error");
    expect(entries[1]?.errorMessage).not.toContain("secret-token");
    expect(entries[1]?.errorMessage).toContain("<redacted>");
  });

  test("returns an empty list for invalid results", () => {
    expect(normalizeSdkProviderUsage(null)).toEqual([]);
    expect(normalizeSdkProviderUsage({ providers: "nope" })).toEqual([]);
  });
});

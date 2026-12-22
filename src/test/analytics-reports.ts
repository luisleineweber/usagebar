import type {
  AnalyticsData,
  AnalyticsGroup,
  AnalyticsKey,
  AnalyticsQuery,
  AnalyticsReport,
  AnalyticsSummary,
  QuotaCycle,
} from "../lib/usage-analytics"
import { shiftDay } from "../lib/usage-analytics"

/** Synthetic reports in the JSON shape of the Rust engine. For tests only. */
export const ANALYTICS_NOW = Date.parse("2026-12-22T15:30:00Z")
export const ANALYTICS_ZONE = "Europe/Berlin"

/** Berlin midnight. Summer time ended on 25 October 2026. */
const midnight = (day: string) =>
  Date.parse(`${day}T00:00:00${day <= "2026-10-25" ? "+02:00" : "+01:00"}`)

export function summary(tokens: number | null, extra: Partial<AnalyticsSummary> = {}) {
  const result: AnalyticsSummary = {
    costUsd: tokens === null ? null : tokens / 400_000,
    chargedCostUsd: null,
    requests: tokens === null ? null : Math.round(tokens / 21_000),
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    cacheCreationTokens: null,
    reasoningTokens: null,
    totalTokens: tokens,
    sessions: null,
    activeDays: null,
    includesLocal: false,
    crossesBoundary: false,
    ...extra,
  }
  return result
}

export const key = (value: string | null, owner: Partial<AnalyticsKey> = {}): AnalyticsKey => ({
  provider: null,
  instance: null,
  value,
  ...owner,
})

export function report(
  first: string,
  end: string | number,
  groups: AnalyticsGroup[],
  totals: AnalyticsSummary,
  overlappingLocalRows = 0
): AnalyticsReport {
  return {
    startMs: midnight(first),
    endMs: typeof end === "number" ? end : midnight(end),
    groups,
    totals,
    overlappingLocalRows,
  }
}

/** Weekdays are busy, most weekends have no record, one day is a known zero, one is unknown. */
function dayGroups(first: string, count: number): AnalyticsGroup[] {
  const groups: AnalyticsGroup[] = []
  for (let index = 0; index < count; index += 1) {
    const day = shiftDay(first, index)
    const serial = Date.parse(`${day}T00:00:00Z`) / 86_400_000
    const weekday = (serial + 3) % 7
    if (weekday === 6 || (weekday === 5 && serial % 2 === 0)) continue
    if (day === "2026-12-16") groups.push([key(day), summary(0)])
    else if (day === "2026-12-10") groups.push([key(day), summary(null, { requests: 41 })])
    else {
      const tokens = 1_400_000 + ((serial * 7919) % 97) * 61_000
      groups.push([key(day), summary(tokens, { activeDays: 1 })])
    }
  }
  return groups
}

const cycle = (day: string, used: number, extra: Partial<QuotaCycle> = {}): QuotaCycle => ({
  resetMs: midnight(day) + 9 * 3_600_000,
  format: { kind: "percent" },
  durationMs: 604_800_000,
  limit: 100,
  firstObservedExhaustedMs: used >= 100 ? midnight(day) - 31 * 3_600_000 : null,
  lastObservedMs: midnight(day) + 7 * 3_600_000,
  estimatedUnusedAtReset: Math.max(0, 100 - used),
  ...extra,
})

const rangeTotals = summary(97_310_000, {
  chargedCostUsd: 41.2,
  activeDays: 22,
  sessions: 64,
  includesLocal: true,
  crossesBoundary: true,
})
const range = (groups: AnalyticsGroup[]) =>
  report("2026-11-23", ANALYTICS_NOW, groups, rangeTotals, 12)

export const analyticsData: AnalyticsData = {
  timeZone: ANALYTICS_ZONE,
  generatedAtMs: ANALYTICS_NOW,
  providers: [
    { value: "claude", label: "Claude" },
    { value: "codex", label: "Codex" },
    { value: "cursor", label: "Cursor" },
  ],
  models: [
    { value: "claude-opus-5-6", label: "claude-opus-5-6" },
    { value: "gpt-5.2-codex", label: "gpt-5.2-codex" },
  ],
  projects: [
    { value: "usagebar", label: "usagebar" },
    { value: "internal-billing-service", label: "internal-billing-service" },
  ],
  accounts: [{ providerId: "codex", instanceId: "work", label: "Work account" }],
  byDay: range([[key(null), summary(1_840_000)], ...dayGroups("2026-11-23", 30)]),
  byProvider: range([
    [key(null, { provider: "claude" }), summary(61_200_000)],
    [key(null, { provider: "codex" }), summary(33_110_000, { chargedCostUsd: 0 })],
    [
      key(null, { provider: "cursor" }),
      summary(null, { costUsd: null, chargedCostUsd: 41.2, requests: 812 }),
    ],
  ]),
  byModel: range([
    [key("claude-opus-5-6"), summary(48_700_000)],
    [key("gpt-5.2-codex"), summary(33_110_000)],
    [key("claude-haiku-5-5"), summary(12_500_000)],
    [key(null), summary(3_000_000)],
  ]),
  byProject: range([
    [key("usagebar"), summary(52_000_000)],
    [key("internal-billing-service"), summary(21_300_000)],
    [key(null), summary(24_010_000)],
  ]),
  bySession: range(
    Array.from({ length: 64 }, (_, index): AnalyticsGroup => {
      const provider = index % 3 === 0 ? "codex" : "claude"
      return [
        key(index === 5 ? null : `${provider}-session-${String(index + 1).padStart(3, "0")}`, {
          provider,
          instance: provider === "codex" ? "work" : null,
        }),
        summary(Math.round(9_000_000 / (index + 1)), { sessions: 1, activeDays: (index % 3) + 1 }),
      ]
    })
  ),
  activity: report(
    "2026-09-24",
    ANALYTICS_NOW,
    dayGroups("2026-09-24", 90),
    summary(268_000_000),
    31
  ),
  comparisons: [
    {
      id: "week",
      label: "Week",
      currentLabel: "This week",
      previousLabel: "Last week",
      current: report("2026-12-21", ANALYTICS_NOW, dayGroups("2026-12-21", 2), summary(7_400_000)),
      previous: report(
        "2026-12-14",
        "2026-12-21",
        dayGroups("2026-12-14", 7),
        summary(21_900_000),
        3
      ),
    },
    {
      id: "month",
      label: "Month",
      currentLabel: "This month",
      previousLabel: "Last month",
      current: report(
        "2026-12-01",
        ANALYTICS_NOW,
        dayGroups("2026-12-01", 22),
        summary(73_000_000)
      ),
      previous: report(
        "2026-11-01",
        "2026-12-01",
        dayGroups("2026-11-01", 30),
        summary(96_000_000)
      ),
    },
    {
      id: "fullDays",
      label: "7 full days",
      currentLabel: "Last 7 full days",
      previousLabel: "7 days before",
      current: report("2026-12-15", "2026-12-22", dayGroups("2026-12-15", 7), summary(24_000_000)),
      previous: report(
        "2026-12-08",
        "2026-12-15",
        dayGroups("2026-12-08", 7),
        summary(20_000_000, { costUsd: null })
      ),
    },
  ],
  weeklyRecap: report(
    "2026-12-14",
    "2026-12-21",
    dayGroups("2026-12-14", 7),
    summary(21_900_000, { activeDays: 5, sessions: 17 }),
    3
  ),
  limits: [
    {
      providerId: "claude",
      instanceId: null,
      windowId: "weekly",
      label: "Claude, weekly",
      state: "ready",
      cycles: [
        cycle("2026-12-04", 100),
        cycle("2026-12-11", 62),
        cycle("2026-12-18", 100),
        cycle("2026-12-25", 38, {
          lastObservedMs: ANALYTICS_NOW - 600_000,
          estimatedUnusedAtReset: null,
        }),
      ],
    },
    {
      providerId: "codex",
      instanceId: "work",
      windowId: "weekly",
      label: "Codex (Work account), weekly",
      state: "ready",
      cycles: [],
    },
    {
      providerId: "cursor",
      instanceId: null,
      windowId: "monthly",
      label: "Cursor, monthly",
      state: "error",
      message: "inconsistent quota cycle",
    },
  ],
}

export const analyticsQuery: AnalyticsQuery = {
  period: { kind: "last30" },
  providerId: null,
  model: null,
  project: null,
}

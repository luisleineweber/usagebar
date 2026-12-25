// Synthetic subscriptions in the JSON shape of the Rust engine. For tests only.
// The prices are invented and describe no real offer.

import type {
  Amount,
  Evidence,
  KnownWindow,
  Plan,
  PriceEntry,
  ProviderAccount,
  Simulation,
  SubscriptionEntry,
  SubscriptionReport,
  SubscriptionsData,
} from "../lib/subscription-contract"

export const NOW = Date.parse("2026-06-22T10:00:00Z")
const START = Date.parse("2026-06-01T00:00:00Z")

export const amount = (amountMinor: number, currency = "USD"): Amount => ({
  amountMinor,
  value: amountMinor / 100,
  currency,
})

export const evidence: Evidence = {
  source: "manual",
  reference: null,
  observedAtMs: Date.parse("2026-06-01T09:00:00Z"),
}

export const priceEntry = (
  amountMinor: number,
  currency = "USD",
  unit: "month" | "year" = "month"
): PriceEntry => ({
  effectiveDate: "2026-01-01",
  charge: { state: "known", price: { amountMinor, currency }, cycle: { unit, count: 1 } },
  evidence,
})

export const windows: KnownWindow[] = [
  {
    providerId: "codex",
    windowId: "weekly",
    label: "Weekly",
    format: { kind: "count", suffix: "credits" },
    periodDurationMs: 604_800_000,
  },
  {
    providerId: "claude",
    windowId: "session",
    label: "Session",
    format: { kind: "percent" },
    periodDurationMs: 18_000_000,
  },
]

export const accounts: ProviderAccount[] = [
  { instance: { providerId: "codex" }, providerName: "Codex" },
  { instance: { providerId: "claude" }, providerName: "Claude" },
]

export const plans = {
  codexPro: {
    id: "codex-pro",
    providerId: "codex",
    name: "Pro",
    limits: [
      {
        windowId: "weekly",
        periodDurationMs: 604_800_000,
        value: { state: "known", limit: 1000, format: { kind: "count", suffix: "credits" } },
        evidence,
      },
    ],
  },
  codexPlus: { id: "codex-plus", providerId: "codex", name: "Plus", limits: [] },
  claudeMax: { id: "claude-max", providerId: "claude", name: "Max", limits: [] },
} satisfies Record<string, Plan>

export const report: SubscriptionReport = {
  subscriptionId: "sub-codex",
  plan: {
    instance: { providerId: "codex" },
    name: "Pro",
    monthlyPriceUsd: 30,
    provenance: { source: "manual", observedAtMs: evidence.observedAtMs, freshness: "fresh" },
  },
  startMs: START,
  endMs: NOW,
  price: { state: "known", entry: priceEntry(3000) },
  nextRenewal: {
    state: "known",
    value: { date: "2026-07-03", atMs: Date.parse("2026-07-03T00:00:00Z") },
  },
  monthlyCost: { state: "known", value: amount(3000) },
  annualizedCost: { state: "known", value: amount(36000) },
  periodCost: { state: "known", value: amount(2200) },
  activeDays: { state: "known", value: 14 },
  costPerActiveDay: { state: "estimated", value: amount(157) },
  costPerSession: { state: "estimated", value: amount(46) },
  apiEquivalentCost: { state: "estimated", value: amount(4210) },
  chargedCostUsd: { state: "unavailable", reason: "incompleteUsage" },
  apiEquivalentMultiplier: { state: "estimated", value: 1.91 },
  value: { state: "unknown" },
  activity: { state: "active" },
  windows: [
    {
      windowId: "weekly",
      utilization: {
        state: "estimated",
        value: {
          completedCycles: 3,
          exhaustedCycles: 1,
          possibleCycles: 4,
          exhaustionFrequency: 1 / 3,
          averageUtilization: 0.62,
          averageUnused: 0.38,
        },
      },
      cycles: [],
    },
  ],
  coverage: {
    subscribedDays: 22,
    coveredDays: 22,
    source: "provider",
    freshness: "fresh",
    includesLocal: false,
    crossesBoundary: false,
    overlappingLocalRows: 0,
    usageMayBeUnderstated: false,
  },
  confidence: "high",
  exchangeRates: [],
}

export const gapReport: SubscriptionReport = {
  ...report,
  coverage: { ...report.coverage, coveredDays: 12, usageMayBeUnderstated: true },
  confidence: "low",
}

export const inactiveReport: SubscriptionReport = {
  ...report,
  subscriptionId: "sub-claude",
  price: { state: "stale", entry: priceEntry(18000, "EUR", "year") },
  monthlyCost: { state: "known", value: amount(1500, "EUR") },
  annualizedCost: { state: "known", value: amount(18000, "EUR") },
  periodCost: { state: "known", value: amount(1100, "EUR") },
  activeDays: { state: "known", value: 0 },
  costPerActiveDay: { state: "unavailable", reason: "noActiveDays" },
  costPerSession: { state: "unavailable", reason: "noSessions" },
  apiEquivalentCost: { state: "estimated", value: amount(0) },
  apiEquivalentMultiplier: { state: "unavailable", reason: "noExchangeRate" },
  activity: { state: "inactive" },
  windows: [{ windowId: "session", utilization: missing(), cycles: [] }],
}

function missing() {
  return { state: "unavailable", reason: "missing" } as const
}

export const codexEntry: SubscriptionEntry = {
  subscription: {
    id: "sub-codex",
    instance: { providerId: "codex" },
    planId: "codex-pro",
    startDate: "2026-01-03",
    endDate: null,
    renewalDate: "2026-02-03",
    timeZone: "UTC",
  },
  providerName: "Codex",
  report: { state: "ready", report },
}

export const claudeEntry: SubscriptionEntry = {
  subscription: {
    ...codexEntry.subscription,
    id: "sub-claude",
    instance: { providerId: "claude" },
    planId: "claude-max",
  },
  providerName: "Claude",
  report: { state: "ready", report: inactiveReport },
}

export const ready: Extract<SubscriptionsData, { state: "ready" }> = {
  state: "ready",
  subscriptions: [codexEntry, claudeEntry],
  plans: [plans.codexPro, plans.codexPlus, plans.claudeMax],
  prices: {
    "codex-pro": [priceEntry(3000)],
    "codex-plus": [priceEntry(1000)],
    "claude-max": [priceEntry(18000, "EUR", "year")],
  },
}

export const simulation: Simulation = {
  subscriptionId: "sub-codex",
  alternativePlanId: "codex-plus",
  monthlyPriceDifference: { state: "known", value: amount(-2000) },
  impact: {
    state: "estimated",
    completedCycles: 3,
    limitViolations: 2,
    unresolvedCycles: 1,
    affectedDays: 5,
    coverage: 0.75,
    confidence: "low",
  },
  windows: [
    {
      windowId: "weekly",
      impact: {
        state: "estimated",
        completedCycles: 3,
        limitViolations: 2,
        unresolvedCycles: 1,
        affectedDays: 5,
        coverage: 0.75,
        confidence: "low",
      },
    },
  ],
  assumptions: [
    "usageStaysTheSame",
    "limitsAppliedRetroactively",
    "lastSampleBeforeResetIsLowerBound",
  ],
}

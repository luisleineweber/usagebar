// Mirrors the serde output of src-tauri/src/usage_storage/analytics/subscriptions.
// The input types at the end are the frontend side of commands that do not exist yet.

import type { DataProvenance, SubscriptionPlan, SubscriptionValue } from "./domain"
import type { ProgressFormat, ProviderInstanceRef } from "./plugin-types"

export type Source = DataProvenance["source"]
export type Freshness = DataProvenance["freshness"]
export type Confidence = "low" | "medium" | "high"

/** Why a metric has no value. None of these mean zero. */
export type Reason =
  | "missing"
  | "unknown"
  | "unsupported"
  | "stale"
  | "outsideSubscription"
  | "ended"
  | "mixedCurrencies"
  | "noExchangeRate"
  | "zeroPrice"
  | "noActiveDays"
  | "noSessions"
  | "incompleteUsage"
  | "insufficientCoverage"
  | "crossesBoundary"
  | "inconsistentEvidence"
  | "notComparable"

export type Metric<T> =
  | { state: "known"; value: T }
  | { state: "estimated"; value: T }
  | { state: "unavailable"; reason: Reason }

/** Exact amount in ISO 4217 minor units. */
export type Money = { amountMinor: number; currency: string }

/**
 * Calculated amount. `amountMinor` is rounded for display and `value` keeps sub-cent
 * precision in major units. Never add up either.
 */
export type Amount = Money & { value: number }

export type CycleUnit = "day" | "week" | "month" | "year"
export type BillingCycle = { unit: CycleUnit; count: number }

export type Charge =
  | { state: "known"; price: Money; cycle: BillingCycle }
  | { state: "unknown" }
  | { state: "unsupported" }

export type Evidence = { source: Source; reference: string | null; observedAtMs: number }
export type PriceEntry = { effectiveDate: string; charge: Charge; evidence: Evidence }

export type LimitValue =
  | { state: "known"; limit: number; format: ProgressFormat }
  | { state: "unlimited" }
  | { state: "unknown" }
  | { state: "unsupported" }

export type PlanLimit = {
  windowId: string
  periodDurationMs: number | null
  value: LimitValue
  evidence: Evidence
}

export type Plan = { id: string; providerId: string; name: string; limits: PlanLimit[] }

export type Subscription = {
  id: string
  instance: ProviderInstanceRef
  planId: string
  startDate: string
  /** First day without the subscription. */
  endDate: string | null
  renewalDate: string | null
  timeZone: string
}

export type ExchangeRate = {
  from: string
  to: string
  rate: string
  source: string
  asOfMs: number
}

export type Activity =
  | { state: "active" }
  | { state: "inactive" }
  | { state: "unknown"; reason: Reason }

export type PriceStatus =
  | { state: "known"; entry: PriceEntry }
  | { state: "stale"; entry: PriceEntry }
  | { state: "unknown"; entry: PriceEntry }
  | { state: "unsupported"; entry: PriceEntry }
  | { state: "missing" }

export type Renewal = { date: string; atMs: number }

export type CoverageReport = {
  subscribedDays: number
  coveredDays: number
  source: Source | null
  freshness: Freshness | null
  includesLocal: boolean
  crossesBoundary: boolean
  overlappingLocalRows: number
  /** Usage and API-equivalent value are lower bounds. Costs per unit are upper bounds. */
  usageMayBeUnderstated: boolean
}

export type Utilization = {
  completedCycles: number
  exhaustedCycles: number
  possibleCycles: number | null
  exhaustionFrequency: number
  averageUtilization: number
  averageUnused: number
}

export type QuotaCycle = {
  resetMs: number
  format: ProgressFormat
  durationMs: number | null
  limit: number
  firstObservedExhaustedMs: number | null
  lastObservedMs: number
  estimatedUnusedAtReset: number | null
}

export type WindowReport = {
  windowId: string
  utilization: Metric<Utilization>
  cycles: QuotaCycle[]
}

export type SubscriptionReport = {
  subscriptionId: string
  plan: SubscriptionPlan | null
  startMs: number
  endMs: number
  price: PriceStatus
  nextRenewal: Metric<Renewal>
  monthlyCost: Metric<Amount>
  annualizedCost: Metric<Amount>
  periodCost: Metric<Amount>
  activeDays: Metric<number>
  costPerActiveDay: Metric<Amount>
  costPerSession: Metric<Amount>
  /** Usage at API list prices. An estimate, not money saved. */
  apiEquivalentCost: Metric<Amount>
  chargedCostUsd: Metric<number>
  apiEquivalentMultiplier: Metric<number>
  value: SubscriptionValue
  activity: Activity
  windows: WindowReport[]
  coverage: CoverageReport
  confidence: Confidence
  exchangeRates: ExchangeRate[]
}

export type LimitImpact =
  | {
      state: "estimated"
      completedCycles: number
      limitViolations: number
      unresolvedCycles: number
      affectedDays: number
      coverage: number
      confidence: Confidence
    }
  | { state: "insufficientData"; completedCycles: number; possibleCycles: number }
  | { state: "unavailable"; reason: Reason }

export type Assumption =
  | "usageStaysTheSame"
  | "limitsAppliedRetroactively"
  | "lastSampleBeforeResetIsLowerBound"
  | "suppliedExchangeRate"

export type Simulation = {
  subscriptionId: string
  alternativePlanId: string
  /** Alternative minus current monthly price. */
  monthlyPriceDifference: Metric<Amount>
  impact: LimitImpact
  windows: { windowId: string; impact: LimitImpact }[]
  assumptions: Assumption[]
}

// Frontend inputs. The IPC adapter builds these from the engine results.

export type ReportResult =
  | { state: "ready"; report: SubscriptionReport }
  | { state: "unavailable"; reason: Reason }
  | { state: "error"; message: string }

export type SimulationResult =
  | { state: "ready"; simulation: Simulation }
  | { state: "unavailable"; reason: Reason }

export type SubscriptionEntry = {
  subscription: Subscription
  providerName: string
  /** Host-provided name of the account, when the provider has more than one. */
  accountLabel?: string
  report: ReportResult
}

export type SubscriptionsData =
  | { state: "loading" }
  | { state: "error"; message: string }
  | {
      state: "ready"
      subscriptions: SubscriptionEntry[]
      /** All plans, including alternatives without a subscription. */
      plans: Plan[]
      /** Price history by plan ID, in the order of `Store::prices`. */
      prices: Record<string, PriceEntry[]>
    }

export type ProviderAccount = {
  instance: ProviderInstanceRef
  providerName: string
  accountLabel?: string
}

/** A quota window that UsageBar has stored history for. */
export type KnownWindow = {
  providerId: string
  windowId: string
  label: string
  format: ProgressFormat
  periodDurationMs: number | null
}

/** The amount stays decimal text, so that only `Money::parse` converts it. */
export type ChargeInput =
  | { state: "known"; amount: string; currency: string; cycle: BillingCycle }
  | { state: "unknown" }
  | { state: "unsupported" }

export type PriceInput = { effectiveDate: string; charge: ChargeInput; evidence: Evidence }

/** Save in the order plan, price, subscription. */
export type SaveRequest =
  | { kind: "subscription"; plan: Plan; price: PriceInput | null; subscription: Subscription }
  | { kind: "plan"; plan: Plan; price: PriceInput | null }
  | { kind: "price"; planId: string; price: PriceInput }

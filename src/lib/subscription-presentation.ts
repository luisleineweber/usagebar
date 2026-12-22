// Turns engine results into text. Costs and usage are calculated in Rust. The only sum
// here adds recorded charges, which are exact integers of one currency and one cycle.

import type {
  Amount,
  BillingCycle,
  Charge,
  CoverageReport,
  Evidence,
  LimitImpact,
  Metric,
  Money,
  Plan,
  PriceEntry,
  Reason,
  SubscriptionEntry,
} from "./subscription-contract"

/** ISO 4217 minor unit digits, as in money.rs. Unlisted codes use two. */
export function minorDigits(currency: string): number {
  if (/^(BIF|CLP|DJF|GNF|ISK|JPY|KMF|KRW|PYG|RWF|UGX|UYI|VND|VUV|XAF|XOF|XPF)$/.test(currency))
    return 0
  if (/^(BHD|IQD|JOD|KWD|LYD|OMR|TND)$/.test(currency)) return 3
  if (/^(CLF|UYW)$/.test(currency)) return 4
  return 2
}

export function formatMoney({ amountMinor, currency }: Money): string {
  const digits = minorDigits(currency)
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(amountMinor / 10 ** digits)
}

/** A calculated amount. A tiny non-zero result must not read as zero. */
export function formatAmount({ amountMinor, value, currency }: Amount): string {
  if (amountMinor === 0 && value !== 0) {
    return `less than ${formatMoney({ amountMinor: 1, currency })}`
  }
  return formatMoney({ amountMinor, currency })
}

export function formatCycle({ unit, count }: BillingCycle): string {
  return count === 1 ? `every ${unit}` : `every ${count} ${unit}s`
}

export function formatCharge(charge: Charge): string {
  if (charge.state === "unknown") return "Price unknown"
  if (charge.state === "unsupported") return "No recurring price"
  const free = charge.price.amountMinor === 0 ? " (free)" : ""
  return `${formatMoney(charge.price)} ${formatCycle(charge.cycle)}${free}`
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`
}

/** Formats a calendar date without moving it into the display time zone. */
export function formatDate(isoDate: string): string {
  return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(
    new Date(`${isoDate}T00:00:00Z`)
  )
}

export function formatInstant(ms: number, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone }).format(ms)
}

/** The calendar date of an instant in a time zone, as YYYY-MM-DD. */
export function dateIn(ms: number, timeZone: string): string {
  // The Swedish locale writes dates in ISO order.
  return new Intl.DateTimeFormat("sv-SE", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone,
  }).format(ms)
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)
}

const REASON_TEXT = {
  missing: "No data recorded",
  unknown: "Marked as unknown",
  unsupported: "Not supported",
  stale: "The data is out of date",
  outsideSubscription: "The period is outside this subscription",
  ended: "The subscription ends, so there is no further renewal",
  mixedCurrencies: "Prices use different currencies and no exchange rate was supplied",
  noExchangeRate: "No exchange rate to US dollars was supplied",
  zeroPrice: "Not calculated for a price of zero",
  noActiveDays: "No day with recorded usage",
  noSessions: "No session recorded",
  incompleteUsage: "Usage records lack the numbers needed",
  insufficientCoverage: "Usage data does not cover the whole period",
  crossesBoundary: "Usage records cross the start or end of the period and cannot be split",
  inconsistentEvidence: "Stored quota readings contradict each other",
  notComparable: "The limits and the recorded history use different measures",
} satisfies Record<Reason, string>

export function reasonText(reason: Reason, specific?: Partial<Record<Reason, string>>): string {
  return specific?.[reason] ?? REASON_TEXT[reason]
}

/** Reasons that mean something narrower for a price. */
export const PRICE_REASONS = {
  missing: "No price entered for this period",
  unknown: "Price entered as unknown",
  unsupported: "No recurring price",
} satisfies Partial<Record<Reason, string>>

/**
 * How far the usage numbers of a report can be trusted. `floor` means that real usage is
 * the shown amount or more. A row from outside the period can also inflate usage, and
 * then neither direction holds.
 */
export type UsageBound = "exact" | "floor" | "uncertain"

export function usageBound(coverage: CoverageReport): UsageBound {
  if (coverage.crossesBoundary) return "uncertain"
  return coverage.usageMayBeUnderstated ? "floor" : "exact"
}

/** `usage` grows with more usage. A `perUnit` cost shrinks with more usage. */
export function bounded(text: string, bound: UsageBound, kind: "usage" | "perUnit"): string {
  if (bound === "exact") return text
  if (bound === "uncertain") return `about ${text}`
  // "at least less than $0.01" does not read, and says nothing.
  if (text.startsWith("less than")) return text
  return `${kind === "usage" ? "at least" : "at most"} ${text}`
}

export function coverageNote(coverage: CoverageReport): string | null {
  const bound = usageBound(coverage)
  if (bound === "exact") return null
  const days = `${coverage.coveredDays} of ${plural(coverage.subscribedDays, "day")} fully covered`
  const dropped =
    coverage.overlappingLocalRows > 0
      ? `, ${plural(coverage.overlappingLocalRows, "overlapping local record")} left out`
      : ""
  if (bound === "floor") {
    return `Usage data is incomplete (${days}${dropped}). Real usage and API-equivalent value are at least the amounts shown. Costs per day or session are at most the amounts shown.`
  }
  const outside = "Some records include usage from outside this period."
  return coverage.usageMayBeUnderstated
    ? `${outside} Usage data also has gaps (${days}${dropped}), so real amounts can be higher or lower than shown.`
    : `${outside} Real usage can be lower than shown, and costs per day or session higher.`
}

export function describeEvidence({ source, reference, observedAtMs }: Evidence): string {
  const who = {
    manual: "Entered by you",
    provider: "Reported by the provider",
    local: "Read on this device",
    derived: "Derived",
  }[source]
  return `${who} on ${formatInstant(observedAtMs)}${reference ? ` · ${reference}` : ""}`
}

/** The latest observation of the latest entry effective on that day. */
export function effectivePrice(prices: readonly PriceEntry[], day: string): PriceEntry | null {
  const effective = prices.filter((entry) => entry.effectiveDate <= day)
  return effective[effective.length - 1] ?? null
}

export function planOf(plans: readonly Plan[], entry: SubscriptionEntry): Plan {
  const plan = plans.find((candidate) => candidate.id === entry.subscription.planId)
  if (!plan) throw new Error(`Subscription ${entry.subscription.id} has no plan`)
  return plan
}

export function entryName(entry: SubscriptionEntry, plan: Plan): string {
  const account = entry.accountLabel ? ` (${entry.accountLabel})` : ""
  return `${entry.providerName} ${plan.name}${account}`
}

export function hasEnded(entry: SubscriptionEntry, nowMs: number): boolean {
  const { endDate, timeZone } = entry.subscription
  return endDate !== null && endDate <= dateIn(nowMs, timeZone)
}

export type RecurringTotals = {
  currencies: {
    currency: string
    charges: { cycle: BillingCycle; total: Money; count: number }[]
    stale: number
  }[]
  excluded: { id: string; name: string; why: string }[]
}

/**
 * Adds recorded charges per currency and billing cycle. It converts neither, because the
 * engine reports no portfolio total.
 */
export function recurringTotals(
  entries: readonly SubscriptionEntry[],
  plans: readonly Plan[],
  nowMs: number
): RecurringTotals {
  const currencies = new Map<string, RecurringTotals["currencies"][number]>()
  const excluded: RecurringTotals["excluded"] = []
  for (const entry of entries) {
    const id = entry.subscription.id
    const name = entryName(entry, planOf(plans, entry))
    const exclude = (why: string) => excluded.push({ id, name, why })
    const { report: result } = entry
    if (hasEnded(entry, nowMs)) {
      exclude("Ended")
    } else if (result.state === "error") {
      exclude("The report could not be loaded")
    } else if (result.state === "unavailable") {
      exclude(reasonText(result.reason))
    } else {
      const { price, nextRenewal } = result.report
      if (nextRenewal.state === "unavailable" && nextRenewal.reason === "ended") {
        exclude("No further renewal")
      } else if (price.state === "missing") {
        exclude(PRICE_REASONS.missing)
      } else if (price.entry.charge.state !== "known") {
        exclude(formatCharge(price.entry.charge))
      } else {
        const { price: money, cycle } = price.entry.charge
        const group = currencies.get(money.currency) ?? {
          currency: money.currency,
          charges: [],
          stale: 0,
        }
        currencies.set(money.currency, group)
        if (price.state === "stale") group.stale += 1
        const same = group.charges.find(
          (charge) => charge.cycle.unit === cycle.unit && charge.cycle.count === cycle.count
        )
        if (same) {
          same.total.amountMinor += money.amountMinor
          same.count += 1
        } else {
          group.charges.push({ cycle, total: { ...money }, count: 1 })
        }
      }
    }
  }
  return {
    currencies: [...currencies.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
    excluded,
  }
}

/** Text for a metric, with the reason when there is no value. */
export function metricText<T>(
  metric: Metric<T>,
  format: (value: T) => string,
  specific?: Partial<Record<Reason, string>>
): string {
  return metric.state === "unavailable" ? reasonText(metric.reason, specific) : format(metric.value)
}

export function describeDifference(difference: Metric<Amount>): string {
  if (difference.state === "unavailable") {
    return reasonText(difference.reason, {
      missing: "A plan has no price entered",
      unknown: "A plan price is unknown",
      unsupported: "A plan has no recurring price",
      stale: "A plan price is out of date. Confirm it to compare prices.",
    })
  }
  const { amountMinor, value, currency } = difference.value
  if (value === 0) return "Same monthly price"
  const size = formatAmount({
    amountMinor: Math.abs(amountMinor),
    value: Math.abs(value),
    currency,
  })
  return `${size} ${value < 0 ? "less" : "more"} per month than the current plan`
}

export type ImpactSummary = {
  tone: "neutral" | "success" | "warning"
  title: string
  details: string[]
}

export function describeImpact(impact: LimitImpact): ImpactSummary {
  if (impact.state === "unavailable") {
    return {
      tone: "neutral",
      title: "Cannot be compared",
      details: [
        reasonText(impact.reason, {
          missing: "A limit or quota history is missing",
          unknown: "A limit of the other plan is unknown",
          unsupported: "A limit of the other plan is not supported",
          stale: "A limit of the other plan is out of date",
          notComparable:
            "Percentage limits never compare, because 100% means a different amount on each plan. Units and window length must also match the recorded history.",
        }),
      ],
    }
  }
  if (impact.state === "insufficientData") {
    return {
      tone: "neutral",
      title: "Not enough history",
      details: [
        `${impact.completedCycles} of ${plural(impact.possibleCycles, "possible quota cycle")} completed with readings. A comparison needs at least 3 and half of the possible ones.`,
      ],
    }
  }
  const { completedCycles, limitViolations, unresolvedCycles, affectedDays } = impact
  const basis = `Based on ${plural(completedCycles, "completed quota cycle")}, ${Math.round(impact.coverage * 100)}% of the possible ones.`
  const unresolved =
    unresolvedCycles > 0
      ? [
          `${plural(unresolvedCycles, "cycle")} used up the current limit before reaching the other one. How much more you would have used is unknown.`,
        ]
      : []
  if (limitViolations > 0) {
    return {
      tone: "warning",
      title: `The other plan's limit would have been reached ${plural(limitViolations, "time")}`,
      details: [`${plural(affectedDays, "day")} affected.`, ...unresolved, basis],
    }
  }
  if (unresolvedCycles > 0) {
    return {
      tone: "neutral",
      title: "Unclear whether recorded usage fits",
      details: [...unresolved, basis],
    }
  }
  return {
    tone: "success",
    title: "No recorded reading reached the other plan's limits",
    details: [basis, "Usage after the last reading before a reset is not counted."],
  }
}

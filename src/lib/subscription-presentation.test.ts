import { describe, expect, it } from "vitest"

import {
  claudeEntry,
  codexEntry,
  NOW,
  plans,
  priceEntry,
  report,
} from "@/test/subscription-reports"
import type { Reason, SubscriptionEntry, SubscriptionReport } from "./subscription-contract"
import { amountError, buildSaveRequest, initialValues } from "./subscription-form"
import {
  bounded,
  coverageNote,
  dateIn,
  describeDifference,
  describeImpact,
  formatAmount,
  formatMoney,
  reasonText,
  recurringTotals,
  usageBound,
} from "./subscription-presentation"

const allPlans = [plans.codexPro, plans.claudeMax]
const withReport = (patch: Partial<SubscriptionReport>, id = "sub-codex"): SubscriptionEntry => ({
  ...codexEntry,
  subscription: { ...codexEntry.subscription, id },
  report: { state: "ready", report: { ...report, ...patch } },
})

describe("money text", () => {
  it("uses the minor unit digits of the engine", () => {
    expect(formatMoney({ amountMinor: 1999, currency: "USD" })).toBe("$19.99")
    expect(formatMoney({ amountMinor: 1999, currency: "JPY" })).toBe("¥1,999")
    expect(formatMoney({ amountMinor: 1999, currency: "BHD" })).toContain("1.999")
  })

  it("does not show a tiny amount as zero", () => {
    expect(formatAmount({ amountMinor: 0, value: 0.002, currency: "USD" })).toBe("less than $0.01")
    expect(formatAmount({ amountMinor: 0, value: 0, currency: "USD" })).toBe("$0.00")
  })
})

describe("reasons", () => {
  const reasons: Reason[] = [
    "missing",
    "unknown",
    "unsupported",
    "stale",
    "outsideSubscription",
    "ended",
    "mixedCurrencies",
    "noExchangeRate",
    "zeroPrice",
    "noActiveDays",
    "noSessions",
    "incompleteUsage",
    "insufficientCoverage",
    "crossesBoundary",
    "inconsistentEvidence",
    "notComparable",
  ]

  it("gives every reason its own text", () => {
    expect(new Set(reasons.map((reason) => reasonText(reason))).size).toBe(reasons.length)
  })
})

describe("usage bounds", () => {
  const coverage = report.coverage

  it("treats understated usage as a floor and its unit costs as a ceiling", () => {
    const gaps = { ...coverage, coveredDays: 0, usageMayBeUnderstated: true }
    expect(usageBound(gaps)).toBe("floor")
    expect(bounded("$5.00", "floor", "usage")).toBe("at least $5.00")
    expect(bounded("$5.00", "floor", "perUnit")).toBe("at most $5.00")
    expect(coverageNote(gaps)).toContain("0 of 22 days fully covered")
  })

  it("claims no direction when a record from outside the period adds usage", () => {
    const crossing = { ...coverage, crossesBoundary: true, usageMayBeUnderstated: true }
    expect(usageBound(crossing)).toBe("uncertain")
    expect(bounded("$5.00", "uncertain", "usage")).toBe("about $5.00")
    expect(coverageNote(crossing)).toContain("higher or lower")
  })

  it("says nothing when coverage is complete", () => {
    expect(coverageNote(coverage)).toBeNull()
    expect(bounded("$5.00", "exact", "usage")).toBe("$5.00")
    expect(bounded("less than $0.01", "uncertain", "usage")).toBe("less than $0.01")
  })
})

describe("recurring totals", () => {
  it("keeps currencies and billing cycles apart", () => {
    const totals = recurringTotals([codexEntry, claudeEntry], allPlans, NOW)
    expect(totals.currencies.map((group) => [group.currency, group.charges, group.stale])).toEqual([
      [
        "EUR",
        [
          {
            cycle: { unit: "year", count: 1 },
            total: { amountMinor: 18000, currency: "EUR" },
            count: 1,
          },
        ],
        1,
      ],
      [
        "USD",
        [
          {
            cycle: { unit: "month", count: 1 },
            total: { amountMinor: 3000, currency: "USD" },
            count: 1,
          },
        ],
        0,
      ],
    ])
  })

  it("adds the exact recorded charges and leaves the price entries unchanged", () => {
    const entry = priceEntry(1999)
    const price = { state: "known" as const, entry }
    const totals = recurringTotals(
      [withReport({ price }, "a"), withReport({ price }, "b")],
      allPlans,
      NOW
    )
    expect(totals.currencies[0].charges[0].total.amountMinor).toBe(3998)
    expect(entry.charge).toMatchObject({ price: { amountMinor: 1999 } })
  })

  it("names every subscription it leaves out", () => {
    const totals = recurringTotals(
      [
        withReport({ price: { state: "missing" } }, "missing"),
        withReport({ nextRenewal: { state: "unavailable", reason: "ended" } }, "cancelled"),
        {
          ...codexEntry,
          subscription: { ...codexEntry.subscription, id: "over", endDate: "2026-06-22" },
        },
        { ...codexEntry, report: { state: "error", message: "locked" } },
        { ...codexEntry, report: { state: "unavailable", reason: "outsideSubscription" } },
      ],
      allPlans,
      NOW
    )
    expect(totals.currencies).toEqual([])
    expect(totals.excluded.map((item) => item.why)).toEqual([
      "No price entered for this period",
      "No further renewal",
      "Ended",
      "The report could not be loaded",
      "The period is outside this subscription",
    ])
  })

  it("reads today in the subscription time zone", () => {
    const lateUtc = Date.parse("2026-06-22T23:30:00Z")
    expect(dateIn(lateUtc, "Europe/Berlin")).toBe("2026-06-23")
    expect(dateIn(lateUtc, "UTC")).toBe("2026-06-22")
  })
})

describe("plan comparison text", () => {
  it("states a price difference without calling it savings", () => {
    const lower = describeDifference({
      state: "known",
      value: { amountMinor: -2000, value: -20, currency: "USD" },
    })
    expect(lower).toBe("$20.00 less per month than the current plan")
    expect(lower).not.toMatch(/sav/i)
    expect(describeDifference({ state: "unavailable", reason: "stale" })).toContain("out of date")
  })

  it("does not claim a fit while some cycles are unresolved", () => {
    const impact = describeImpact({
      state: "estimated",
      completedCycles: 4,
      limitViolations: 0,
      unresolvedCycles: 1,
      affectedDays: 0,
      coverage: 1,
      confidence: "low",
    })
    expect(impact.tone).toBe("neutral")
    expect(impact.title).toBe("Unclear whether recorded usage fits")
  })

  it("explains why percentage limits do not compare", () => {
    expect(describeImpact({ state: "unavailable", reason: "notComparable" }).details[0]).toContain(
      "Percentage limits never compare"
    )
  })
})

describe("amount validation", () => {
  it.each([
    ["19.99", "USD"],
    [" 19.99 ", "USD"],
    ["0", "USD"],
    ["19.990", "USD"],
    ["100.0", "JPY"],
    ["1.234", "BHD"],
  ])("accepts %j %s, as Money::parse does", (amount, currency) => {
    expect(amountError(amount, currency)).toBeNull()
  })

  it.each([
    ["", "USD"],
    ["-1", "USD"],
    ["+1", "USD"],
    ["1,000", "USD"],
    ["12,50", "EUR"],
    [".5", "USD"],
    ["5.", "USD"],
    ["1e3", "USD"],
    ["19.999", "USD"],
    ["1.5", "JPY"],
    ["90071992547409.92", "USD"],
  ])("rejects %j %s", (amount, currency) => {
    expect(amountError(amount, currency)).not.toBeNull()
  })
})

describe("save requests", () => {
  const ids = { plan: "new-plan", subscription: "new-subscription" }
  const context = { accounts: [], windows: [], ids, nowMs: NOW }

  it("keeps the evidence of an untouched limit and dates a changed one", () => {
    const target = { kind: "editPlan" as const, plan: plans.codexPro }
    const values = initialValues(target, "UTC")
    const untouched = buildSaveRequest({ ...context, target, values })
    expect(untouched).toMatchObject({
      ok: true,
      request: { kind: "plan", price: null, plan: { limits: plans.codexPro.limits } },
    })

    const changed = buildSaveRequest({
      ...context,
      target,
      values: { ...values, limits: [{ windowId: "weekly", state: "known", limit: "2000" }] },
    })
    expect(changed).toMatchObject({
      ok: true,
      request: { plan: { limits: [{ value: { limit: 2000 }, evidence: { observedAtMs: NOW } }] } },
    })
  })

  it("takes a limit's unit from the window of the same provider", () => {
    const target = { kind: "editPlan" as const, plan: plans.codexPlus }
    const window = { windowId: "weekly", label: "Weekly", periodDurationMs: 604_800_000 }
    const built = buildSaveRequest({
      ...context,
      target,
      windows: [
        { ...window, providerId: "claude", format: { kind: "percent" } },
        { ...window, providerId: "codex", format: { kind: "dollars" } },
      ],
      values: {
        ...initialValues(target, "UTC"),
        limits: [{ windowId: "weekly", state: "known", limit: "50" }],
      },
    })
    expect(built).toMatchObject({
      ok: true,
      request: { plan: { limits: [{ value: { format: { kind: "dollars" } } }] } },
    })
  })

  it("adds a price change without touching the plan", () => {
    const target = { kind: "priceChange" as const, plan: plans.codexPro }
    const built = buildSaveRequest({
      ...context,
      target,
      values: {
        ...initialValues(target, "UTC"),
        chargeState: "unsupported",
        effectiveDate: "2026-07-01",
      },
    })
    expect(built).toEqual({
      ok: true,
      request: {
        kind: "price",
        planId: "codex-pro",
        price: {
          effectiveDate: "2026-07-01",
          charge: { state: "unsupported" },
          evidence: { source: "manual", reference: null, observedAtMs: NOW },
        },
      },
    })
  })

  it("rejects an end date on or before the start, and unreal dates and zones", () => {
    const target = {
      kind: "editSubscription" as const,
      plan: plans.codexPro,
      subscription: codexEntry.subscription,
    }
    const built = buildSaveRequest({
      ...context,
      target,
      values: {
        ...initialValues(target, "UTC"),
        endDate: "2026-01-03",
        renewalDate: "2026-02-30",
        timeZone: "Mars/Olympus",
      },
    })
    expect(built).toMatchObject({
      ok: false,
      errors: {
        endDate: "The end date must be after the start date.",
        renewalDate: "Enter a valid date.",
        timeZone: expect.any(String),
      },
    })
  })
})

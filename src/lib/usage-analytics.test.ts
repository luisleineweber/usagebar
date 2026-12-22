import { describe, expect, it } from "vitest"

import {
  axisTicks,
  dayPoints,
  describeValue,
  formatCompactMetric,
  formatDay,
  formatMetric,
  formatQuotaValue,
  formatRange,
  isRunning,
  periodChange,
  reportDays,
  sortByMetric,
  unassignedSummary,
} from "@/lib/usage-analytics"
import {
  ANALYTICS_NOW,
  ANALYTICS_ZONE,
  analyticsData,
  key,
  report,
  summary,
} from "@/test/analytics-reports"
import "@/test/pin-locale"

describe("report days", () => {
  it("lists every local date once across a clock change", () => {
    const days = reportDays(analyticsData.activity, ANALYTICS_ZONE)
    expect(days).toHaveLength(90)
    expect(new Set(days).size).toBe(90)
    expect(days[0]).toBe("2026-09-24")
    expect(days.at(-1)).toBe("2026-12-22")
  })

  it("treats the end as exclusive", () => {
    const week = report("2026-12-14", "2026-12-21", [], summary(null))
    expect(reportDays(week, ANALYTICS_ZONE)).toHaveLength(7)
    expect(formatRange(week, ANALYTICS_ZONE)).toBe("Mon, Dec 14, 2026 – Sun, Dec 20, 2026")
    expect(reportDays({ startMs: 5, endMs: 5 }, "UTC")).toEqual([])
    expect(formatRange({ startMs: 5, endMs: 5 }, "UTC")).toBe("Empty range")
  })

  it("keeps zero, unknown and missing days apart", () => {
    const points = dayPoints(
      report(
        "2026-12-14",
        "2026-12-17",
        [
          [key("2026-12-14"), summary(0)],
          [key("2026-12-15"), summary(null)],
        ],
        summary(null)
      ),
      ANALYTICS_ZONE,
      "totalTokens"
    )
    expect(points.map((point) => point.value)).toEqual([
      { state: "known", value: 0 },
      { state: "unknown" },
      { state: "missing" },
    ])
    expect(points.map((point) => describeValue(point.value, "totalTokens"))).toEqual([
      "0 tokens",
      "Unknown",
      "No record",
    ])
    expect(describeValue({ state: "upcoming" }, "totalTokens")).toBe("Not yet")
  })

  it("returns the group that no day can claim", () => {
    expect(unassignedSummary(analyticsData.byDay)?.totalTokens).toBe(1_840_000)
    expect(unassignedSummary(analyticsData.activity)).toBeNull()
  })
})

describe("formatting", () => {
  it("uses month names and never rounds a small cost to zero", () => {
    expect(formatDay("2026-12-07")).toBe("Mon, Dec 7, 2026")
    expect(formatMetric(0.004, "costUsd")).toBe("<$0.01")
    expect(formatMetric(0, "costUsd")).toBe("$0.00")
    expect(formatMetric(null, "costUsd")).toBeNull()
    expect(formatMetric(1234567, "totalTokens")).toBe("1,234,567")
  })

  it("formats axis and quota values with their unit", () => {
    expect(formatCompactMetric(2_500_000, "totalTokens")).toBe("2.5M")
    expect(formatCompactMetric(5, "costUsd")).toBe("$5")
    expect(formatCompactMetric(2.5, "costUsd")).toBe("$2.50")
    expect(formatQuotaValue(38, { kind: "percent" })).toBe("38%")
    expect(formatQuotaValue(3, { kind: "dollars" })).toBe("$3.00")
    expect(formatQuotaValue(3, { kind: "count", suffix: "requests" })).toBe("3 requests")
  })
})

describe("axisTicks", () => {
  it.each([
    [0, true, [0]],
    [3, true, [0, 1, 2, 3]],
    [7_300_000, true, [0, 2_000_000, 4_000_000, 6_000_000, 8_000_000]],
    [10, false, [0, 2.5, 5, 7.5, 10]],
  ])("covers %s from zero", (max, integers, expected) => {
    expect(axisTicks(max, integers)).toEqual(expected)
  })
})

it("sorts unknown values last", () => {
  const sorted = sortByMetric(
    [
      [key("unknown"), summary(null)],
      [key("zero"), summary(0)],
      [key("high"), summary(9)],
    ],
    "totalTokens"
  )
  expect(sorted.map(([group]) => group.value)).toEqual(["high", "zero", "unknown"])
})

describe("periodChange", () => {
  const [week, , fullDays] = analyticsData.comparisons

  it("compares only complete periods with known values", () => {
    expect(isRunning(week.current, ANALYTICS_NOW)).toBe(true)
    expect(periodChange(week, "totalTokens", ANALYTICS_NOW)).toBeNull()
    expect(periodChange(fullDays, "totalTokens", ANALYTICS_NOW)).toBeCloseTo(20)
    expect(periodChange(fullDays, "costUsd", ANALYTICS_NOW)).toBeNull()
  })

  it("has no percentage for a zero base", () => {
    const previous = { ...fullDays.previous, totals: summary(0) }
    expect(periodChange({ ...fullDays, previous }, "totalTokens", ANALYTICS_NOW)).toBeNull()
  })
})

import type { ProgressFormat } from "@/lib/plugin-types"
import {
  datePartsInTimeZone,
  isoWeekdayIndex,
  shiftCalendarDate,
  type CalendarDate,
  type UsageHistoryTotals,
} from "@/lib/usage-history"

/**
 * JSON contract of the Rust analytics engine (`usage_storage::analytics`), plus the pure
 * presentation helpers for it. Rust owns every total. Nothing here adds, prorates or fills in
 * usage.
 */

export type AnalyticsKey = {
  provider: string | null
  instance: string | null
  /** Null means the usage cannot be assigned to one group. It does not mean zero. */
  value: string | null
}

/** A null metric is unknown or incomplete. A known zero stays 0. */
export type AnalyticsSummary = UsageHistoryTotals & {
  sessions: number | null
  activeDays: number | null
  includesLocal: boolean
  /** A row reached past the range edge and was counted whole. */
  crossesBoundary: boolean
}

export type AnalyticsGroup = [AnalyticsKey, AnalyticsSummary]

export type AnalyticsReport = {
  startMs: number
  /** Exclusive. */
  endMs: number
  totals: AnalyticsSummary
  groups: AnalyticsGroup[]
  /** Local rows suppressed because provider rows overlap them. Totals may then be too low. */
  overlappingLocalRows: number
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

/** Mirrors the Rust `Period`. Custom dates are inclusive local dates, `YYYY-MM-DD`. */
export type AnalyticsPeriod =
  | { kind: "last7" | "last30" | "last90" }
  | { kind: "custom"; first: string; last: string }

export type AnalyticsQuery = {
  period: AnalyticsPeriod
  providerId: string | null
  model: string | null
  project: string | null
}

export type AnalyticsComparison = {
  id: string
  /** Short choice label, for example "Week". */
  label: string
  currentLabel: string
  previousLabel: string
  /** Both reports are grouped by day. */
  current: AnalyticsReport
  previous: AnalyticsReport
}

/** One stable window of one provider instance. A failed query stays visible as an error. */
export type AnalyticsLimitWindow = {
  providerId: string
  instanceId: string | null
  windowId: string
  label: string
} & ({ state: "ready"; cycles: QuotaCycle[] } | { state: "error"; message: string })

export type AnalyticsOption = { value: string; label: string }

export type AnalyticsAccount = { providerId: string; instanceId: string; label: string }

/** Everything the view needs for one query. All reports use the same time zone and filters. */
export type AnalyticsData = {
  /** IANA zone that the engine used for its local days. */
  timeZone: string
  /** The `now_ms` passed to the engine. */
  generatedAtMs: number
  /** Unfiltered choices, so that a filter can be changed without clearing it first. */
  providers: AnalyticsOption[]
  models: AnalyticsOption[]
  projects: AnalyticsOption[]
  accounts: AnalyticsAccount[]
  /** Selected range, one report per grouping. */
  byDay: AnalyticsReport
  byProvider: AnalyticsReport
  byModel: AnalyticsReport
  byProject: AnalyticsReport
  bySession: AnalyticsReport
  /** Last 90 days by day, independent of the selected range. */
  activity: AnalyticsReport
  comparisons: AnalyticsComparison[]
  weeklyRecap: AnalyticsReport
  limits: AnalyticsLimitWindow[]
}

export type AnalyticsMetric = "totalTokens" | "costUsd" | "chargedCostUsd" | "requests"

export const ANALYTICS_METRICS: readonly {
  value: AnalyticsMetric
  label: string
  noun: string
}[] = [
  { value: "totalTokens", label: "Tokens", noun: "tokens" },
  { value: "costUsd", label: "Est. API cost", noun: "estimated API cost" },
  { value: "chargedCostUsd", label: "Charged", noun: "reported charges" },
  { value: "requests", label: "Requests", noun: "requests" },
]

export function metricInfo(metric: AnalyticsMetric) {
  return ANALYTICS_METRICS.find((option) => option.value === metric) ?? ANALYTICS_METRICS[0]
}

const isCost = (metric: AnalyticsMetric) => metric === "costUsd" || metric === "chargedCostUsd"

/** Exact value, or null when the value is unknown. */
export function formatMetric(value: number | null, metric: AnalyticsMetric): string | null {
  if (value === null) return null
  if (!isCost(metric)) return new Intl.NumberFormat().format(value)
  const money = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" })
  return value > 0 && value < 0.01 ? `<${money.format(0.01)}` : money.format(value)
}

export function formatCompactMetric(value: number, metric: AnalyticsMetric): string {
  const options: Intl.NumberFormatOptions = isCost(metric)
    ? { style: "currency", currency: "USD" }
    : {}
  if (value >= 1000) {
    options.notation = "compact"
    options.minimumFractionDigits = 0
    options.maximumFractionDigits = 1
  } else if (isCost(metric) && Number.isInteger(value)) {
    options.maximumFractionDigits = 0
  } else {
    options.maximumFractionDigits = 2
  }
  return new Intl.NumberFormat(undefined, options).format(value)
}

export function formatQuotaValue(value: number, format: ProgressFormat): string {
  if (format.kind === "dollars") {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(value)
  }
  const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value)
  return format.kind === "percent" ? `${number}%` : `${number} ${format.suffix}`
}

function parseDay(day: string): CalendarDate {
  const [year, month, date] = day.split("-").map(Number)
  return { year, month, day: date }
}

function toDay({ year, month, day }: CalendarDate): string {
  return [
    String(year).padStart(4, "0"),
    String(month).padStart(2, "0"),
    String(day).padStart(2, "0"),
  ].join("-")
}

export function shiftDay(day: string, days: number): string {
  return toDay(shiftCalendarDate(parseDay(day), days))
}

/** Monday = 0, Sunday = 6. */
export function weekdayIndex(day: string): number {
  return isoWeekdayIndex(parseDay(day))
}

export function dayInZone(timestampMs: number, timeZone: string): string {
  return toDay(datePartsInTimeZone(timestampMs, timeZone))
}

/** Every local date in the half-open range, including dates without a record. */
export function reportDays(
  report: Pick<AnalyticsReport, "startMs" | "endMs">,
  timeZone: string
): string[] {
  if (report.endMs <= report.startMs) return []
  const last = dayInZone(report.endMs - 1, timeZone)
  const days: string[] = []
  for (let day = dayInZone(report.startMs, timeZone); day <= last; day = shiftDay(day, 1)) {
    days.push(day)
  }
  return days
}

function formatCalendarDay(day: string, options: Intl.DateTimeFormatOptions): string {
  const { year, month, day: date } = parseDay(day)
  return new Intl.DateTimeFormat(undefined, { ...options, timeZone: "UTC" }).format(
    new Date(Date.UTC(year, month - 1, date))
  )
}

/** Month as a word and a full year, so 7/12 can never be read two ways. */
export function formatDay(day: string): string {
  return formatCalendarDay(day, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  })
}

export function formatShortDay(day: string): string {
  return formatCalendarDay(day, { day: "numeric", month: "short" })
}

export function formatWeekday(day: string): string {
  return formatCalendarDay(day, { weekday: "short" })
}

export function formatMonth(day: string): string {
  return formatCalendarDay(day, { month: "short" })
}

export function formatRange(
  report: Pick<AnalyticsReport, "startMs" | "endMs">,
  timeZone: string
): string {
  const days = reportDays(report, timeZone)
  if (days.length === 0) return "Empty range"
  if (days.length === 1) return formatDay(days[0])
  return `${formatDay(days[0])} – ${formatDay(days[days.length - 1])}`
}

export function formatInstant(timestampMs: number, timeZone: string): string {
  return new Intl.DateTimeFormat(undefined, {
    timeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(timestampMs)
}

/** `missing` has no record, `unknown` has a record without this metric. Neither is zero. */
export type ChartValue =
  | { state: "known"; value: number }
  | { state: "unknown" | "missing" | "upcoming" }

export type DayPoint = { day: string; value: ChartValue; summary: AnalyticsSummary | null }

export function dayPoints(
  report: AnalyticsReport,
  timeZone: string,
  metric: AnalyticsMetric
): DayPoint[] {
  const byDay = new Map(report.groups.map(([key, summary]) => [key.value, summary]))
  return reportDays(report, timeZone).map((day) => {
    const summary = byDay.get(day) ?? null
    if (!summary) return { day, summary, value: { state: "missing" } }
    const value = summary[metric]
    return {
      day,
      summary,
      value: value === null ? { state: "unknown" } : { state: "known", value },
    }
  })
}

export function describeValue(value: ChartValue, metric: AnalyticsMetric): string {
  switch (value.state) {
    case "known":
      return `${formatMetric(value.value, metric)}${isCost(metric) ? "" : ` ${metricInfo(metric).noun}`}`
    case "unknown":
      return "Unknown"
    case "missing":
      return "No record"
    case "upcoming":
      return "Not yet"
  }
}

export function unassignedSummary(report: AnalyticsReport): AnalyticsSummary | null {
  return report.groups.find(([key]) => key.value === null)?.[1] ?? null
}

/** Highest known value first, then unknown values. */
export function sortByMetric(
  groups: readonly AnalyticsGroup[],
  metric: AnalyticsMetric
): AnalyticsGroup[] {
  return [...groups].sort(([, left], [, right]) => {
    const a = left[metric]
    const b = right[metric]
    if (a === null) return b === null ? 0 : 1
    if (b === null) return -1
    return b - a
  })
}

/** Round axis ticks that start at zero and cover the largest value. */
export function axisTicks(max: number, integers: boolean): number[] {
  if (max <= 0) return [0]
  const raw = max / 4
  const magnitude = 10 ** Math.floor(Math.log10(raw))
  const factor = [1, 2, 2.5, 5, 10].find((candidate) => candidate * magnitude >= raw) ?? 10
  const step = integers ? Math.max(1, Math.ceil(factor * magnitude)) : factor * magnitude
  const count = Math.ceil(max / step - 1e-9)
  return Array.from({ length: count + 1 }, (_, index) => index * step)
}

/**
 * Percentage change between two complete periods. Null when one is still running, a value is
 * unknown, or the base is zero.
 */
export function periodChange(
  comparison: Pick<AnalyticsComparison, "current" | "previous">,
  metric: AnalyticsMetric,
  generatedAtMs: number
): number | null {
  const { current, previous } = comparison
  const now = current.totals[metric]
  const before = previous.totals[metric]
  if (isRunning(current, generatedAtMs) || now === null || before === null || before === 0) {
    return null
  }
  return ((now - before) / before) * 100
}

/** The engine ends a current period at `now_ms`. A completed one ends at an earlier midnight. */
export function isRunning(report: AnalyticsReport, generatedAtMs: number): boolean {
  return report.endMs >= generatedAtMs
}

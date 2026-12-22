import { ReportNotes } from "@/components/analytics/report-notes"
import { SummaryList } from "@/components/analytics/summary-list"
import { SectionHeader } from "@/components/ui/section-header"
import {
  describeValue,
  dayPoints,
  formatDay,
  formatRange,
  metricInfo,
  sortByMetric,
  type AnalyticsData,
  type AnalyticsMetric,
} from "@/lib/usage-analytics"

export function WeeklyRecap({ data, metric }: { data: AnalyticsData; metric: AnalyticsMetric }) {
  const report = data.weeklyRecap
  const days = dayPoints(report, data.timeZone, metric)
  const recorded = days.filter((day) => day.summary !== null).length
  const [busiest] = sortByMetric(
    report.groups.filter(([key]) => key.value !== null),
    metric
  )
  const day = busiest?.[0].value
  const value = busiest?.[1][metric] ?? null
  // With an unknown day in the week, the largest known day may not be the largest day.
  const allKnown = report.groups.every(([key, summary]) => key.value && summary[metric] !== null)

  return (
    <section aria-labelledby="analytics-recap" className="min-w-0 space-y-2">
      <SectionHeader
        id="analytics-recap"
        level={3}
        title="How was last week?"
        description={formatRange(report, data.timeZone)}
      />
      {report.groups.length === 0 ? (
        <p className="py-4 text-xs text-muted-foreground">
          No records for last week. This does not mean that you used nothing.
        </p>
      ) : (
        <>
          <SummaryList totals={report.totals} />
          <ReportNotes report={report} subject="Last week's totals" />
          <ul className="space-y-1 text-xs">
            {day && value !== null ? (
              <li>
                {allKnown ? "Busiest day" : "Busiest day with a known value"} by{" "}
                {metricInfo(metric).noun}: <span className="font-medium">{formatDay(day)}</span>,{" "}
                {describeValue({ state: "known", value }, metric)}
              </li>
            ) : null}
            <li>
              Days with a record: {recorded} of {days.length}
              {recorded < days.length ? ". The other days have no evidence of use or non-use." : ""}
            </li>
          </ul>
        </>
      )}
    </section>
  )
}

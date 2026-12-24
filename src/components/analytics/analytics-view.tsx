import { useState } from "react"

import { ActivityHeatmap } from "@/components/analytics/activity-heatmap"
import { AnalyticsFilters } from "@/components/analytics/analytics-filters"
import { BarChart } from "@/components/analytics/bar-chart"
import { DayTable } from "@/components/analytics/day-table"
import { LimitHistory } from "@/components/analytics/limit-history"
import { PeriodComparison } from "@/components/analytics/period-comparison"
import { ReportNotes } from "@/components/analytics/report-notes"
import { SessionHistory } from "@/components/analytics/session-history"
import { SummaryList } from "@/components/analytics/summary-list"
import { UsageBreakdown } from "@/components/analytics/usage-breakdown"
import { WeeklyRecap } from "@/components/analytics/weekly-recap"
import { Button } from "@/components/ui/button"
import { SectionHeader } from "@/components/ui/section-header"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/state-message"
import { StatusIndicator } from "@/components/ui/status-indicator"
import {
  ANALYTICS_METRICS,
  dayInZone,
  dayPoints,
  formatDay,
  formatInstant,
  formatMetric,
  formatRange,
  formatShortDay,
  metricInfo,
  unassignedSummary,
  type AnalyticsData,
  type AnalyticsMetric,
  type AnalyticsQuery,
} from "@/lib/usage-analytics"

/** A failed refresh keeps the last reports and shows the error above them. */
export type AnalyticsState =
  | { status: "loading" }
  | { status: "ready"; data: AnalyticsData; refreshing: boolean }
  | { status: "error"; message: string; data: AnalyticsData | null }

type AnalyticsViewProps = {
  state: AnalyticsState
  query: AnalyticsQuery
  /** The caller runs the new query in Rust. This view never filters or adds up usage. */
  onQueryChange: (query: AnalyticsQuery) => void
  onRetry: () => void
}

type SectionProps = {
  data: AnalyticsData
  query: AnalyticsQuery
  metric: AnalyticsMetric
  onQueryChange: (query: AnalyticsQuery) => void
}

const COLUMN = "min-w-0 space-y-6 [&>section]:border-t [&>section]:pt-4"

function DayDrillDown({
  day,
  hint,
  query,
  onQueryChange,
}: {
  day: string | null
  hint: string
  query: AnalyticsQuery
  onQueryChange: (query: AnalyticsQuery) => void
}) {
  return (
    <div className="flex min-h-6 items-center text-xs text-muted-foreground">
      {day ? (
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() =>
            onQueryChange({ ...query, period: { kind: "custom", first: day, last: day } })
          }
        >
          Show only {formatDay(day)}
        </Button>
      ) : (
        hint
      )}
    </div>
  )
}

function UsageTimeline({ data, query, metric, onQueryChange }: SectionProps) {
  const [day, setDay] = useState<string | null>(null)
  const report = data.byDay
  const points = dayPoints(report, data.timeZone, metric)
  const today = dayInZone(data.generatedAtMs, data.timeZone)
  const unassigned = unassignedSummary(report)
  const { noun } = metricInfo(metric)

  return (
    <section aria-labelledby="analytics-timeline" className="min-w-0 space-y-3">
      <SectionHeader
        id="analytics-timeline"
        level={3}
        title="How much did I use?"
        description={formatRange(report, data.timeZone)}
      />
      <SummaryList totals={report.totals} />
      <ReportNotes report={report} className="@3xl:flex-row @3xl:gap-6" />
      <p className="max-w-prose text-xs text-muted-foreground">
        Est. API cost is what this usage would cost at API list prices. Charged is what a provider
        reported as billed or deducted. They measure different things.
        {report.totals.includesLocal ? " Some of this usage comes from logs on this PC." : ""}
      </p>
      <BarChart
        label={`Daily ${noun}`}
        metric={metric}
        slots={points.map((point) => ({
          key: point.day,
          title: `${formatDay(point.day)}${point.day === today ? ", so far" : ""}`,
          tick: formatShortDay(point.day),
        }))}
        series={[{ id: "usage", values: points.map((point) => point.value) }]}
        onSelect={(index) => setDay(points[index].day)}
      />
      {unassigned ? (
        <p className="text-xs">
          Not in the chart ({noun}):{" "}
          {formatMetric(unassigned[metric], metric) ?? "an unknown amount"} in records that span
          several days. The totals include it.
        </p>
      ) : null}
      {points.length > 1 ? (
        <DayDrillDown
          day={day}
          hint="Select a bar to open that day."
          query={query}
          onQueryChange={onQueryChange}
        />
      ) : null}
      <DayTable label="Daily usage as a table" points={points} metric={metric} />
    </section>
  )
}

function ActivityCalendar({ data, query, metric, onQueryChange }: SectionProps) {
  const [day, setDay] = useState<string | null>(null)
  const points = dayPoints(data.activity, data.timeZone, metric)
  return (
    <section aria-labelledby="analytics-activity" className="min-w-0 space-y-2">
      <SectionHeader
        id="analytics-activity"
        level={3}
        title="When am I most active?"
        description={`${metricInfo(metric).label} per day, ${formatRange(data.activity, data.timeZone)}`}
      />
      <ReportNotes report={data.activity} subject="Daily values" brief />
      <ActivityHeatmap
        label={`Activity calendar, ${metricInfo(metric).noun} per day`}
        points={points}
        metric={metric}
        onSelect={setDay}
      />
      <DayDrillDown
        day={day}
        hint="Select a day to open it."
        query={query}
        onQueryChange={onQueryChange}
      />
      <DayTable label="Activity as a table" points={points} metric={metric} />
    </section>
  )
}

function Reports({
  data,
  query,
  onQueryChange,
  refreshing,
}: Omit<SectionProps, "metric"> & { refreshing: boolean }) {
  const [metric, setMetric] = useState<AnalyticsMetric>("totalTokens")
  const section = { data, query, metric, onQueryChange }
  // Remounts the cursor and selection of a chart when its days change.
  const rangeKey = `${data.byDay.startMs}/${data.byDay.endMs}`
  const filtered = Boolean(query.providerId || query.model || query.project)

  return (
    <>
      <div className="space-y-2">
        <AnalyticsFilters data={data} query={query} onQueryChange={onQueryChange} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <SegmentedControl
            label="Measure"
            value={metric}
            options={ANALYTICS_METRICS}
            onValueChange={setMetric}
            className="*:flex-auto"
          />
          <p className="text-xs text-muted-foreground tabular-nums">
            As of {formatInstant(data.generatedAtMs, data.timeZone)} ({data.timeZone})
          </p>
          <div role="status">
            {refreshing ? <StatusIndicator tone="info" label="Updating" /> : null}
          </div>
        </div>
      </div>
      {data.byDay.groups.length === 0 ? (
        <EmptyState
          title="No records in this range"
          description={`${formatRange(data.byDay, data.timeZone)}. No record does not mean no usage.`}
          action={
            filtered
              ? {
                  label: "Clear filters",
                  onClick: () =>
                    onQueryChange({ ...query, providerId: null, model: null, project: null }),
                }
              : undefined
          }
        />
      ) : (
        <UsageTimeline key={rangeKey} {...section} />
      )}
      <div className="grid gap-x-8 gap-y-6 @3xl:grid-cols-2">
        <div className={COLUMN}>
          <UsageBreakdown {...section} />
          <PeriodComparison data={data} metric={metric} />
          <LimitHistory data={data} />
        </div>
        <div className={COLUMN}>
          <ActivityCalendar {...section} />
          <WeeklyRecap data={data} metric={metric} />
          <SessionHistory key={rangeKey} data={data} metric={metric} />
        </div>
      </div>
    </>
  )
}

export function AnalyticsView({ state, query, onQueryChange, onRetry }: AnalyticsViewProps) {
  const data = state.status === "loading" ? null : state.data
  return (
    <div data-slot="analytics-view" className="@container min-w-0 text-sm">
      <div className="mx-auto max-w-6xl space-y-6 p-4">
        <h2 className="text-2xl leading-tight font-semibold">Analytics</h2>
        {state.status === "loading" ? <LoadingState label="Loading analytics" rows={5} /> : null}
        {state.status === "error" ? (
          <ErrorState
            title="Could not load analytics"
            message={state.message}
            lastSuccessLabel={
              data
                ? `Showing the reports from ${formatInstant(data.generatedAtMs, data.timeZone)}`
                : undefined
            }
            action={{ label: "Try again", onClick: onRetry }}
          />
        ) : null}
        {data ? (
          <Reports
            data={data}
            query={query}
            onQueryChange={onQueryChange}
            refreshing={state.status === "ready" && state.refreshing}
          />
        ) : null}
      </div>
    </div>
  )
}

import { useState } from "react"

import { BarChart } from "@/components/analytics/bar-chart"
import { TableDisclosure } from "@/components/analytics/day-table"
import { ReportNotes } from "@/components/analytics/report-notes"
import { DataTable } from "@/components/ui/data-table"
import { SectionHeader } from "@/components/ui/section-header"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { StatusIndicator } from "@/components/ui/status-indicator"
import {
  ANALYTICS_METRICS,
  dayPoints,
  describeValue,
  formatDay,
  formatMetric,
  formatRange,
  formatWeekday,
  isRunning,
  metricInfo,
  periodChange,
  type AnalyticsComparison,
  type AnalyticsData,
  type AnalyticsMetric,
  type ChartValue,
  type DayPoint,
} from "@/lib/usage-analytics"

type AlignedDay = { index: number; current: DayPoint | null; previous: DayPoint | null }

function formatChange(change: number | null): string {
  if (change === null) return "Not comparable"
  return new Intl.NumberFormat(undefined, {
    style: "percent",
    maximumFractionDigits: 0,
    signDisplay: "exceptZero",
  }).format(change / 100)
}

function Comparison({
  comparison,
  metric,
  data,
}: {
  comparison: AnalyticsComparison
  metric: AnalyticsMetric
  data: AnalyticsData
}) {
  const { current, previous, currentLabel, previousLabel } = comparison
  const { timeZone, generatedAtMs } = data
  const running = isRunning(current, generatedAtMs)
  const currentDays = dayPoints(current, timeZone, metric)
  const previousDays = dayPoints(previous, timeZone, metric)
  const days = Array.from(
    { length: Math.max(currentDays.length, previousDays.length) },
    (_, index): AlignedDay => ({
      index,
      current: currentDays[index] ?? null,
      previous: previousDays[index] ?? null,
    })
  )
  // Only a running period has days that are still to come. A shorter month has no such day.
  const currentValue = (day: AlignedDay): ChartValue | null =>
    day.current?.value ?? (running ? { state: "upcoming" } : null)
  const isWeek = days.length <= 7
  const dayName = (day: AlignedDay) => {
    const known = day.previous ?? day.current
    return isWeek && known ? formatWeekday(known.day) : `Day ${day.index + 1}`
  }
  const cell = (point: DayPoint | null, value: ChartValue | null) =>
    value === null
      ? "No such day"
      : `${point ? `${formatDay(point.day)}: ` : ""}${describeValue(value, metric)}`

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        {currentLabel}: {formatRange(current, timeZone)}
        <br />
        {previousLabel}: {formatRange(previous, timeZone)}
      </p>
      {running ? (
        <StatusIndicator
          tone="info"
          label={`${currentLabel} is not finished. Compare day by day, not the totals.`}
          className="items-start [&>span]:whitespace-normal"
        />
      ) : null}
      <ReportNotes report={current} subject={`${currentLabel} totals`} />
      <ReportNotes report={previous} subject={`${previousLabel} totals`} />
      <BarChart
        label={`${currentLabel} and ${previousLabel.toLowerCase()}, ${metricInfo(metric).noun} per day`}
        metric={metric}
        slots={days.map((day) => ({
          key: String(day.index),
          title: dayName(day),
          tick: isWeek ? dayName(day) : String(day.index + 1),
        }))}
        series={[
          {
            id: "previous",
            label: previousLabel,
            values: days.map((day) => day.previous?.value ?? null),
            outlined: true,
          },
          { id: "current", label: currentLabel, values: days.map(currentValue) },
        ]}
      />
      <DataTable
        caption={`${currentLabel} compared with ${previousLabel.toLowerCase()}`}
        rows={ANALYTICS_METRICS}
        getRowKey={(row) => row.value}
        emptyMessage="No metrics"
        columns={[
          { id: "metric", header: "Total", cell: (row) => row.label },
          {
            id: "current",
            header: running ? `${currentLabel} so far` : currentLabel,
            numeric: true,
            cell: (row) => formatMetric(current.totals[row.value], row.value) ?? "Unknown",
          },
          {
            id: "previous",
            header: previousLabel,
            numeric: true,
            cell: (row) => formatMetric(previous.totals[row.value], row.value) ?? "Unknown",
          },
          ...(running
            ? []
            : [
                {
                  id: "change",
                  header: "Change",
                  numeric: true,
                  cell: (row: (typeof ANALYTICS_METRICS)[number]) =>
                    formatChange(periodChange(comparison, row.value, generatedAtMs)),
                },
              ]),
        ]}
      />
      <TableDisclosure
        label={`Daily ${metricInfo(metric).noun} as a table`}
        rows={days}
        getRowKey={(day) => String(day.index)}
        columns={[
          {
            id: "day",
            header: "Day",
            cell: (day) => <span className="whitespace-nowrap">{dayName(day)}</span>,
          },
          {
            id: "current",
            header: currentLabel,
            cell: (day) => cell(day.current, currentValue(day)),
          },
          {
            id: "previous",
            header: previousLabel,
            cell: (day) => cell(day.previous, day.previous?.value ?? null),
          },
        ]}
      />
    </div>
  )
}

export function PeriodComparison({
  data,
  metric,
}: {
  data: AnalyticsData
  metric: AnalyticsMetric
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const comparison =
    data.comparisons.find((candidate) => candidate.id === selectedId) ?? data.comparisons[0]
  if (!comparison) return null

  return (
    <section aria-labelledby="analytics-comparison" className="min-w-0 space-y-2">
      <SectionHeader
        id="analytics-comparison"
        level={3}
        title="Am I using more than before?"
        action={
          <SegmentedControl
            label="Compare"
            value={comparison.id}
            options={data.comparisons.map(({ id, label }) => ({ value: id, label }))}
            onValueChange={setSelectedId}
            className="*:flex-auto"
          />
        }
      />
      <Comparison key={comparison.id} comparison={comparison} metric={metric} data={data} />
    </section>
  )
}

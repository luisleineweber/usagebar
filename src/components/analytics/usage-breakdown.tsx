import { useState } from "react"

import { PagedTable } from "@/components/analytics/paged-table"
import { ReportNotes } from "@/components/analytics/report-notes"
import { SectionHeader } from "@/components/ui/section-header"
import { SegmentedControl } from "@/components/ui/segmented-control"
import {
  ANALYTICS_METRICS,
  formatMetric,
  sortByMetric,
  type AnalyticsData,
  type AnalyticsGroup,
  type AnalyticsMetric,
  type AnalyticsQuery,
} from "@/lib/usage-analytics"

type Dimension = "provider" | "model" | "project"

type DimensionInfo = {
  label: string
  report: "byProvider" | "byModel" | "byProject"
  /** Grouping to show after the user filters by one row. */
  next: Dimension
}

const DIMENSIONS = {
  provider: { label: "Provider", report: "byProvider", next: "model" },
  model: { label: "Model", report: "byModel", next: "project" },
  project: { label: "Project", report: "byProject", next: "model" },
} satisfies Record<Dimension, DimensionInfo>

const OPTIONS: readonly { value: Dimension; label: string }[] = [
  { value: "provider", label: "Provider" },
  { value: "model", label: "Model" },
  { value: "project", label: "Project" },
]

export function UsageBreakdown({
  data,
  query,
  metric,
  onQueryChange,
}: {
  data: AnalyticsData
  query: AnalyticsQuery
  metric: AnalyticsMetric
  onQueryChange: (query: AnalyticsQuery) => void
}) {
  const [dimension, setDimension] = useState<Dimension>("provider")
  const { label, report: reportId, next } = DIMENSIONS[dimension]
  const report = data[reportId]
  const rows = sortByMetric(report.groups, metric)
  const max = Math.max(0, ...rows.map(([, summary]) => summary[metric] ?? 0))

  const idOf = ([key]: AnalyticsGroup) => (dimension === "provider" ? key.provider : key.value)
  const nameOf = (id: string) =>
    data.providers.find((option) => dimension === "provider" && option.value === id)?.label ?? id
  const drillDown = (id: string) => {
    if (dimension === "provider") onQueryChange({ ...query, providerId: id })
    else if (dimension === "model") onQueryChange({ ...query, model: id })
    else onQueryChange({ ...query, project: id })
    setDimension(next)
  }

  return (
    <section aria-labelledby="analytics-breakdown" className="min-w-0 space-y-2">
      <SectionHeader
        id="analytics-breakdown"
        level={3}
        title="Where does the usage go?"
        description="Select a name to filter everything by it."
        action={
          <SegmentedControl
            label="Break down by"
            value={dimension}
            options={OPTIONS}
            onValueChange={setDimension}
            className="*:flex-auto"
          />
        }
      />
      <ReportNotes report={report} brief />
      <PagedTable
        key={dimension}
        caption={`Usage by ${label.toLowerCase()}`}
        rows={rows}
        getRowKey={([key]) => JSON.stringify(key)}
        emptyMessage="No usage in this range"
        columns={[
          {
            id: "name",
            header: label,
            cell: (row) => {
              const id = idOf(row)
              const value = row[1][metric]
              return (
                <div className="min-w-24">
                  {id === null ? (
                    <span className="font-normal text-muted-foreground">
                      Not assigned to a {label.toLowerCase()}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => drillDown(id)}
                      className="relative cursor-pointer rounded-sm text-left underline-offset-2 after:absolute after:inset-x-0 after:-inset-y-1 hover:underline"
                    >
                      {nameOf(id)}
                    </button>
                  )}
                  {value !== null && max > 0 ? (
                    <div
                      aria-hidden="true"
                      className="mt-1 h-1.5 rounded-r-sm bg-page-accent forced-color-adjust-none"
                      style={{ width: `${(value / max) * 100}%` }}
                    />
                  ) : null}
                </div>
              )
            },
          },
          ...ANALYTICS_METRICS.map(({ value, label: header }) => ({
            id: value,
            header,
            numeric: true,
            wideOnly: value !== metric,
            cell: ([, summary]: AnalyticsGroup) => formatMetric(summary[value], value) ?? "Unknown",
          })),
        ]}
      />
    </section>
  )
}

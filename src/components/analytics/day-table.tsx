import { useState } from "react"

import { PagedTable } from "@/components/analytics/paged-table"
import type { DataTableColumn } from "@/components/ui/data-table"
import {
  ANALYTICS_METRICS,
  formatDay,
  formatMetric,
  type AnalyticsMetric,
  type DayPoint,
} from "@/lib/usage-analytics"

/** Collapsed table. The rows are built only after the user opens it. */
export function TableDisclosure<Row>({
  label,
  ...table
}: {
  label: string
  columns: readonly DataTableColumn<Row>[]
  rows: readonly Row[]
  getRowKey: (row: Row) => string
}) {
  const [open, setOpen] = useState(false)
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="w-fit cursor-pointer rounded-sm py-1 text-xs text-muted-foreground hover:text-foreground">
        {label}
      </summary>
      {open ? (
        <PagedTable
          {...table}
          caption={label}
          initialRows={31}
          emptyMessage="No days in this range"
        />
      ) : null}
    </details>
  )
}

/** Newest day first. "No record" and "Unknown" are different answers. */
export function DayTable({
  label,
  points,
  metric,
}: {
  label: string
  points: DayPoint[]
  metric: AnalyticsMetric
}) {
  return (
    <TableDisclosure
      label={label}
      rows={[...points].reverse()}
      getRowKey={(point) => point.day}
      columns={[
        { id: "day", header: "Day", cell: (point) => formatDay(point.day) },
        ...ANALYTICS_METRICS.map(({ value, label: header }) => ({
          id: value,
          header,
          numeric: true,
          wideOnly: value !== metric,
          cell: ({ summary }: DayPoint) =>
            summary ? (formatMetric(summary[value], value) ?? "Unknown") : "No record",
        })),
      ]}
    />
  )
}

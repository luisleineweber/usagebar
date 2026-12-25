import { useState } from "react"

import { PagedTable } from "@/components/analytics/paged-table"
import { FilterSelect } from "@/components/ui/filter-control"
import { SectionHeader } from "@/components/ui/section-header"
import { ErrorState } from "@/components/ui/state-message"
import { StatusIndicator } from "@/components/ui/status-indicator"
import {
  formatInstant,
  formatQuotaValue,
  type AnalyticsData,
  type AnalyticsLimitWindow,
  type QuotaCycle,
} from "@/lib/usage-analytics"

const keyOf = (window: AnalyticsLimitWindow) =>
  JSON.stringify([window.providerId, window.instanceId, window.windowId])

function LimitCycles({
  cycles,
  label,
  data,
}: {
  cycles: QuotaCycle[]
  label: string
  data: AnalyticsData
}) {
  const instant = (timestampMs: number) => formatInstant(timestampMs, data.timeZone)
  const reached = cycles.filter((cycle) => cycle.firstObservedExhaustedMs !== null).length
  if (cycles.length === 0) {
    return (
      <p className="py-4 text-xs text-muted-foreground">
        No fresh provider readings with a limit and a reset time in this range. It is unknown
        whether the limit was reached.
      </p>
    )
  }
  return (
    <div className="space-y-2">
      <p className="text-xs">
        Limit reached in <strong className="font-semibold">{reached}</strong> of {cycles.length}{" "}
        observed cycles. Cycles without a reading are not listed.
      </p>
      <PagedTable
        caption={`Limit history, ${label}`}
        rows={[...cycles].sort((a, b) => b.resetMs - a.resetMs)}
        getRowKey={(cycle) => String(cycle.resetMs)}
        emptyMessage="No observed cycles"
        columns={[
          { id: "reset", header: "Reset", cell: (cycle) => instant(cycle.resetMs) },
          {
            id: "reached",
            header: "Limit reached",
            cell: (cycle) =>
              cycle.firstObservedExhaustedMs === null ? (
                <StatusIndicator tone="neutral" label="Not observed" />
              ) : (
                <>
                  <StatusIndicator tone="danger" label="Reached" />
                  <span className="block text-muted-foreground">
                    first seen {instant(cycle.firstObservedExhaustedMs)}
                  </span>
                </>
              ),
          },
          {
            id: "unused",
            header: "Est. unused",
            numeric: true,
            cell: (cycle) => {
              if (cycle.resetMs > data.generatedAtMs) return "Still running"
              if (cycle.estimatedUnusedAtReset === null) return "Unknown"
              return `${formatQuotaValue(cycle.estimatedUnusedAtReset, cycle.format)} of ${formatQuotaValue(cycle.limit, cycle.format)}`
            },
          },
          {
            id: "observed",
            header: "Last reading",
            wideOnly: true,
            cell: (cycle) => instant(cycle.lastObservedMs),
          },
        ]}
      />
      <p className="text-xs text-muted-foreground">
        Est. unused comes from the last reading before the reset. Use after that reading is not
        included.
      </p>
    </div>
  )
}

export function LimitHistory({ data }: { data: AnalyticsData }) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const selected =
    data.limits.find((window) => keyOf(window) === selectedKey) ?? data.limits[0] ?? null

  return (
    <section aria-labelledby="analytics-limits" className="min-w-0 space-y-2">
      <SectionHeader
        id="analytics-limits"
        level={3}
        title="How often did I reach my limits?"
        action={
          data.limits.length > 1 && selected ? (
            <FilterSelect
              label="Limit"
              allLabel={data.limits[0].label}
              value={selected === data.limits[0] ? null : keyOf(selected)}
              options={data.limits
                .slice(1)
                .map((window) => ({ value: keyOf(window), label: window.label }))}
              onValueChange={setSelectedKey}
              className="max-w-56"
            />
          ) : null
        }
      />
      {selected === null ? (
        <p className="py-4 text-xs text-muted-foreground">No limits to show for this filter.</p>
      ) : selected.state === "error" ? (
        <ErrorState title={`Could not read ${selected.label}`} message={selected.message} />
      ) : (
        <LimitCycles
          key={keyOf(selected)}
          cycles={selected.cycles}
          label={selected.label}
          data={data}
        />
      )}
    </section>
  )
}

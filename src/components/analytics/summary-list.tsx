import { ANALYTICS_METRICS, formatMetric, type AnalyticsSummary } from "@/lib/usage-analytics"

function SummaryItem({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-semibold tabular-nums">
        {value ?? <span className="font-normal text-muted-foreground">Unknown</span>}
      </dd>
    </div>
  )
}

export function SummaryList({ totals }: { totals: AnalyticsSummary }) {
  const count = (value: number | null) =>
    value === null ? null : new Intl.NumberFormat().format(value)
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-2">
      {ANALYTICS_METRICS.map(({ value, label }) => (
        <SummaryItem key={value} label={label} value={formatMetric(totals[value], value)} />
      ))}
      <SummaryItem label="Active days" value={count(totals.activeDays)} />
      <SummaryItem label="Sessions" value={count(totals.sessions)} />
    </dl>
  )
}

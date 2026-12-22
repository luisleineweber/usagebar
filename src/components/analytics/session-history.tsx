import { PagedTable } from "@/components/analytics/paged-table"
import { ReportNotes } from "@/components/analytics/report-notes"
import { SectionHeader } from "@/components/ui/section-header"
import {
  ANALYTICS_METRICS,
  formatMetric,
  metricInfo,
  sortByMetric,
  type AnalyticsData,
  type AnalyticsGroup,
  type AnalyticsKey,
  type AnalyticsMetric,
} from "@/lib/usage-analytics"

export function SessionHistory({ data, metric }: { data: AnalyticsData; metric: AnalyticsMetric }) {
  const ownerOf = (key: AnalyticsKey) => {
    const provider =
      data.providers.find((option) => option.value === key.provider)?.label ?? key.provider
    const account = data.accounts.find(
      (entry) => entry.providerId === key.provider && entry.instanceId === key.instance
    )
    return [provider, account?.label].filter(Boolean).join(", ")
  }
  const rows = sortByMetric(data.bySession.groups, metric)

  return (
    <section aria-labelledby="analytics-sessions" className="min-w-0 space-y-2">
      <SectionHeader
        id="analytics-sessions"
        level={3}
        title="Which sessions used the most?"
        description={`Highest ${metricInfo(metric).noun} first. Reports have no session times. Select a day above to see its sessions.`}
      />
      <ReportNotes report={data.bySession} brief />
      <PagedTable
        caption="Usage by session"
        rows={rows}
        getRowKey={([key]) => JSON.stringify(key)}
        emptyMessage="No sessions in this range"
        columns={[
          {
            id: "session",
            header: "Session",
            cell: ([key]) => (
              <>
                {key.value === null ? (
                  <span className="font-normal text-muted-foreground">No session ID</span>
                ) : (
                  key.value
                )}
                <span className="block font-normal text-muted-foreground">{ownerOf(key)}</span>
              </>
            ),
          },
          {
            id: "activeDays",
            header: "Days",
            numeric: true,
            wideOnly: true,
            cell: ([, summary]) => summary.activeDays ?? "Unknown",
          },
          ...ANALYTICS_METRICS.map(({ value, label }) => ({
            id: value,
            header: label,
            numeric: true,
            wideOnly: value !== metric,
            cell: ([, summary]: AnalyticsGroup) => formatMetric(summary[value], value) ?? "Unknown",
          })),
        ]}
      />
    </section>
  )
}

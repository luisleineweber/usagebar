import { AnalyticsView } from "@/components/analytics/analytics-view"
import { useUsageAnalytics } from "@/hooks/workspace/use-usage-analytics"

export default function AnalyticsPage({ active }: { active: boolean }) {
  const { state, query, onQueryChange, reload } = useUsageAnalytics(active)
  return (
    <AnalyticsView
      state={state}
      query={query}
      onQueryChange={onQueryChange}
      onRetry={() => void reload()}
    />
  )
}

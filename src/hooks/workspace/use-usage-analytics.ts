import { useCallback, useState } from "react"

import type { AnalyticsState } from "@/components/analytics/analytics-view"
import { useLiveResource } from "@/hooks/use-live-resource"
import type { AnalyticsQuery } from "@/lib/usage-analytics"
import { USAGE_DATA_CHANGED_EVENT, getUsageAnalytics } from "@/lib/workspace-ipc"

const EVENTS = [USAGE_DATA_CHANGED_EVENT]
const INITIAL_QUERY: AnalyticsQuery = {
  period: { kind: "last30" },
  providerId: null,
  model: null,
  project: null,
}

export function useUsageAnalytics(enabled: boolean) {
  const [query, setQuery] = useState(INITIAL_QUERY)
  const key = JSON.stringify(query)
  const { state, reload } = useLiveResource({
    key,
    load: async () => ({ query, report: await getUsageAnalytics(query) }),
    events: EVENTS,
    enabled,
  })

  const onQueryChange = useCallback(
    (next: AnalyticsQuery) => {
      // After a failure the filters show the retained query, so the failed one can come again.
      if (JSON.stringify(next) === key) void reload()
      else setQuery(next)
    },
    [key, reload]
  )

  let viewState: AnalyticsState
  // Retained reports must not appear under the filters of the request that failed.
  let shownQuery = query
  if (state.status === "loading") {
    viewState = { status: "loading" }
  } else if (state.status === "ready") {
    viewState = { status: "ready", data: state.data.report, refreshing: state.refreshing }
  } else {
    const retained = state.retained?.data
    if (retained) shownQuery = retained.query
    viewState = { status: "error", message: state.message, data: retained?.report ?? null }
  }

  return { state: viewState, query: shownQuery, onQueryChange, reload }
}

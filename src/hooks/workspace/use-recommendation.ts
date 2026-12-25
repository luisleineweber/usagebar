import { useLiveResource } from "@/hooks/use-live-resource"
import type { HorizonChoice } from "@/lib/recommendation-presentation"
import { USAGE_DATA_CHANGED_EVENT, getRecommendation } from "@/lib/workspace-ipc"

const EVENTS = [USAGE_DATA_CHANGED_EVENT]

export function useRecommendation(horizon: HorizonChoice, enabled: boolean) {
  const { state, reload } = useLiveResource({
    key: horizon,
    load: () => getRecommendation(horizon),
    events: EVENTS,
    enabled,
  })
  const receipt =
    state.status === "ready"
      ? state.data
      : state.status === "error"
        ? (state.retained?.data ?? null)
        : null
  return { receipt, error: state.status === "error" ? state.message : null, reload }
}

import { useCallback, useState } from "react"
import { isTauri } from "@tauri-apps/api/core"

import type { DisplayPluginState } from "@/hooks/app/use-app-plugin-views"
import { useAccountLabels } from "@/hooks/workspace/use-account-labels"
import { useAgentSessions } from "@/hooks/workspace/use-agent-sessions"
import { useRecommendation } from "@/hooks/workspace/use-recommendation"
import type { HorizonChoice } from "@/lib/recommendation-presentation"

/** Data of the overview that comes from the Rust engines. It loads only while the overview shows. */
export function useTrayInsights(plugins: readonly DisplayPluginState[], isOverview: boolean) {
  const enabled = isOverview && plugins.length > 0 && isTauri()
  const [horizon, setHorizon] = useState<HorizonChoice>("oneHour")
  const recommendation = useRecommendation(horizon, enabled)
  const accounts = useAccountLabels(
    plugins.map(({ meta, instanceRef }) => instanceRef ?? { providerId: meta.id }),
    enabled
  )
  const agents = useAgentSessions(enabled)

  const reloadRecommendation = recommendation.reload
  const onHorizonChange = useCallback(
    (next: HorizonChoice) => {
      // After a failure the control shows the retained period, so the failed one can come again.
      if (next === horizon) void reloadRecommendation()
      else setHorizon(next)
    },
    [horizon, reloadRecommendation]
  )
  return { enabled, recommendation, onHorizonChange, accounts, agents }
}

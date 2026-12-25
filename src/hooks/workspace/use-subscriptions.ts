import { useCallback } from "react"

import { useLiveResource } from "@/hooks/use-live-resource"
import type { SaveRequest } from "@/lib/subscription-contract"
import { USAGE_DATA_CHANGED_EVENT, getSubscriptions, saveSubscription } from "@/lib/workspace-ipc"

const EVENTS = [USAGE_DATA_CHANGED_EVENT]

export function useSubscriptions(enabled: boolean) {
  const { state, reload } = useLiveResource({ load: getSubscriptions, events: EVENTS, enabled })

  /** Rejects only when the save failed. A failed reload is an error of the list. */
  const save = useCallback(
    async (request: SaveRequest) => {
      await saveSubscription(request)
      await reload()
    },
    [reload]
  )

  return { state, reload, save }
}

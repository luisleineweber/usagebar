import { useMemo } from "react"

import { useLiveResource } from "@/hooks/use-live-resource"
import { listCodexAccountProfiles } from "@/lib/codex-accounts"
import { listProviderAccountProfiles } from "@/lib/provider-accounts"
import { providerInstanceKey } from "@/lib/provider-instance"
import { getProviderSettingsDefinition } from "@/lib/provider-settings"
import type { AccountLabels } from "@/lib/recommendation-presentation"
import type { ProviderInstanceRef } from "@/lib/plugin-types"
import { USAGE_DATA_CHANGED_EVENT } from "@/lib/workspace-ipc"

const EVENTS = [USAGE_DATA_CHANGED_EVENT]

async function loadLabels(providerIds: readonly string[]): Promise<AccountLabels> {
  const entries = await Promise.all(
    providerIds.map(async (providerId) => {
      const profiles =
        providerId === "codex"
          ? await listCodexAccountProfiles()
          : await listProviderAccountProfiles(providerId)
      return profiles.map(
        ({ profileId, label }) =>
          [providerInstanceKey({ providerId, instanceId: profileId }), label] as const
      )
    })
  )
  return new Map(entries.flat())
}

/** Names of the managed accounts. Only providers with managed accounts have any. */
export function useAccountLabels(instances: readonly ProviderInstanceRef[], enabled: boolean) {
  const providerIds = instances
    .map(({ providerId }) => providerId)
    .filter((id) => getProviderSettingsDefinition(id)?.managedAccounts)
  const { state, reload } = useLiveResource({
    key: instances.map(providerInstanceKey).join("\n"),
    load: () => loadLabels(providerIds),
    events: EVENTS,
    enabled: enabled && providerIds.length > 0,
  })
  const labels =
    state.status === "ready"
      ? state.data
      : state.status === "error"
        ? state.retained?.data
        : undefined
  return useMemo(
    () => ({ labels, error: state.status === "error" ? state.message : null, reload }),
    [labels, reload, state]
  )
}

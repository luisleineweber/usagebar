import type { DisplayPluginState } from "@/hooks/app/use-app-plugin-views"
import type { DisplayMode } from "@/lib/settings"
import { sameProviderInstance } from "@/lib/provider-instance"

type ResetWindow = {
  id: string
  name: string
  label: string
  at: number
  resetsAt: string
  used: number
  limit: number
}

export function upcomingResets(plugins: readonly DisplayPluginState[], now: number): ResetWindow[] {
  const windows: ResetWindow[] = []
  for (const { meta, data, error, lastSettledError, instanceRef } of plugins) {
    if (
      !data ||
      error ||
      lastSettledError ||
      data.error ||
      data.providerId !== meta.id ||
      data.freshness?.quota?.state === "retained" ||
      (instanceRef && !sameProviderInstance(instanceRef, data.instanceRef))
    )
      continue

    for (const line of data.lines) {
      if (line.type !== "progress" || line.availability || !line.resetsAt) continue
      const { used, limit, label, resetsAt } = line
      const at = Date.parse(resetsAt)
      if (
        !Number.isFinite(at) ||
        at <= now ||
        typeof used !== "number" ||
        !Number.isFinite(used) ||
        used < 0 ||
        typeof limit !== "number" ||
        !Number.isFinite(limit) ||
        limit <= 0 ||
        !meta.lines.some(
          (item) => item.scope === "overview" && item.type === "progress" && item.label === label
        )
      )
        continue

      windows.push({ id: meta.id, name: meta.name, label, at, resetsAt, used, limit })
    }
  }
  return windows.sort((a, b) => a.at - b.at)
}

export function quotaShare({ used, limit }: ResetWindow, mode: DisplayMode): string {
  const amount = mode === "left" ? Math.max(0, limit - used) : Math.min(used, limit)
  const rounded = Math.round((amount / limit) * 100)
  const percent =
    rounded === 0 && amount > 0 ? "<1" : rounded === 100 && amount < limit ? ">99" : rounded
  return `${percent}% ${mode}`
}

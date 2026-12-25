import type { StatusTone } from "@/components/ui/status-indicator"
import type { DisplayPluginState } from "@/hooks/app/use-app-plugin-views"
import type { DataProvenance, QuotaWindow } from "@/lib/domain"
import { calculatePaceStatus } from "@/lib/pace-status"
import {
  buildPaceDetailText,
  calculateRunsOutMs,
  formatRunsOutText,
  getPaceStatusText,
} from "@/lib/pace-tooltip"
import type { MetricLine } from "@/lib/plugin-types"
import { hasProviderStatusIssue, providerStatusLabel } from "@/lib/provider-status"
import type { DisplayMode } from "@/lib/settings"

type ProgressLine = Extract<MetricLine, { type: "progress" }>
type Freshness = DataProvenance["freshness"]

/** Two missed updates at the longest refresh interval, for example after the PC was asleep. */
export const STALE_AFTER_MS = 2 * 60 * 60 * 1000

/** Windows shown before the row is expanded. */
const COMPACT_WINDOWS = 2

export type CapacityWindow = {
  label: string
  window: QuotaWindow
  freshness: Freshness
  resetPassed: boolean
  isExhausted: boolean
  /** Set when the current pace reaches the limit before the reset. */
  risk: { runsOutMs: number | null; runsOutText: string | null } | null
  paceMarker?: number
  /** null when there is no basis for a pace. */
  paceText: string | null
}

export type ProviderCapacity = {
  freshness: Freshness
  hasData: boolean
  /** The first windows, plus every window that is exhausted or at risk. */
  windows: CapacityWindow[]
  moreWindows: CapacityWindow[]
  otherLines: MetricLine[]
}

function toQuotaWindow(line: ProgressLine): QuotaWindow {
  const base = {
    windowId: line.label,
    resetsAt: line.resetsAt,
    periodDurationMs: line.periodDurationMs,
  }
  if (line.availability) return { ...base, state: line.availability }
  if (line.used === null) return { ...base, state: "unknown" }
  return { ...base, state: "known", used: line.used, limit: line.limit, format: line.format }
}

function toCapacityWindow(
  line: ProgressLine,
  providerFreshness: Freshness,
  displayMode: DisplayMode,
  nowMs: number
): CapacityWindow {
  const window = toQuotaWindow(line)
  const resetsAtMs = line.resetsAt ? Date.parse(line.resetsAt) : Number.NaN
  const resetPassed = resetsAtMs <= nowMs
  const freshness = resetPassed && providerFreshness === "fresh" ? "stale" : providerFreshness
  const result: CapacityWindow = {
    label: line.label,
    window,
    freshness,
    resetPassed,
    isExhausted: false,
    risk: null,
    paceText: null,
  }
  if (window.state !== "known" || window.limit === null) return result

  const { used, limit } = window
  if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) return result
  if (used >= limit) return { ...result, isExhausted: !resetPassed }

  // An old reading says nothing about the current pace.
  const periodDurationMs = line.periodDurationMs
  if (freshness !== "fresh" || periodDurationMs === undefined) return result
  const paceResult = calculatePaceStatus(used, limit, resetsAtMs, periodDurationMs, nowMs)
  if (!paceResult) return result

  const context = { paceResult, used, limit, periodDurationMs, resetsAtMs, nowMs }
  const elapsedMs = nowMs - (resetsAtMs - periodDurationMs)
  return {
    ...result,
    risk:
      paceResult.status === "behind"
        ? { runsOutMs: calculateRunsOutMs(context), runsOutText: formatRunsOutText(context) }
        : null,
    paceMarker: paceResult.status === "on-track" ? undefined : (elapsedMs / periodDurationMs) * 100,
    paceText: [
      getPaceStatusText(paceResult.status),
      buildPaceDetailText({ ...context, displayMode }),
    ]
      .filter(Boolean)
      .join(" · "),
  }
}

export function selectCapacity(
  plugin: DisplayPluginState,
  displayMode: DisplayMode,
  nowMs: number
): ProviderCapacity {
  const output = plugin.data ?? plugin.lastSettledData
  const isRetained =
    Boolean(plugin.error || plugin.lastSettledError) ||
    output?.freshness?.quota?.state === "retained"
  const isStale = plugin.lastSuccessAt != null && nowMs - plugin.lastSuccessAt > STALE_AFTER_MS
  const freshness = isRetained ? "retained" : isStale ? "stale" : "fresh"

  const labels = new Set(
    plugin.meta.lines.filter((line) => line.scope === "overview").map((line) => line.label)
  )
  const lines = (output?.lines ?? []).filter((line) => labels.has(line.label))
  const all = lines
    .filter((line) => line.type === "progress")
    .map((line) => toCapacityWindow(line, freshness, displayMode, nowMs))
  const isCompact = (item: CapacityWindow, index: number) =>
    index < COMPACT_WINDOWS || item.isExhausted || item.risk !== null

  return {
    freshness,
    hasData: lines.length > 0,
    windows: all.filter(isCompact),
    moreWindows: all.filter((item, index) => !isCompact(item, index)),
    otherLines: lines.filter((line) => line.type !== "progress"),
  }
}

export type AttentionItem = {
  providerId: string
  name: string
  tone: Extract<StatusTone, "warning" | "danger">
  text: string
  resetsAt?: string
}

export type Attention = {
  items: AttentionItem[]
  /** Set when each of several providers has a reached limit. */
  allExhausted: { earliest: { name: string; resetsAt: string } | null } | null
}

/** The limit that recovers last. undefined when any reset time is unknown. */
function lastReset(windows: CapacityWindow[]): string | undefined {
  const resets = windows.map(({ window }) => window.resetsAt)
  if (resets.some((iso) => !iso || !Number.isFinite(Date.parse(iso)))) return undefined
  return resets.reduce((a, b) => (Date.parse(b!) > Date.parse(a!) ? b : a))
}

/** The limit that runs out first. Limits without a known time come last, in list order. */
function firstAtRisk(windows: readonly CapacityWindow[]): CapacityWindow | undefined {
  const runsOutMs = (item: CapacityWindow) => item.risk?.runsOutMs ?? Number.POSITIVE_INFINITY
  return windows
    .filter((item) => item.risk)
    .reduce<
      CapacityWindow | undefined
    >((first, item) => (first && runsOutMs(first) <= runsOutMs(item) ? first : item), undefined)
}

function attentionFor(
  plugin: DisplayPluginState,
  capacity: ProviderCapacity,
  exhausted: CapacityWindow[]
): AttentionItem | null {
  const base = { providerId: plugin.meta.id, name: plugin.meta.name }
  if (plugin.error) {
    const isCredential = plugin.errorCategory?.startsWith("credential")
    return {
      ...base,
      tone: "danger",
      text: [
        isCredential ? "Sign-in needs attention" : "Update failed",
        capacity.hasData ? "showing last known values" : "no usage data",
      ].join(", "),
    }
  }
  if (exhausted.length > 0) {
    const names = exhausted.map((item) => item.label).join(" and ")
    return {
      ...base,
      tone: "danger",
      text: `${names} ${exhausted.length > 1 ? "limits" : "limit"} reached`,
      resetsAt: lastReset(exhausted),
    }
  }
  if (hasProviderStatusIssue(plugin.status)) {
    return {
      ...base,
      tone: plugin.status?.indicator === "major" ? "danger" : "warning",
      text: providerStatusLabel(plugin.status) ?? "Incident reported",
    }
  }
  const atRisk = firstAtRisk(capacity.windows)
  if (!atRisk?.risk) return null
  const runsOut = atRisk.risk.runsOutText
  return {
    ...base,
    tone: "warning",
    text: runsOut
      ? `${atRisk.label}: ${runsOut.toLowerCase()} at this pace`
      : `${atRisk.label} may run out before the reset`,
  }
}

/** One item per provider, most severe first. The provider order decides between equal items. */
export function selectAttention(
  providers: readonly { plugin: DisplayPluginState; capacity: ProviderCapacity }[]
): Attention {
  const rows = providers.map(({ plugin, capacity }) => {
    const exhausted = capacity.windows.filter((item) => item.isExhausted)
    return { plugin, exhausted, item: attentionFor(plugin, capacity, exhausted) }
  })
  const items = rows.flatMap(({ item }) => (item ? [item] : []))
  const sorted = [
    ...items.filter((item) => item.tone === "danger"),
    ...items.filter((item) => item.tone === "warning"),
  ]
  if (rows.length < 2 || rows.some(({ exhausted }) => exhausted.length === 0)) {
    return { items: sorted, allExhausted: null }
  }

  const recoveries = rows.flatMap(({ plugin, exhausted }) => {
    const resetsAt = lastReset(exhausted)
    return resetsAt ? [{ name: plugin.meta.name, resetsAt }] : []
  })
  recoveries.sort((a, b) => Date.parse(a.resetsAt) - Date.parse(b.resetsAt))
  return { items: sorted, allExhausted: { earliest: recoveries[0] ?? null } }
}

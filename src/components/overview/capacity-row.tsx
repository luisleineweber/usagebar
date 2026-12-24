import { ChevronDown } from "lucide-react"
import { useId, useState } from "react"

import { MetricLineRenderer } from "@/components/metric-line-renderer"
import { PluginError } from "@/components/plugin-error"
import { ProviderIcon } from "@/components/provider-icon"
import { ProviderRefreshButton } from "@/components/provider-refresh-button"
import { Button } from "@/components/ui/button"
import { ProviderRow } from "@/components/ui/provider-row"
import { QuotaMeter } from "@/components/ui/quota-meter"
import { ResetLabel } from "@/components/ui/reset-label"
import { Skeleton } from "@/components/ui/skeleton"
import type { DisplayPluginState } from "@/hooks/app/use-app-plugin-views"
import type { CapacityWindow, ProviderCapacity } from "@/lib/overview-presentation"
import { hasProviderStatusIssue, providerStatusLabel } from "@/lib/provider-status"
import { formatRelativeTime } from "@/lib/relative-time"
import type { DisplayMode, ResetTimerDisplayMode, TimeFormatMode } from "@/lib/settings"

// Two columns at tray width, one column when the text is large or the panel is narrow.
const GRID = "grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-x-4 gap-y-3"

type CapacityRowProps = {
  plugin: DisplayPluginState
  capacity: ProviderCapacity
  accountLabel?: string
  nowMs: number
  displayMode: DisplayMode
  resetTimerDisplayMode: ResetTimerDisplayMode
  timeFormatMode?: TimeFormatMode
  onResetTimerDisplayModeToggle?: () => void
  onRetry?: () => void
  /** Leave it out for a provider without a detail view. */
  onSelect?: () => void
}

function rowStatus(plugin: DisplayPluginState, hasData: boolean) {
  if (hasProviderStatusIssue(plugin.status)) {
    return plugin.status?.indicator === "maintenance"
      ? { tone: "warning" as const, label: "Maintenance" }
      : { tone: "danger" as const, label: "Incident" }
  }
  if (plugin.loading) {
    return { tone: "info" as const, label: hasData ? "Refreshing" : "Loading" }
  }
  return undefined
}

export function CapacityRow({
  plugin,
  capacity,
  accountLabel,
  nowMs,
  displayMode,
  resetTimerDisplayMode,
  timeFormatMode,
  onResetTimerDisplayModeToggle,
  onRetry,
  onSelect,
}: CapacityRowProps) {
  const [expanded, setExpanded] = useState(false)
  const detailsId = useId()
  const { meta, loading, error, lastSuccessAt } = plugin
  const { windows, moreWindows, otherLines, hasData } = capacity
  const incidentLabel = hasProviderStatusIssue(plugin.status)
    ? providerStatusLabel(plugin.status)
    : null
  // Without a limit, the text values are the main content and stay visible.
  const compactLines = windows.length === 0 ? otherLines : []
  const moreLines = windows.length === 0 ? [] : otherLines
  const updatedText =
    lastSuccessAt == null ? null : `Last updated ${formatRelativeTime(nowMs - lastSuccessAt)}`

  const meter = (item: CapacityWindow) => (
    <QuotaMeter
      key={item.label}
      label={item.label}
      ownerName={meta.name}
      window={item.window}
      displayMode={displayMode}
      freshness={item.freshness}
      status={item.risk ? { tone: "warning", label: "At risk" } : undefined}
      paceMarker={item.paceMarker}
      resetPassed={item.resetPassed}
      refreshing={loading}
      reset={
        item.window.resetsAt ? (
          <ResetLabel
            resetsAt={item.window.resetsAt}
            nowMs={nowMs}
            displayMode={resetTimerDisplayMode}
            timeFormatMode={timeFormatMode}
            onToggleDisplayMode={onResetTimerDisplayModeToggle}
          />
        ) : undefined
      }
    />
  )
  const line = (item: ProviderCapacity["otherLines"][number], index: number) => (
    <MetricLineRenderer
      key={`${item.label}-${index}`}
      providerName={meta.name}
      line={item}
      displayMode={displayMode}
      resetTimerDisplayMode={resetTimerDisplayMode}
      timeFormatMode={timeFormatMode}
      now={nowMs}
    />
  )

  return (
    <ProviderRow
      className="px-2"
      icon={
        meta.iconUrl ? (
          <ProviderIcon
            iconUrl={meta.iconUrl}
            darkIconUrl={meta.darkIconUrl}
            iconColorMode={meta.iconColorMode}
            iconAspectRatio={meta.iconAspectRatio}
            brandColor={meta.brandColor}
            ariaHidden
            className="size-4 text-foreground/80"
          />
        ) : undefined
      }
      name={meta.name}
      accountLabel={accountLabel}
      plan={plugin.data?.plan ?? plugin.lastSettledData?.plan}
      status={rowStatus(plugin, hasData)}
      onSelect={onSelect}
      selectLabel={`${accountLabel ? `${meta.name}, ${accountLabel}` : meta.name}: open details`}
      actions={
        <span className="flex shrink-0 items-center">
          {onRetry ? (
            <ProviderRefreshButton
              name={meta.name}
              loading={loading}
              hasError={Boolean(error)}
              lastManualRefreshAt={plugin.lastManualRefreshAt}
              lastUpdatedAt={lastSuccessAt}
              onRefresh={onRetry}
            />
          ) : null}
          {hasData ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-expanded={expanded}
              aria-controls={expanded ? detailsId : undefined}
              aria-label={`More about ${meta.name}`}
              onClick={() => setExpanded((value) => !value)}
            >
              <ChevronDown
                aria-hidden="true"
                className={expanded ? "size-3.5 rotate-180" : "size-3.5"}
              />
            </Button>
          ) : null}
        </span>
      }
    >
      {error ? (
        <div className="space-y-1">
          <PluginError message={error} category={plugin.errorCategory} />
          {updatedText ? (
            <p className="text-xs text-muted-foreground tabular-nums">{updatedText}</p>
          ) : null}
        </div>
      ) : null}
      {hasData ? (
        <>
          {windows.length > 0 ? <div className={GRID}>{windows.map(meter)}</div> : null}
          {compactLines.length > 0 ? (
            <div className="space-y-1">{compactLines.map(line)}</div>
          ) : null}
          {expanded ? (
            <div id={detailsId} className="space-y-3">
              {moreWindows.length > 0 ? <div className={GRID}>{moreWindows.map(meter)}</div> : null}
              {moreLines.length > 0 ? <div className="space-y-1">{moreLines.map(line)}</div> : null}
              <ul className="space-y-0.5 text-xs text-muted-foreground tabular-nums">
                {incidentLabel ? <li>{incidentLabel}</li> : null}
                {[...windows, ...moreWindows]
                  .filter(({ window, isExhausted }) => window.state === "known" && !isExhausted)
                  .map((item) => (
                    <li key={item.label}>
                      {item.label} pace: {item.paceText ?? "not enough data"}
                    </li>
                  ))}
                {updatedText && !error ? <li>{updatedText}</li> : null}
              </ul>
            </div>
          ) : null}
        </>
      ) : loading && !error ? (
        <div className={GRID}>
          {meta.lines
            .filter((item) => item.scope === "overview")
            .slice(0, 2)
            .map((item) => (
              <div key={item.label} className="space-y-1.5">
                <span className="text-sm font-medium text-muted-foreground">{item.label}</span>
                <Skeleton className="h-2 w-full" />
              </div>
            ))}
        </div>
      ) : error ? null : (
        <p className="text-xs text-muted-foreground">No usage data reported</p>
      )}
    </ProviderRow>
  )
}

/**
 * ProviderCard — card that shows usage metrics for a single provider.
 *
 * Rendering of individual MetricLine variants (text/badge/progress) and the
 * PaceIndicator dot live in metric-line-renderer.tsx to keep this file focused.
 */

import { Fragment, useMemo } from "react"
import { AlertCircle, ExternalLink, RefreshCw } from "lucide-react"
import { openUrl } from "@tauri-apps/plugin-opener"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { SkeletonLines } from "@/components/skeleton-lines"
import { PluginError } from "@/components/plugin-error"
import { MetricLineRenderer } from "@/components/metric-line-renderer"
import { ProviderIcon } from "@/components/provider-icon"
import { ProviderRefreshButton } from "@/components/provider-refresh-button"
import { useNowTicker } from "@/hooks/use-now-ticker"
import { formatRelativeTime } from "@/lib/relative-time"
import type { DisplayMode, ResetTimerDisplayMode, TimeFormatMode } from "@/lib/settings"
import type {
  ManifestLine,
  MetricLine,
  PluginIconColorMode,
  PluginLink,
  ProbeErrorCategory,
} from "@/lib/plugin-types"
import { groupLinesByType } from "@/lib/group-lines-by-type"
import {
  hasProviderStatusIssue,
  providerStatusLabel,
  type ProviderStatus,
} from "@/lib/provider-status"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface ProviderCardProps {
  name: string
  iconUrl?: string
  darkIconUrl?: string
  iconColorMode?: PluginIconColorMode
  iconAspectRatio?: number
  brandColor?: string
  plan?: string
  links?: PluginLink[]
  showSeparator?: boolean
  loading?: boolean
  error?: string | null
  stale?: boolean
  errorCategory?: ProbeErrorCategory | null
  lines?: MetricLine[]
  skeletonLines?: ManifestLine[]
  lastManualRefreshAt?: number | null
  /** Epoch ms of the last successful data fetch. Shown in error states and tooltips. */
  lastUpdatedAt?: number | null
  onRetry?: () => void
  scopeFilter?: "overview" | "all"
  displayMode: DisplayMode
  resetTimerDisplayMode?: ResetTimerDisplayMode
  timeFormatMode?: TimeFormatMode
  onResetTimerDisplayModeToggle?: () => void
  status?: ProviderStatus
}

// ---------------------------------------------------------------------------
// ProviderCard
// ---------------------------------------------------------------------------

export function ProviderCard({
  name,
  iconUrl,
  darkIconUrl,
  iconColorMode,
  iconAspectRatio,
  brandColor,
  plan,
  links = [],
  showSeparator = true,
  loading = false,
  error = null,
  stale = false,
  errorCategory = null,
  lines = [],
  skeletonLines = [],
  lastManualRefreshAt,
  lastUpdatedAt,
  onRetry,
  scopeFilter = "all",
  displayMode,
  resetTimerDisplayMode = "relative",
  timeFormatMode = "auto",
  onResetTimerDisplayModeToggle,
  status,
}: ProviderCardProps) {
  const hasRetainedContent = lines.length > 0
  const isStale = stale || Boolean(error && hasRetainedContent)
  const isRefreshingWithData = loading && hasRetainedContent
  // Filter lines to overview-scoped subset when rendering in the overview panel.
  const overviewLabels = new Set(
    skeletonLines.filter((line) => line.scope === "overview").map((line) => line.label)
  )
  const filteredSkeletonLines =
    scopeFilter === "all"
      ? skeletonLines
      : skeletonLines.filter((line) => line.scope === "overview")
  const filteredLines =
    scopeFilter === "all" ? lines : lines.filter((line) => overviewLabels.has(line.label))

  const hasResetCountdown = filteredLines.some(
    (line) => line.type === "progress" && Boolean(line.resetsAt)
  )

  const now = useNowTicker({ enabled: hasResetCountdown, intervalMs: 30_000 })

  const visibleLinks = useMemo(
    () =>
      links
        .map((link) => ({ label: link.label.trim(), url: link.url.trim() }))
        .filter(
          (link) =>
            link.label.length > 0 &&
            link.url.length > 0 &&
            (link.url.startsWith("https://") || link.url.startsWith("http://"))
        ),
    [links]
  )

  return (
    <div>
      <div className="pt-1 pb-3">
        {/* ── Header row ── */}
        <div className="flex items-center gap-2 mb-2">
          <div className="relative flex min-w-0 flex-1 items-center gap-1.5">
            {iconUrl ? (
              <ProviderIcon
                iconUrl={iconUrl}
                darkIconUrl={darkIconUrl}
                iconColorMode={iconColorMode}
                iconAspectRatio={iconAspectRatio}
                fit="natural"
                brandColor={brandColor}
                label={`${name} icon`}
                className="size-4 text-foreground/80"
              />
            ) : null}
            <h2 className="truncate text-lg font-semibold" style={{ transform: "translateZ(0)" }}>
              {name}
            </h2>
            {onRetry ? (
              <ProviderRefreshButton
                name={name}
                loading={loading}
                hasError={Boolean(error)}
                lastManualRefreshAt={lastManualRefreshAt}
                lastUpdatedAt={lastUpdatedAt}
                onRefresh={onRetry}
                className="ml-1"
              />
            ) : null}
          </div>
          <div className="flex max-w-[55%] shrink-0 items-center gap-1.5">
            {hasProviderStatusIssue(status) ? (
              <Badge
                variant="outline"
                className="border-destructive/55 text-destructive"
                title={providerStatusLabel(status) ?? undefined}
              >
                Incident
              </Badge>
            ) : null}
            {plan && (
              <Badge
                variant="outline"
                className="max-w-full shrink-0 truncate whitespace-nowrap"
                title={plan}
              >
                {plan}
              </Badge>
            )}
          </div>
        </div>

        {/* ── Incident banner ── */}
        {hasProviderStatusIssue(status) ? (
          <div className="mb-2 rounded-md border border-destructive/25 bg-destructive/5 px-2 py-1.5 text-xs text-destructive">
            {providerStatusLabel(status)}
          </div>
        ) : null}

        {/* ── External links ── */}
        {visibleLinks.length > 0 && (
          <div className="mb-2 -mt-0.5 flex flex-wrap gap-1.5">
            {visibleLinks.map((link) => (
              <Button
                key={`${link.label}-${link.url}`}
                variant="outline"
                size="xs"
                className="h-6 max-w-full text-[11px]"
                onClick={() => {
                  openUrl(link.url).catch(console.error)
                }}
              >
                <span className="truncate">{link.label}</span>
                <ExternalLink className="size-3 opacity-70" />
              </Button>
            ))}
          </div>
        )}

        {/* ── Error states ── */}
        {error && !hasRetainedContent && (
          <div className="space-y-1.5">
            <PluginError message={error} category={errorCategory} />
            {/* Surface the last-success time so users can judge staleness at a glance. */}
            {lastUpdatedAt != null && (
              <p className="text-xs text-muted-foreground pl-0.5">
                Last successful:{" "}
                <span className="tabular-nums">
                  {formatRelativeTime(Date.now() - lastUpdatedAt)}
                </span>
              </p>
            )}
          </div>
        )}
        {error && hasRetainedContent && (
          <Tooltip>
            <TooltipTrigger
              render={(props) => (
                <div
                  {...props}
                  role="alert"
                  className="mb-2 flex items-center gap-1.5 text-xs text-destructive"
                >
                  <AlertCircle className="h-3 w-3 flex-shrink-0" />
                  <span className="truncate">{error}</span>
                  {isStale ? <span className="shrink-0">Stale</span> : null}
                </div>
              )}
            />
            <TooltipContent side="top" className="max-w-xs break-words text-xs">
              <div>{error}</div>
              {lastUpdatedAt != null && (
                <div className="mt-1 opacity-70">
                  Last successful: {formatRelativeTime(Date.now() - lastUpdatedAt)}
                </div>
              )}
            </TooltipContent>
          </Tooltip>
        )}

        {/* ── Loading skeletons (first load, no retained data yet) ── */}
        {loading && !hasRetainedContent && !error && (
          <SkeletonLines lines={filteredSkeletonLines} />
        )}

        {/* ── Metric lines ── */}
        {hasRetainedContent && (
          <div className="space-y-4">
            {groupLinesByType(filteredLines).map((group, gi) =>
              group.kind === "text" ? (
                <div key={gi} className="space-y-1">
                  {group.lines.map((line, li) => (
                    <MetricLineRenderer
                      key={`${line.label}-${gi}-${li}`}
                      providerName={name}
                      line={line}
                      displayMode={displayMode}
                      resetTimerDisplayMode={resetTimerDisplayMode}
                      timeFormatMode={timeFormatMode}
                      onResetTimerDisplayModeToggle={onResetTimerDisplayModeToggle}
                      now={now}
                      refreshing={isRefreshingWithData}
                    />
                  ))}
                </div>
              ) : (
                <Fragment key={gi}>
                  {group.lines.map((line, li) => (
                    <MetricLineRenderer
                      key={`${line.label}-${gi}-${li}`}
                      providerName={name}
                      line={line}
                      displayMode={displayMode}
                      resetTimerDisplayMode={resetTimerDisplayMode}
                      timeFormatMode={timeFormatMode}
                      onResetTimerDisplayModeToggle={onResetTimerDisplayModeToggle}
                      now={now}
                      refreshing={isRefreshingWithData}
                    />
                  ))}
                </Fragment>
              )
            )}
          </div>
        )}

        {/* ── Background-refresh indicator (data present + loading in parallel) ── */}
        {loading && hasRetainedContent && (
          <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
            <RefreshCw className="h-3 w-3 animate-spin" />
            Refreshing usage
          </div>
        )}
      </div>
      {showSeparator && <Separator />}
    </div>
  )
}

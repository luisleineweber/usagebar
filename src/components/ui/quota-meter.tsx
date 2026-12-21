import type { ReactNode } from "react"

import { Progress } from "@/components/ui/progress"
import { StatusIndicator, type StatusTone } from "@/components/ui/status-indicator"
import type { DataProvenance, QuotaWindow } from "@/lib/domain"
import type { ProgressFormat } from "@/lib/plugin-types"
import type { DisplayMode } from "@/lib/settings"
import { cn, formatCountNumber, formatFixedPrecisionNumber } from "@/lib/utils"

const UNAVAILABLE_LABELS = {
  missing: "No data reported",
  unknown: "Unknown",
  unsupported: "Not supported",
  inactive: "Inactive",
} satisfies Record<Exclude<QuotaWindow["state"], "known">, string>

const FRESHNESS_LABELS = {
  fresh: null,
  stale: "Stale",
  retained: "Last known value",
} satisfies Record<DataProvenance["freshness"], string | null>

/** Keeps small and almost-full values distinct from an authoritative 0% or 100%. */
function formatPercent(percent: number): string {
  if (percent > 0 && percent < 1) return "<1%"
  if (percent > 99 && percent < 100) return ">99%"
  return `${Math.round(percent)}%`
}

function formatAmount(amount: number, format: ProgressFormat): string {
  switch (format.kind) {
    case "percent":
      return formatPercent(amount)
    case "dollars":
      return `$${formatFixedPrecisionNumber(amount)}`
    case "count":
      return `${formatCountNumber(amount)} ${format.suffix}`
  }
}

type QuotaMeterProps = {
  label: string
  /** Provider or account name. Makes the meter's accessible name unique on the page. */
  ownerName: string
  window: QuotaWindow
  displayMode: DisplayMode
  freshness?: DataProvenance["freshness"]
  /** State from a forecast or pace result. The meter does not guess thresholds itself. */
  status?: { tone: StatusTone; label: string }
  /** Position from 0 to 100 on the used scale that marks an even pace. */
  paceMarker?: number
  /** Usually a ResetLabel. */
  reset?: ReactNode
  refreshing?: boolean
  className?: string
}

function QuotaMeter({
  label,
  ownerName,
  window,
  displayMode,
  freshness = "fresh",
  status,
  paceMarker,
  reset,
  refreshing,
  className,
}: QuotaMeterProps) {
  const freshnessLabel = FRESHNESS_LABELS[freshness]
  const isReadable =
    window.state === "known" &&
    Number.isFinite(window.used) &&
    window.used >= 0 &&
    (window.limit === null || (Number.isFinite(window.limit) && window.limit > 0))

  if (window.state !== "known" || !isReadable) {
    return (
      <div
        data-slot="quota-meter"
        className={cn("flex items-baseline justify-between gap-3 text-xs", className)}
      >
        <span className="min-w-0 truncate text-sm font-medium">{label}</span>
        <span className="shrink-0 text-muted-foreground">
          {window.state === "known" ? UNAVAILABLE_LABELS.unknown : UNAVAILABLE_LABELS[window.state]}
        </span>
      </div>
    )
  }

  const { used, limit, format } = window
  const showsLeft = displayMode === "left" && limit !== null
  const shown = showsLeft ? Math.max(0, limit - used) : used
  const shownPercent = limit === null ? null : (shown / limit) * 100
  const amount =
    shownPercent === null
      ? formatAmount(shown, format)
      : format.kind === "percent"
        ? formatPercent(shownPercent)
        : format.kind === "count"
          ? formatCountNumber(shown) // The limit next to it carries the unit.
          : formatAmount(shown, format)
  const valueText = `${amount} ${showsLeft ? "left" : "used"}`
  const limitText =
    limit === null
      ? "No limit reported"
      : format.kind === "percent"
        ? null
        : `of ${formatAmount(limit, format)}`
  const isExhausted = limit !== null && used >= limit
  const shownStatus: QuotaMeterProps["status"] = isExhausted
    ? { tone: "danger", label: "Limit reached" }
    : status
  const marker = paceMarker !== undefined && showsLeft ? 100 - paceMarker : paceMarker

  return (
    <div data-slot="quota-meter" className={cn("min-w-0", className)}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
        <span className="min-w-0 truncate text-sm font-medium">{label}</span>
        {shownStatus ? <StatusIndicator {...shownStatus} /> : null}
      </div>
      {shownPercent !== null ? (
        <Progress
          aria-label={`${ownerName} ${label}`}
          aria-valuetext={[
            limitText ? `${valueText} ${limitText}` : valueText,
            shownStatus?.label,
            freshnessLabel,
          ]
            .filter(Boolean)
            .join(", ")}
          value={shownPercent}
          markerValue={marker}
          refreshing={refreshing}
          className={cn("mt-1.5 h-2", freshness !== "fresh" && "opacity-60")}
          indicatorColor={
            shownStatus?.tone === "danger"
              ? "var(--destructive)"
              : shownStatus?.tone === "warning"
                ? "var(--warning)"
                : undefined
          }
        />
      ) : null}
      <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted-foreground tabular-nums">
        <span>
          <span className="font-medium text-foreground">{valueText}</span>
          {limitText ? ` ${limitText}` : null}
          {freshnessLabel ? ` · ${freshnessLabel}` : null}
        </span>
        {reset}
      </div>
    </div>
  )
}

export { QuotaMeter }

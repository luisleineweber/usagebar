import { Hourglass, RefreshCw } from "lucide-react"
import { useMemo } from "react"

import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useNowTicker } from "@/hooks/use-now-ticker"
import { formatRelativeTime } from "@/lib/relative-time"
import { REFRESH_COOLDOWN_MS } from "@/lib/settings"
import { cn } from "@/lib/utils"

// Keeps the icon sharp while the panel fades in.
const LAYER_STYLE = { transform: "translateZ(0)", backfaceVisibility: "hidden" } as const

function formatRemainingTime(remainingMs: number): string {
  if (remainingMs <= 0) return ""
  const totalSeconds = Math.ceil(remainingMs / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return minutes > 0 ? `Available in ${minutes}m ${seconds}s` : `Available in ${seconds}s`
}

type ProviderRefreshButtonProps = {
  name: string
  loading: boolean
  /** Keeps the button visible. Without an error it appears on hover and focus. */
  hasError: boolean
  lastManualRefreshAt?: number | null
  lastUpdatedAt?: number | null
  onRefresh: () => void
  className?: string
}

export function ProviderRefreshButton({
  name,
  loading,
  hasError,
  lastManualRefreshAt,
  lastUpdatedAt,
  onRefresh,
  className,
}: ProviderRefreshButtonProps) {
  const cooldownRemainingMs = useMemo(() => {
    if (!lastManualRefreshAt) return 0
    return Math.max(0, REFRESH_COOLDOWN_MS - (Date.now() - lastManualRefreshAt))
  }, [lastManualRefreshAt])
  const now = useNowTicker({
    enabled: cooldownRemainingMs > 0,
    stopAfterMs: cooldownRemainingMs,
    resetKey: lastManualRefreshAt,
  })
  const remainingMs = lastManualRefreshAt ? REFRESH_COOLDOWN_MS - (now - lastManualRefreshAt) : 0

  if (loading) {
    return (
      <Button
        variant="ghost"
        size="icon-xs"
        className={cn("pointer-events-none opacity-50", className)}
        style={LAYER_STYLE}
        tabIndex={-1}
      >
        <RefreshCw className="h-3 w-3 animate-spin" />
      </Button>
    )
  }

  if (remainingMs > 0) {
    return (
      <Tooltip>
        <TooltipTrigger
          className={className}
          render={(props) => (
            <span {...props} className={props.className}>
              <Button
                variant="ghost"
                size="icon-xs"
                className="pointer-events-none opacity-50"
                style={LAYER_STYLE}
                tabIndex={-1}
              >
                <Hourglass className="h-3 w-3" />
              </Button>
            </span>
          )}
        />
        <TooltipContent side="top">{formatRemainingTime(remainingMs)}</TooltipContent>
      </Tooltip>
    )
  }

  return (
    <Tooltip>
      <TooltipTrigger
        render={(props) => (
          <Button
            {...props}
            variant="ghost"
            size="icon-xs"
            aria-label={`Retry ${name}`}
            onClick={(event) => {
              event.currentTarget.blur()
              onRefresh()
            }}
            className={cn(
              !hasError && "opacity-0 hover:opacity-100 focus-visible:opacity-100",
              className
            )}
            style={LAYER_STYLE}
          >
            <RefreshCw className="h-3 w-3" />
          </Button>
        )}
      />
      {lastUpdatedAt != null && (
        <TooltipContent side="top">
          Updated {formatRelativeTime(Date.now() - lastUpdatedAt)}
        </TooltipContent>
      )}
    </Tooltip>
  )
}

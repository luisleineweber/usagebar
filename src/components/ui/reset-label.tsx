import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  formatResetAbsoluteLabel,
  formatResetRelativeLabel,
  formatResetTooltipText,
} from "@/lib/reset-tooltip"
import type { ResetTimerDisplayMode, TimeFormatMode } from "@/lib/settings"
import { cn } from "@/lib/utils"

type ResetLabelProps = {
  /** ISO timestamp from the quota window. Omit it when the provider reports no reset. */
  resetsAt?: string
  nowMs: number
  displayMode: ResetTimerDisplayMode
  timeFormatMode?: TimeFormatMode
  onToggleDisplayMode?: () => void
  className?: string
}

function ResetLabel({
  resetsAt,
  nowMs,
  displayMode,
  timeFormatMode = "auto",
  onToggleDisplayMode,
  className,
}: ResetLabelProps) {
  const classes = cn("text-xs text-muted-foreground tabular-nums", className)
  const resetsAtMs = resetsAt ? Date.parse(resetsAt) : Number.NaN
  if (!resetsAt || !Number.isFinite(resetsAtMs)) {
    return <span className={classes}>Reset time unknown</span>
  }
  // Retained data can outlive its window. A past reset must not read as an upcoming one.
  if (resetsAtMs <= nowMs) return <span className={classes}>Reset time passed</span>

  const label =
    displayMode === "absolute"
      ? formatResetAbsoluteLabel(nowMs, resetsAt, timeFormatMode)
      : formatResetRelativeLabel(nowMs, resetsAt)
  const alternative = formatResetTooltipText({
    nowMs,
    resetsAtIso: resetsAt,
    visibleMode: displayMode,
    timeFormatMode,
  })
  const time = <time dateTime={resetsAt}>{label}</time>

  return (
    <Tooltip>
      <TooltipTrigger
        render={(props) =>
          onToggleDisplayMode ? (
            <button
              {...props}
              type="button"
              onClick={onToggleDisplayMode}
              className={cn(
                classes,
                // The pseudo element extends the 16px line to a 24px target.
                "relative after:absolute after:inset-x-0 after:-inset-y-1 cursor-pointer rounded-sm hover:text-foreground"
              )}
            >
              {time}
            </button>
          ) : (
            <span {...props} className={classes}>
              {time}
            </span>
          )
        }
      />
      <TooltipContent>{alternative}</TooltipContent>
    </Tooltip>
  )
}

export { ResetLabel }

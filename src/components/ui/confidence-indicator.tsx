import type { ForecastConfidence } from "@/lib/domain"
import { cn } from "@/lib/utils"

const LEVELS = {
  low: { bars: 1, label: "Low confidence" },
  medium: { bars: 2, label: "Medium confidence" },
  high: { bars: 3, label: "High confidence" },
} satisfies Record<ForecastConfidence, { bars: number; label: string }>

const BAR_HEIGHTS = ["h-1", "h-2", "h-3"]

/** Neutral on purpose: confidence describes the evidence, not whether the result is good. */
function ConfidenceIndicator({
  confidence,
  className,
}: {
  confidence: ForecastConfidence
  className?: string
}) {
  const { bars, label } = LEVELS[confidence]
  return (
    <span
      data-slot="confidence-indicator"
      className={cn("inline-flex items-center gap-1.5 text-xs text-muted-foreground", className)}
    >
      <span aria-hidden="true" className="inline-flex items-end gap-0.5">
        {BAR_HEIGHTS.map((height, index) => (
          <span
            key={height}
            className={cn(
              "w-1 rounded-[1px]",
              height,
              index < bars
                ? "bg-muted-foreground forced-colors:bg-[CanvasText]"
                : "border border-control-border"
            )}
          />
        ))}
      </span>
      {label}
    </span>
  )
}

export { ConfidenceIndicator }

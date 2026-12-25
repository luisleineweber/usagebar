import { CircleAlert, CircleDashed, Gauge, TimerReset, type LucideIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import type { RecommendationReason } from "@/lib/domain"
import { cn } from "@/lib/utils"

const REASONS = {
  capacity: { icon: Gauge, label: "has capacity available", className: "text-success" },
  resetSoon: { icon: TimerReset, label: "resets soon", className: "text-info" },
  exhausted: { icon: CircleAlert, label: "has reached its limit", className: "text-destructive" },
  insufficientData: {
    icon: CircleDashed,
    label: "has too little data for a recommendation",
    className: "text-muted-foreground",
  },
} satisfies Record<RecommendationReason, { icon: LucideIcon; label: string; className: string }>

type InlineRecommendationProps = {
  providerName: string
  reason: RecommendationReason
  /** Evidence for the reason, for example "62% left in the weekly window". */
  detail?: string
  action?: { label: string; onClick: () => void }
  className?: string
}

function InlineRecommendation({
  providerName,
  reason,
  detail,
  action,
  className,
}: InlineRecommendationProps) {
  const { icon: Icon, label, className: iconClass } = REASONS[reason]
  return (
    <div
      data-slot="inline-recommendation"
      className={cn("flex min-w-0 items-start gap-2 rounded-md border px-3 py-2", className)}
    >
      <Icon aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", iconClass)} />
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="min-w-0 flex-[1_1_10rem] break-words">
          <p className="text-sm">
            <span className="font-medium">{providerName}</span> {label}
          </p>
          {detail ? <p className="text-xs text-muted-foreground tabular-nums">{detail}</p> : null}
        </div>
        {action ? (
          <Button type="button" variant="outline" size="xs" onClick={action.onClick}>
            {action.label}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

export { InlineRecommendation }

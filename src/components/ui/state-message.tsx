import { CircleAlert } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

type StateAction = { label: string; onClick: () => void }

/** The request succeeded and there is nothing to show. Use ErrorState when it failed. */
function EmptyState({
  title,
  description,
  action,
  className,
}: {
  title: string
  description?: string
  action?: StateAction
  className?: string
}) {
  return (
    <div
      data-slot="empty-state"
      className={cn("flex flex-col items-center gap-1 px-4 py-6 text-center", className)}
    >
      <p className="text-sm font-medium">{title}</p>
      {description ? (
        <p className="max-w-prose text-xs text-muted-foreground">{description}</p>
      ) : null}
      {action ? (
        <Button type="button" variant="outline" size="sm" className="mt-2" onClick={action.onClick}>
          {action.label}
        </Button>
      ) : null}
    </div>
  )
}

function ErrorState({
  title,
  message,
  lastSuccessLabel,
  action,
  className,
}: {
  title: string
  message: string
  /** Formatted age of retained data, for example "Last updated 12m ago". */
  lastSuccessLabel?: string
  action?: StateAction
  className?: string
}) {
  return (
    <div
      data-slot="error-state"
      role="alert"
      className={cn(
        "flex min-w-0 items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2",
        className
      )}
    >
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-destructive">{title}</p>
        <p className="text-xs [overflow-wrap:anywhere] select-text">{message}</p>
        {lastSuccessLabel ? (
          <p className="mt-0.5 text-xs text-foreground/80 tabular-nums">{lastSuccessLabel}</p>
        ) : null}
        {action ? (
          <Button
            type="button"
            variant="outline"
            size="xs"
            className="mt-2"
            onClick={action.onClick}
          >
            {action.label}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

/** First load only. During a refresh, keep the current values and set `refreshing` instead. */
function LoadingState({
  label,
  rows = 3,
  className,
}: {
  label: string
  rows?: number
  className?: string
}) {
  return (
    <div data-slot="loading-state" role="status" className={cn("space-y-3 py-2", className)}>
      <p className="text-xs text-muted-foreground">{label}</p>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="space-y-1.5">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-2 w-full" />
        </div>
      ))}
    </div>
  )
}

export { EmptyState, ErrorState, LoadingState }

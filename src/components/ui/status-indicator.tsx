import {
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Info,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react"

import { cn } from "@/lib/utils"

export type StatusTone = "neutral" | "info" | "success" | "warning" | "danger"

// Each tone has its own icon shape, so the state never depends on color alone.
const TONES = {
  neutral: { icon: CircleDashed, className: "text-muted-foreground" },
  info: { icon: Info, className: "text-info" },
  success: { icon: CircleCheck, className: "text-success" },
  warning: { icon: TriangleAlert, className: "text-warning" },
  danger: { icon: CircleAlert, className: "text-destructive" },
} satisfies Record<StatusTone, { icon: LucideIcon; className: string }>

type StatusIndicatorProps = {
  tone: StatusTone
  /** Visible state name. Color and icon only support it. */
  label: string
  icon?: LucideIcon
  spinning?: boolean
  className?: string
}

function StatusIndicator({ tone, label, icon, spinning, className }: StatusIndicatorProps) {
  const Icon = icon ?? TONES[tone].icon
  return (
    <span
      data-slot="status-indicator"
      data-tone={tone}
      className={cn("inline-flex min-w-0 items-center gap-1 text-xs text-foreground", className)}
    >
      <Icon
        aria-hidden="true"
        className={cn(
          "size-3.5 shrink-0",
          TONES[tone].className,
          spinning && "motion-safe:animate-spin"
        )}
      />
      <span className="truncate">{label}</span>
    </span>
  )
}

export { StatusIndicator }

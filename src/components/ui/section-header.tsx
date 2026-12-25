import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

type SectionHeaderProps = {
  title: string
  description?: string
  /** Use the level that fits the page outline. The visual size stays the same. */
  level?: 2 | 3 | 4
  /** Lets a section or group point to the heading with aria-labelledby. */
  id?: string
  action?: ReactNode
  className?: string
}

function SectionHeader({
  title,
  description,
  level = 2,
  id,
  action,
  className,
}: SectionHeaderProps) {
  const Heading = `h${level}` as const
  return (
    <div
      data-slot="section-header"
      className={cn("flex flex-wrap items-center justify-between gap-x-3 gap-y-1", className)}
    >
      <div className="min-w-0 flex-[1_1_10rem]">
        <Heading id={id} className="text-sm font-semibold break-words">
          {title}
        </Heading>
        {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
      </div>
      {action ? <div className="flex max-w-full min-w-0 items-center gap-2">{action}</div> : null}
    </div>
  )
}

export { SectionHeader }

import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

type ListRowProps = {
  /** Decorative icon. The title already names the row. */
  icon?: ReactNode
  title: string
  description?: ReactNode
  /** Status, value or controls at the end of the row. */
  trailing?: ReactNode
  /** Extra content below the title line, such as meters. */
  children?: ReactNode
  onSelect?: () => void
  /** Accessible name of the row button. Start it with the title. */
  selectLabel?: string
  selected?: boolean
  className?: string
}

/**
 * Base row for a `ul` or `ol`. With `onSelect`, one stretched button covers the row, while
 * trailing controls and children stay above it with their own focus and events.
 */
function ListRow({
  icon,
  title,
  description,
  trailing,
  children,
  onSelect,
  selectLabel,
  selected = false,
  className,
}: ListRowProps) {
  const heading = (
    <>
      {icon ? (
        <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center">
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium" title={title}>
          {title}
        </span>{" "}
        {description ? (
          <span className="block truncate text-xs text-muted-foreground">{description}</span>
        ) : null}
      </span>
    </>
  )
  const headingClass = "flex min-w-0 flex-[1_1_8rem] items-center gap-2 text-left"

  return (
    <li
      data-slot="list-row"
      className={cn(
        "relative min-w-0 rounded-md px-3 py-2",
        onSelect && "transition-colors hover:bg-foreground/5",
        selected &&
          "bg-foreground/8 outline-1 -outline-offset-1 outline-control-border hover:bg-foreground/8",
        className
      )}
    >
      <div className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1">
        {onSelect ? (
          <button
            type="button"
            aria-label={selectLabel}
            aria-current={selected ? "true" : undefined}
            onClick={onSelect}
            className={cn(
              headingClass,
              "cursor-pointer outline-none! after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
            )}
          >
            {heading}
          </button>
        ) : (
          <div className={headingClass}>{heading}</div>
        )}
        {trailing ? (
          <div className="relative z-10 flex max-w-full min-w-0 items-center gap-2">{trailing}</div>
        ) : null}
      </div>
      {children ? <div className="relative z-10 mt-2 space-y-3">{children}</div> : null}
    </li>
  )
}

export { ListRow }

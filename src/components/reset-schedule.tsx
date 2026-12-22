import { ChevronDown } from "lucide-react"

import { ListRow } from "@/components/ui/list-row"
import { quotaShare, type ResetWindow } from "@/lib/upcoming-resets"
import type { DisplayMode } from "@/lib/settings"

type ResetScheduleProps = {
  windows: ResetWindow[]
  displayMode: DisplayMode
  resetText: (resetsAt: string) => string | null
  /** Returns undefined for a provider without a detail view. */
  openProvider: (providerId: string) => (() => void) | undefined
}

/** The provider rows already show one reset each, so the schedule starts at two. */
export function ResetSchedule({
  windows,
  displayMode,
  resetText,
  openProvider,
}: ResetScheduleProps) {
  const first = windows[0]
  if (!first || windows.length < 2) return null

  return (
    <section aria-labelledby="overview-resets">
      <details className="group">
        <summary className="flex min-h-7 cursor-pointer list-none items-center gap-2 rounded-md">
          <span className="min-w-0 flex-1">
            <h2 id="overview-resets" className="text-sm font-semibold">
              Upcoming resets
            </h2>
            <span className="block truncate text-xs text-muted-foreground tabular-nums group-open:hidden">
              Next: {first.name} {first.label} · {resetText(first.resetsAt)}
            </span>
          </span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 group-open:rotate-180" />
        </summary>
        <ol aria-label="Upcoming resets" className="-mx-2 mt-1">
          {windows.map((row) => (
            <ListRow
              key={JSON.stringify([row.id, row.label, row.at])}
              title={`${row.name} ${row.label}`}
              description={<time dateTime={row.resetsAt}>{resetText(row.resetsAt)}</time>}
              trailing={
                <span className="text-xs text-muted-foreground tabular-nums">
                  {quotaShare(row, displayMode)}
                </span>
              }
              selectLabel={`${row.name} ${row.label}, ${resetText(row.resetsAt)}: open details`}
              onSelect={openProvider(row.id)}
              className="px-2 py-1"
            />
          ))}
        </ol>
      </details>
    </section>
  )
}

import { ChevronDown } from "lucide-react"
import type { DisplayPluginState } from "@/hooks/app/use-app-plugin-views"
import { useNowTicker } from "@/hooks/use-now-ticker"
import { formatResetAbsoluteLabel, formatResetRelativeLabel } from "@/lib/reset-tooltip"
import type { DisplayMode, ResetTimerDisplayMode, TimeFormatMode } from "@/lib/settings"
import { quotaShare, upcomingResets } from "@/lib/upcoming-resets"
import { useAppUiStore } from "@/stores/app-ui-store"

type ResetScheduleProps = {
  plugins: DisplayPluginState[]
  displayMode: DisplayMode
  resetTimerDisplayMode: ResetTimerDisplayMode
  timeFormatMode?: TimeFormatMode
}

export function ResetSchedule({
  plugins,
  displayMode,
  resetTimerDisplayMode,
  timeFormatMode,
}: ResetScheduleProps) {
  const now = useNowTicker({ intervalMs: 10000 })
  const setActiveView = useAppUiStore((state) => state.setActiveView)
  const windows = upcomingResets(plugins, now)
  const first = windows[0]
  if (!first || windows.length < 2) return null

  function timeLabel(iso: string) {
    return resetTimerDisplayMode === "absolute"
      ? formatResetAbsoluteLabel(now, iso, timeFormatMode)
      : formatResetRelativeLabel(now, iso)
  }

  return (
    <details className="group border-b border-border text-xs">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2 hover:bg-muted">
        <span className="hidden flex-1 font-medium group-open:block">
          Upcoming resets ({windows.length})
        </span>
        <span className="min-w-0 flex-1 group-open:hidden">
          <span className="block truncate font-medium">
            Next reset · {first.name} · {first.label}
          </span>
          <span className="block text-muted-foreground tabular-nums">
            {timeLabel(first.resetsAt)}
          </span>
        </span>
        <span className="shrink-0 tabular-nums group-open:hidden">
          {quotaShare(first, displayMode)}
        </span>
        <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 group-open:rotate-180" />
      </summary>
      <ol aria-label="Upcoming resets" className="max-h-44 overflow-y-auto border-t border-border">
        {windows.map((row) => (
          <li key={JSON.stringify([row.id, row.label, row.at])}>
            <button
              type="button"
              onClick={() => setActiveView(row.id)}
              className="flex w-full items-center gap-2 px-4 py-1.5 text-left hover:bg-muted focus-visible:bg-muted"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate">
                  {row.name} · {row.label}
                </span>
                <time dateTime={row.resetsAt} className="text-muted-foreground tabular-nums">
                  {timeLabel(row.resetsAt)}
                </time>
              </span>
              <span className="shrink-0 tabular-nums">{quotaShare(row, displayMode)}</span>
            </button>
          </li>
        ))}
      </ol>
    </details>
  )
}

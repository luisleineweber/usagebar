import { StatusIndicator } from "@/components/ui/status-indicator"
import type { AnalyticsReport } from "@/lib/usage-analytics"
import { cn } from "@/lib/utils"

type NotedReport = Pick<AnalyticsReport, "overlappingLocalRows" | "totals">

/** A cut-off warning is not a warning, so these labels wrap. */
const WRAP = "items-start [&>span]:whitespace-normal"

function Note({ title, children }: { title: string; children: string }) {
  return (
    <div className="text-xs">
      <StatusIndicator tone="warning" label={title} className={cn(WRAP, "font-medium")} />
      <p className="max-w-prose pl-[1.125rem] text-muted-foreground">{children}</p>
    </div>
  )
}

/**
 * Known gaps in one report. Show it next to every total that comes from the report, because the
 * number alone looks complete.
 */
export function ReportNotes({
  report,
  subject = "Totals",
  brief = false,
  className,
}: {
  report: NotedReport
  /** Start of the sentence, for example "Last week". */
  subject?: string
  /** Title only, when the full explanation for the same range is already on the page. */
  brief?: boolean
  className?: string
}) {
  const rows = report.overlappingLocalRows
  const low = `${subject} may be too low`
  const outside = `${subject} may include usage from outside these dates`
  if (rows === 0 && !report.totals.crossesBoundary) return null
  return (
    <div data-slot="report-notes" className={cn("flex flex-col items-start gap-1", className)}>
      {rows > 0 ? (
        brief ? (
          <StatusIndicator tone="warning" label={low} className={WRAP} />
        ) : (
          <Note title={low}>
            {`${rows === 1 ? "1 local log entry was" : `${new Intl.NumberFormat().format(rows)} local log entries were`} left out because provider data covers part of the same time. Any local usage that the provider did not report is missing here.`}
          </Note>
        )
      ) : null}
      {report.totals.crossesBoundary ? (
        brief ? (
          <StatusIndicator tone="warning" label={outside} className={WRAP} />
        ) : (
          <Note title={outside}>
            Some records start before or end after this range. They are counted in full, so be
            careful when you compare it with another period.
          </Note>
        )
      ) : null}
    </div>
  )
}

import { CirclePause, LoaderCircle, type LucideIcon } from "lucide-react"
import type { ReactNode } from "react"

import { ListRow } from "@/components/ui/list-row"
import { StatusIndicator, type StatusTone } from "@/components/ui/status-indicator"
import type { AgentStatus } from "@/lib/domain"

const AGENT_STATUSES = {
  running: { tone: "info", label: "Running", icon: LoaderCircle },
  waiting: { tone: "warning", label: "Waiting", icon: CirclePause },
  completed: { tone: "success", label: "Completed" },
  failed: { tone: "danger", label: "Failed" },
  unknown: { tone: "neutral", label: "Status unknown" },
} satisfies Record<AgentStatus, { tone: StatusTone; label: string; icon?: LucideIcon }>

type AgentStatusRowProps = {
  icon?: ReactNode
  title: string
  status: AgentStatus
  /** Project, model or account. Do not pass prompt text or a raw file path. */
  description?: string
  /** Formatted time of the last event, for example "4m ago". */
  timeLabel?: string
  onSelect?: () => void
  selected?: boolean
}

function AgentStatusRow({ status, timeLabel, ...row }: AgentStatusRowProps) {
  return (
    <ListRow
      {...row}
      trailing={
        <>
          <StatusIndicator {...AGENT_STATUSES[status]} spinning={status === "running"} />
          {timeLabel ? (
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{timeLabel}</span>
          ) : null}
        </>
      }
    />
  )
}

export { AgentStatusRow }

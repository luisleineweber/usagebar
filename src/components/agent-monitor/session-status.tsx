import {
  CirclePause,
  CirclePlay,
  MessageCircleQuestionMark,
  ShieldAlert,
  Unplug,
  type LucideIcon,
} from "lucide-react"

import { StatusIndicator, type StatusTone } from "@/components/ui/status-indicator"
import type { AgentSessionState, SessionView } from "@/lib/agent-monitor"

const STATUSES = {
  waitingForApproval: { tone: "warning", label: "Approval needed", icon: ShieldAlert },
  waitingForInput: {
    tone: "warning",
    label: "Waiting for input",
    icon: MessageCircleQuestionMark,
  },
  failed: { tone: "danger", label: "Failed" },
  working: { tone: "info", label: "Working", icon: CirclePlay },
  // SessionStart arrives before the first prompt, so a session can stay in this state.
  starting: { tone: "neutral", label: "Started", icon: CirclePlay },
  idle: { tone: "neutral", label: "Idle", icon: CirclePause },
  completed: { tone: "success", label: "Completed" },
  // The end of a session does not say whether its work succeeded.
  disconnected: { tone: "neutral", label: "Session ended", icon: Unplug },
  unknown: { tone: "neutral", label: "Status unknown" },
} satisfies Record<AgentSessionState, { tone: StatusTone; label: string; icon?: LucideIcon }>

function SessionStatus({ session }: { session: SessionView }) {
  if (session.phase === "unconfirmed") {
    // Neutral and without an outline, because nothing confirms that the request is still open.
    return (
      <StatusIndicator tone="neutral" label="Approval needed, unconfirmed" icon={ShieldAlert} />
    )
  }
  if (session.phase === "stale" && session.state !== "unknown") {
    return (
      <span className="flex min-w-0 flex-col items-start">
        <StatusIndicator tone="neutral" label="No recent activity" />
        <span className="text-xs text-muted-foreground">
          Last reported: {STATUSES[session.state].label}
        </span>
      </span>
    )
  }
  return (
    <StatusIndicator
      {...STATUSES[session.state]}
      // An approval blocks a tool call. The outline separates it from a normal question.
      className={
        session.state === "waitingForApproval"
          ? "rounded-md border border-warning bg-warning/15 px-1.5 py-0.5 font-medium"
          : undefined
      }
    />
  )
}

export { SessionStatus }

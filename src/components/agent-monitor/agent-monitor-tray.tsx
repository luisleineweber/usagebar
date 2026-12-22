import { useId } from "react"

import { SessionStatus } from "@/components/agent-monitor/session-status"
import { Button } from "@/components/ui/button"
import { ListRow } from "@/components/ui/list-row"
import { SectionHeader } from "@/components/ui/section-header"
import {
  AGENT_LABELS,
  DEFAULT_STALE_AFTER_MS,
  buildSessionTrees,
  describeSummary,
  formatLastActivity,
  summarizeSessions,
  type AgentMonitorData,
  type SessionTree,
  type SessionView,
} from "@/lib/agent-monitor"

const TRAY_LIMIT = 3

/** The row stands for the whole tree, so it shows the member that set the phase of the tree. */
function getLeadingMember(tree: SessionTree): SessionView {
  if (tree.phase === tree.treePhase) return tree
  return tree.subagents.find((subagent) => subagent.phase === tree.treePhase) ?? tree
}

function describeData(
  data: AgentMonitorData,
  trees: readonly SessionTree[],
  nowMs: number
): string {
  switch (data.state) {
    case "loading":
      return "Loading agent sessions"
    case "off":
      return "Monitoring is off"
    case "ready":
      return describeSummary(summarizeSessions(trees))
    case "error":
      return data.retained
        ? `Update failed. Last update ${formatLastActivity(data.retained.observedAtMs, nowMs)}.`
        : "Agent sessions did not load"
  }
}

/** Compact block for the tray panel. It lists open sessions only and links to the full view. */
function AgentMonitorTray({
  data,
  nowMs,
  staleAfterMs = DEFAULT_STALE_AFTER_MS,
  onOpen,
}: {
  data: AgentMonitorData
  nowMs: number
  staleAfterMs?: number
  onOpen: () => void
}) {
  const headingId = useId()
  // After a failed update, old states are not current. The full view shows them with their age.
  const trees = data.state === "ready" ? buildSessionTrees(data.sessions, nowMs, staleAfterMs) : []
  const open = trees.filter((tree) => tree.treePhase === "attention" || tree.treePhase === "active")
  const visible = open.slice(0, TRAY_LIMIT)
  const hiddenCount = open.length - visible.length

  return (
    <section aria-labelledby={headingId} className="min-w-0">
      <SectionHeader
        id={headingId}
        title="Agents"
        className="px-3"
        action={
          <Button type="button" variant="ghost" size="xs" onClick={onOpen}>
            {hiddenCount > 0 ? `Open (${hiddenCount} more)` : "Open"}{" "}
            <span className="sr-only">agent sessions</span>
          </Button>
        }
      />
      <p role="status" className="px-3 text-xs text-muted-foreground tabular-nums">
        {describeData(data, trees, nowMs)}
      </p>
      {visible.length > 0 ? (
        <ul className="mt-1">
          {visible.map((tree) => {
            const member = getLeadingMember(tree)
            const agent = AGENT_LABELS[tree.agent]
            return (
              <ListRow
                key={tree.key}
                className="py-1"
                title={tree.project ?? "Project not reported"}
                description={
                  member === tree && !member.parentMissing ? agent : `${agent} subagent`
                }
                trailing={<SessionStatus session={member} />}
              />
            )
          })}
        </ul>
      ) : null}
    </section>
  )
}

export { AgentMonitorTray }

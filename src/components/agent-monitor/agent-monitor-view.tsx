import { useId, useState } from "react"

import { SessionRow, type SessionRowOptions } from "@/components/agent-monitor/session-row"
import { Button } from "@/components/ui/button"
import { FilterToggle } from "@/components/ui/filter-control"
import { SectionHeader } from "@/components/ui/section-header"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/state-message"
import {
  DEFAULT_STALE_AFTER_MS,
  buildSessionTrees,
  describeSummary,
  formatLastActivity,
  groupSessions,
  summarizeSessions,
  treeNeedsAttention,
  type AgentMonitorData,
  type AgentMonitorSession,
  type SessionGroup,
  type SessionGrouping,
} from "@/lib/agent-monitor"

const GROUPINGS = [
  { value: "status", label: "Status" },
  { value: "project", label: "Project" },
  { value: "agent", label: "Agent" },
] as const satisfies readonly { value: SessionGrouping; label: string }[]

const FINISHED_LIMIT = 5

function SessionGroupSection({
  group,
  ...rowOptions
}: SessionRowOptions & { group: SessionGroup }) {
  const headingId = useId()
  const [showAll, setShowAll] = useState(false)
  const canLimit = group.id === "phase:finished" && group.trees.length > FINISHED_LIMIT
  const trees = canLimit && !showAll ? group.trees.slice(0, FINISHED_LIMIT) : group.trees

  return (
    <section aria-labelledby={headingId}>
      <SectionHeader id={headingId} level={3} title={group.title} className="px-3" />
      <ul className="mt-1 divide-y">
        {trees.map((tree) => (
          <SessionRow
            key={tree.key}
            tree={tree}
            titleBy={group.id.startsWith("project:") ? "agent" : "project"}
            {...rowOptions}
          />
        ))}
      </ul>
      {canLimit ? (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="mt-1 ml-1"
          onClick={() => setShowAll(!showAll)}
        >
          {showAll ? "Show fewer" : `Show ${group.trees.length - FINISHED_LIMIT} more`}
        </Button>
      ) : null}
    </section>
  )
}

function SessionList({
  sessions,
  staleAfterMs,
  ...rowOptions
}: SessionRowOptions & { sessions: readonly AgentMonitorSession[]; staleAfterMs: number }) {
  const [grouping, setGrouping] = useState<SessionGrouping>("status")
  const [attentionOnly, setAttentionOnly] = useState(false)
  const trees = buildSessionTrees(sessions, rowOptions.nowMs, staleAfterMs)
  const attentionTrees = trees.filter(treeNeedsAttention)
  const groups = groupSessions(attentionOnly ? attentionTrees : trees, grouping)

  if (trees.length === 0) {
    return (
      <EmptyState
        title="No agent sessions"
        description="A session appears here after its next event. Sessions that already run need a new event too."
      />
    )
  }

  return (
    <div className="space-y-4">
      <p role="status" className="px-3 text-xs text-muted-foreground tabular-nums">
        {describeSummary(summarizeSessions(trees))}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2 px-3">
        <SegmentedControl
          label="Group sessions by"
          value={grouping}
          options={GROUPINGS}
          onValueChange={setGrouping}
          // Equal widths cut off the longest label.
          className="*:flex-auto"
        />
        <FilterToggle
          label={`Needs attention (${attentionTrees.length})`}
          pressed={attentionOnly}
          onPressedChange={setAttentionOnly}
        />
      </div>
      {groups.length === 0 ? (
        <EmptyState
          title="No session needs your attention"
          action={{ label: "Show all sessions", onClick: () => setAttentionOnly(false) }}
        />
      ) : (
        groups.map((group) => <SessionGroupSection key={group.id} group={group} {...rowOptions} />)
      )}
      <p className="px-3 text-xs text-muted-foreground">
        Usage per session is not available. Agents report tokens for single requests only.
        {rowOptions.focus
          ? null
          : " UsageBar cannot open an agent window, because hooks do not identify it."}
      </p>
    </div>
  )
}

/** Full list of agent sessions. The caller owns the clock, the data, and the hook setup page. */
function AgentMonitorView({
  data,
  staleAfterMs = DEFAULT_STALE_AFTER_MS,
  onOpenSetup,
  onRetry,
  ...rowOptions
}: SessionRowOptions & {
  data: AgentMonitorData
  staleAfterMs?: number
  onOpenSetup: () => void
  onRetry: () => void
}) {
  const headingId = useId()

  return (
    <section aria-labelledby={headingId} className="min-w-0 space-y-4">
      <SectionHeader
        id={headingId}
        title="Agents"
        className="px-3"
        action={
          data.state === "off" ? null : (
            <Button type="button" variant="ghost" size="xs" onClick={onOpenSetup}>
              Manage hooks
            </Button>
          )
        }
      />
      {data.state === "loading" ? (
        <LoadingState label="Loading agent sessions" className="px-3" />
      ) : null}
      {data.state === "off" ? (
        <EmptyState
          title="Agent monitoring is off"
          description="Add hooks to Claude Code or Codex to see which sessions work and which wait for you."
          action={{ label: "Set up monitoring", onClick: onOpenSetup }}
        />
      ) : null}
      {data.state === "error" ? (
        <ErrorState
          title="Agent sessions did not load"
          message={data.message}
          lastSuccessLabel={
            data.retained
              ? `This list is from the last update, ${formatLastActivity(data.retained.observedAtMs, rowOptions.nowMs)}. Its times are relative to that update.`
              : undefined
          }
          action={{ label: "Try again", onClick: onRetry }}
        />
      ) : null}
      {data.state === "ready" ? (
        <SessionList sessions={data.sessions} staleAfterMs={staleAfterMs} {...rowOptions} />
      ) : null}
      {/* A failed load proves nothing after the last snapshot, so its clock stops there. */}
      {data.state === "error" && data.retained ? (
        <SessionList
          sessions={data.retained.sessions}
          staleAfterMs={staleAfterMs}
          {...rowOptions}
          nowMs={data.retained.observedAtMs}
        />
      ) : null}
    </section>
  )
}

export { AgentMonitorView }

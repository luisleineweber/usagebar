import type { ReactNode } from "react"

import { SessionStatus } from "@/components/agent-monitor/session-status"
import { Button } from "@/components/ui/button"
import { ListRow } from "@/components/ui/list-row"
import {
  AGENT_LABELS,
  formatLastActivity,
  formatSessionDuration,
  type AgentKind,
  type SessionTree,
  type SessionView,
} from "@/lib/agent-monitor"

/** Only pass sessions whose window the backend identified. Focus always needs a user action. */
export type SessionFocus = {
  keys: ReadonlySet<string>
  onFocus: (sessionKey: string) => void
}

export type SessionRowOptions = {
  nowMs: number
  focus?: SessionFocus
  renderAgentIcon?: (agent: AgentKind) => ReactNode
}

/** An ID can start with a timestamp, so subagents that start together differ only at the end. */
function shortId(id: string): string {
  return id.length > 12 ? id.slice(-8) : id
}

/** ListRow truncates its description. These values appear nowhere else, so they wrap instead. */
function SessionFacts({ session, agent }: { session: SessionView; agent?: string }) {
  const facts = [
    agent,
    session.durationMs === null ? "Duration unknown" : formatSessionDuration(session.durationMs),
    session.model ?? "Model not reported",
    session.parentMissing && "Subagent, parent not tracked",
  ]
  return (
    <span className="block break-words whitespace-normal tabular-nums">
      {facts.filter(Boolean).join(" · ")}
    </span>
  )
}

function SessionTrailing({ session, nowMs }: { session: SessionView; nowMs: number }) {
  return (
    <>
      <SessionStatus session={session} />
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
        <span className="sr-only">Last activity </span>
        {formatLastActivity(session.lastActivityMs, nowMs)}
      </span>
    </>
  )
}

function SubagentList({
  label,
  subagents,
  nowMs,
}: {
  label: string
  subagents: readonly SessionView[]
  nowMs: number
}) {
  return (
    <ul aria-label={label}>
      {subagents.map((subagent) => (
        <ListRow
          key={subagent.key}
          className="py-1 pr-0"
          title={`Subagent ${shortId(subagent.sessionId)}`}
          description={<SessionFacts session={subagent} />}
          trailing={<SessionTrailing session={subagent} nowMs={nowMs} />}
        />
      ))}
    </ul>
  )
}

function SessionRow({
  tree,
  titleBy = "project",
  nowMs,
  focus,
  renderAgentIcon,
}: SessionRowOptions & {
  tree: SessionTree
  /** Use the agent as the title when the group already names the project. */
  titleBy?: "project" | "agent"
}) {
  const project = tree.project ?? "Project not reported"
  const agent = AGENT_LABELS[tree.agent]
  const title = titleBy === "project" ? project : agent
  const open = tree.subagents.filter((subagent) => subagent.phase !== "finished")
  const finished = tree.subagents.filter((subagent) => subagent.phase === "finished")

  return (
    <ListRow
      icon={renderAgentIcon?.(tree.agent)}
      title={title}
      description={
        <SessionFacts session={tree} agent={titleBy === "project" ? agent : undefined} />
      }
      trailing={
        <>
          <SessionTrailing session={tree} nowMs={nowMs} />
          {focus?.keys.has(tree.key) ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => focus.onFocus(tree.key)}
            >
              Show window{" "}
              <span className="sr-only">
                of {project}, {agent}
              </span>
            </Button>
          ) : null}
        </>
      }
    >
      {tree.subagents.length > 0 ? (
        <div className="pl-4">
          {open.length > 0 ? (
            <SubagentList label={`Open subagents of ${title}`} subagents={open} nowMs={nowMs} />
          ) : null}
          {finished.length > 0 ? (
            <details>
              <summary className="min-h-6 cursor-pointer rounded-sm px-3 py-1 text-xs text-muted-foreground hover:text-foreground">
                Finished subagents ({finished.length})
              </summary>
              <SubagentList
                label={`Finished subagents of ${title}`}
                subagents={finished}
                nowMs={nowMs}
              />
            </details>
          ) : null}
        </div>
      ) : null}
    </ListRow>
  )
}

export { SessionRow }

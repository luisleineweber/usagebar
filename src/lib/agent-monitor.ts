import { formatCompactDuration } from "@/lib/pace-tooltip"

export type AgentKind = "claudeCode" | "codex"

export type AgentSessionState =
  | "unknown"
  | "starting"
  | "idle"
  | "working"
  | "waitingForInput"
  | "waitingForApproval"
  | "completed"
  | "failed"
  | "disconnected"

/** Serialized `Session` from src-tauri/src/agent_monitor/mod.rs. Rust writes absent values as null. */
export type AgentMonitorSession = {
  agent: AgentKind
  sessionId: string
  parentSessionId: string | null
  project: string | null
  /** Raw path. Never render it. */
  workingDirectory: string | null
  model: string | null
  /** Tokens of the latest request only. Never present them as session usage. */
  lastAttempt: {
    inputTokens: number | null
    outputTokens: number | null
    totalTokens: number | null
  } | null
  startedAtMs: number | null
  lastActivityMs: number
  completedAtMs: number | null
  state: AgentSessionState
}

export type AgentMonitorData =
  | { state: "loading" }
  /** No agent has monitoring enabled. */
  | { state: "off" }
  | { state: "ready"; sessions: readonly AgentMonitorSession[] }
  | {
      state: "error"
      message: string
      /** Last snapshot that loaded. Omit it when none did. */
      retained?: { sessions: readonly AgentMonitorSession[]; observedAtMs: number }
    }

export type AttentionKind = "approval" | "input" | "failed"
/** `unconfirmed` is an approval request without recent events. It can still be open. */
export type SessionPhase = "attention" | "unconfirmed" | "active" | "stale" | "finished"

export type SessionView = {
  key: string
  sessionId: string
  agent: AgentKind
  project: string | null
  model: string | null
  state: AgentSessionState
  /** Phase of this session alone. */
  phase: SessionPhase
  /** Reported need for the user. It stays set when the session is stale. */
  attention: AttentionKind | null
  /** null when the hooks did not see the session start. */
  durationMs: number | null
  lastActivityMs: number
  /** A subagent whose parent is not in the snapshot. */
  parentMissing: boolean
}

export type SessionTree = SessionView & {
  /** Most urgent phase of the session and its subagents. */
  treePhase: SessionPhase
  subagents: SessionView[]
}

export type SessionSummary = Record<AttentionKind, number> & {
  unconfirmedApproval: number
  active: number
  stale: number
}
export type SessionGrouping = "status" | "project" | "agent"
export type SessionGroup = { id: string; title: string; trees: SessionTree[] }

export const AGENT_LABELS = {
  claudeCode: "Claude Code",
  codex: "Codex",
} satisfies Record<AgentKind, string>

/** A long tool call sends no events, so a shorter limit would mark healthy sessions as silent. */
export const DEFAULT_STALE_AFTER_MS = 30 * 60 * 1000

const PHASES = ["attention", "unconfirmed", "active", "stale", "finished"] as const
const ATTENTION_KINDS = ["approval", "input", "failed"] as const
const PHASE_TITLES = {
  attention: "Needs attention",
  unconfirmed: "Approval unconfirmed",
  active: "Active",
  stale: "No recent activity",
  finished: "Recently finished",
} satisfies Record<SessionPhase, string>

const STATES = {
  waitingForApproval: { phase: "attention", attention: "approval" },
  waitingForInput: { phase: "attention", attention: "input" },
  failed: { phase: "attention", attention: "failed" },
  starting: { phase: "active", attention: null },
  working: { phase: "active", attention: null },
  idle: { phase: "active", attention: null },
  unknown: { phase: "stale", attention: null },
  completed: { phase: "finished", attention: null },
  disconnected: { phase: "finished", attention: null },
} satisfies Record<AgentSessionState, { phase: SessionPhase; attention: AttentionKind | null }>

/** A subagent ID is unique only within its agent and parent session. */
function sessionKey(agent: AgentKind, rootId: string, childId: string | null): string {
  return JSON.stringify([agent, rootId, childId])
}

function getDurationMs(
  session: AgentMonitorSession,
  phase: SessionPhase,
  nowMs: number
): number | null {
  if (session.startedAtMs === null) return null
  // Without recent events, the time since the last one is not proven session time.
  const ended =
    phase === "unconfirmed" ||
    phase === "stale" ||
    phase === "finished" ||
    session.state === "failed"
  const endMs = ended ? (session.completedAtMs ?? session.lastActivityMs) : nowMs
  return endMs >= session.startedAtMs ? endMs - session.startedAtMs : null
}

function toView(
  session: AgentMonitorSession,
  parent: AgentMonitorSession | undefined,
  nowMs: number,
  staleAfterMs: number
): SessionView {
  // A subagent runs inside its parent, so it cannot outlive a disconnect of the parent.
  const endedWithParent =
    parent?.state === "disconnected" &&
    parent.lastActivityMs >= session.lastActivityMs &&
    session.state !== "completed"
  const state = endedWithParent ? "disconnected" : session.state
  const reported = STATES[state]
  // Same rule as Session::stale in Rust: an ended or failed session does not become stale.
  const isStale =
    reported.phase !== "finished" &&
    state !== "failed" &&
    nowMs - session.lastActivityMs >= staleAfterMs
  // An approval blocks the agent, so silence does not prove that it was answered.
  const canStillBlock = state === "waitingForApproval" && parent?.state !== "disconnected"
  const phase = isStale ? (canStillBlock ? "unconfirmed" : "stale") : reported.phase
  return {
    key:
      session.parentSessionId === null
        ? sessionKey(session.agent, session.sessionId, null)
        : sessionKey(session.agent, session.parentSessionId, session.sessionId),
    sessionId: session.sessionId,
    agent: session.agent,
    project: session.project,
    model: session.model,
    state,
    phase,
    attention: reported.attention,
    durationMs: getDurationMs(session, phase, nowMs),
    lastActivityMs: session.lastActivityMs,
    parentMissing: session.parentSessionId !== null && parent === undefined,
  }
}

function attentionRank(views: readonly SessionView[]): number {
  const ranks = views
    .filter((view) => view.phase === "attention")
    .map((view) => ATTENTION_KINDS.findIndex((kind) => kind === view.attention))
  return Math.min(...ranks, ATTENTION_KINDS.length)
}

function comparePhases(a: SessionPhase, b: SessionPhase): number {
  return PHASES.indexOf(a) - PHASES.indexOf(b)
}

/** Order of two sessions in the same phase. */
function compareWithinPhase(a: SessionView, b: SessionView, phase: SessionPhase): number {
  const byKey = a.key < b.key ? -1 : 1
  // The session that waits longest comes first.
  if (phase === "attention") return a.lastActivityMs - b.lastActivityMs || byKey
  // Active sessions send events all the time. Start order keeps their rows in place.
  if (phase === "active") return (b.durationMs ?? -1) - (a.durationMs ?? -1) || byKey
  return b.lastActivityMs - a.lastActivityMs || byKey
}

function members(tree: SessionTree): SessionView[] {
  return [tree, ...tree.subagents]
}

/** Attaches subagents to their parents and sorts the most urgent sessions first. */
export function buildSessionTrees(
  sessions: readonly AgentMonitorSession[],
  nowMs: number,
  staleAfterMs: number
): SessionTree[] {
  const roots = new Map(
    sessions
      .filter((session) => session.parentSessionId === null)
      .map((session) => [sessionKey(session.agent, session.sessionId, null), session])
  )
  const subagentsByParent = new Map<string, SessionView[]>()
  const topLevel: SessionView[] = []
  for (const session of sessions) {
    const parentKey =
      session.parentSessionId === null
        ? null
        : sessionKey(session.agent, session.parentSessionId, null)
    const parent = parentKey === null ? undefined : roots.get(parentKey)
    const view = toView(session, parent, nowMs, staleAfterMs)
    if (parentKey === null || parent === undefined) topLevel.push(view)
    else subagentsByParent.set(parentKey, [...(subagentsByParent.get(parentKey) ?? []), view])
  }

  return topLevel
    .map((view): SessionTree => {
      const subagents = (subagentsByParent.get(view.key) ?? []).sort(
        (a, b) =>
          comparePhases(a.phase, b.phase) ||
          attentionRank([a]) - attentionRank([b]) ||
          compareWithinPhase(a, b, a.phase)
      )
      // Other silent subagents say nothing about their parent, so they do not move the tree.
      const treePhase =
        (["attention", "unconfirmed", "active"] as const).find((phase) =>
          [view, ...subagents].some((member) => member.phase === phase)
        ) ?? view.phase
      return { ...view, treePhase, subagents }
    })
    .sort(
      (a, b) =>
        comparePhases(a.treePhase, b.treePhase) ||
        attentionRank(members(a)) - attentionRank(members(b)) ||
        compareWithinPhase(a, b, a.treePhase)
    )
}

/** Includes silent sessions that last asked for the user, because the request can still be open. */
export function treeNeedsAttention(tree: SessionTree): boolean {
  return members(tree).some((member) => member.attention !== null)
}

/** Attention counts include subagents. The other counts are top-level sessions. */
export function summarizeSessions(trees: readonly SessionTree[]): SessionSummary {
  const all = trees.flatMap(members)
  const waiting = all.filter((member) => member.phase === "attention")
  const countKind = (kind: AttentionKind) =>
    waiting.filter((member) => member.attention === kind).length
  return {
    approval: countKind("approval"),
    input: countKind("input"),
    failed: countKind("failed"),
    unconfirmedApproval: all.filter((member) => member.phase === "unconfirmed").length,
    active: trees.filter((tree) => tree.treePhase === "active").length,
    stale: trees.filter((tree) => tree.treePhase === "stale").length,
  }
}

/** One line for the tray panel or the tray tooltip. */
export function describeSummary(summary: SessionSummary): string {
  const parts = [
    summary.approval > 0 && `${summary.approval} waiting for approval`,
    summary.input > 0 && `${summary.input} waiting for input`,
    summary.failed > 0 && `${summary.failed} failed`,
    summary.unconfirmedApproval > 0 &&
      `${summary.unconfirmedApproval} ${summary.unconfirmedApproval === 1 ? "approval" : "approvals"} unconfirmed`,
    summary.active > 0 && `${summary.active} active`,
    summary.stale > 0 && `${summary.stale} without recent activity`,
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(" · ") : "No active agents"
}

export function groupSessions(
  trees: readonly SessionTree[],
  grouping: SessionGrouping
): SessionGroup[] {
  const groups = new Map<string, SessionGroup>()
  for (const tree of trees) {
    let id = `phase:${tree.treePhase}`
    let title: string = PHASE_TITLES[tree.treePhase]
    // Finished sessions keep their own group, so they never hide open work.
    if (tree.treePhase !== "finished" && grouping === "project") {
      id = tree.project === null ? "project-missing" : `project:${tree.project}`
      title = tree.project ?? "Project not reported"
    } else if (tree.treePhase !== "finished" && grouping === "agent") {
      id = `agent:${tree.agent}`
      title = AGENT_LABELS[tree.agent]
    }
    const group = groups.get(id)
    if (group) group.trees.push(tree)
    else groups.set(id, { id, title, trees: [tree] })
  }
  return [...groups.values()]
}

export function formatSessionDuration(durationMs: number): string {
  const totalSeconds = Math.floor(durationMs / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  if (minutes === 0) return `${totalSeconds}s`
  if (minutes < 60) return `${minutes}m ${totalSeconds % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

export function formatLastActivity(lastActivityMs: number, nowMs: number): string {
  const elapsedMs = nowMs - lastActivityMs
  return elapsedMs < 60_000 ? "just now" : `${formatCompactDuration(elapsedMs)} ago`
}

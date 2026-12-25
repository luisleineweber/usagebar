import { describe, expect, it } from "vitest"

import {
  DEFAULT_STALE_AFTER_MS,
  buildSessionTrees,
  describeSummary,
  formatLastActivity,
  formatSessionDuration,
  groupSessions,
  summarizeSessions,
  treeNeedsAttention,
  type AgentMonitorSession,
} from "@/lib/agent-monitor"
import { AGENT_NOW, agentSessions } from "@/test/agent-sessions"

const s = agentSessions
const build = (...sessions: AgentMonitorSession[]) =>
  buildSessionTrees(sessions, AGENT_NOW, DEFAULT_STALE_AFTER_MS)
const ids = (trees: readonly { sessionId: string }[]) => trees.map((tree) => tree.sessionId)

describe("buildSessionTrees", () => {
  it("puts actionable sessions first, with approvals before input and failures", () => {
    const trees = build(
      s.completed,
      s.disconnected,
      s.working,
      s.staleApproval,
      s.failed,
      s.input,
      s.approval
    )
    expect(ids(trees)).toEqual([
      "claude-usagebar",
      "codex-pokemon",
      "claude-failed",
      "claude-stale",
      "codex-dashboard",
      "claude-vinyl",
      "codex-ended",
    ])
  })

  it("puts the session that waits longest first", () => {
    const later = { ...s.approval, sessionId: "later", lastActivityMs: AGENT_NOW - 1000 }
    expect(ids(build(later, s.approval))).toEqual(["claude-usagebar", "later"])
  })

  it("keeps the order of active sessions when a new event arrives", () => {
    const newer = { ...s.working, sessionId: "newer", startedAtMs: AGENT_NOW - 60_000 }
    const before = ids(build(newer, s.working, s.unreported))
    const after = ids(
      build({ ...newer, lastActivityMs: AGENT_NOW }, { ...s.unreported }, { ...s.working })
    )
    expect(before).toEqual(["codex-dashboard", "newer", "codex-unreported"])
    expect(after).toEqual(before)
  })

  it("attaches subagents and raises the parent to the most urgent state", () => {
    const [tree] = build(s.subagentCompleted, s.subagentWorking, s.working, s.subagentApproval)
    expect(tree).toMatchObject({ phase: "active", treePhase: "attention" })
    expect(ids(tree.subagents)).toEqual(["migrate-1", "explore-1", "tests-1"])
  })

  it("does not attach a subagent to another agent with the same session ID", () => {
    const trees = build({ ...s.working, agent: "claudeCode" }, s.subagentWorking)
    expect(trees).toHaveLength(2)
    expect(trees.find((tree) => tree.sessionId === "explore-1")?.parentMissing).toBe(true)
  })

  it("keeps equal subagent IDs of two parents apart", () => {
    const trees = build(s.working, { ...s.working, sessionId: "second" }, s.subagentWorking, {
      ...s.subagentWorking,
      parentSessionId: "second",
    })
    const keys = trees.flatMap((tree) => tree.subagents.map((subagent) => subagent.key))
    expect(new Set(keys).size).toBe(2)
  })

  it("ends open subagents when their parent disconnects", () => {
    const parent = { ...s.working, state: "disconnected", lastActivityMs: AGENT_NOW } as const
    const [tree] = build(parent, s.subagentApproval, s.subagentCompleted)
    expect(tree.treePhase).toBe("finished")
    expect(tree.subagents.map((subagent) => subagent.state).sort()).toEqual([
      "completed",
      "disconnected",
    ])
    expect(treeNeedsAttention(tree)).toBe(false)
  })

  it("does not reopen a finished parent for a silent subagent", () => {
    const parent = { ...s.completed, agent: "codex", sessionId: "codex-dashboard" } as const
    const silent = { ...s.subagentWorking, lastActivityMs: s.staleApproval.lastActivityMs }
    expect(build(parent, silent)[0].treePhase).toBe("finished")
  })
})

describe("staleness", () => {
  it.each([
    [DEFAULT_STALE_AFTER_MS - 1, "attention"],
    [DEFAULT_STALE_AFTER_MS, "unconfirmed"],
    [DEFAULT_STALE_AFTER_MS + 1, "unconfirmed"],
  ] as const)("maps an approval that is silent for %d ms to %s", (silence, phase) => {
    const [tree] = build({ ...s.approval, lastActivityMs: AGENT_NOW - silence })
    expect(tree).toMatchObject({ phase, treePhase: phase })
  })

  it.each(["waitingForInput", "working", "starting", "idle"] as const)(
    "maps a silent %s session to stale",
    (state) => {
      expect(build({ ...s.staleApproval, state })[0].phase).toBe("stale")
    }
  )

  it("raises an active parent for an unconfirmed approval of a subagent", () => {
    const silent = { ...s.subagentApproval, lastActivityMs: s.staleApproval.lastActivityMs }
    const trees = build(s.working, silent)
    expect(trees[0]).toMatchObject({ phase: "active", treePhase: "unconfirmed" })
    expect(describeSummary(summarizeSessions(trees))).toBe("1 approval unconfirmed")
  })

  it.each([0, 45 * 60_000])(
    "drops an unconfirmed approval when its parent disconnected %d ms after it",
    (delay) => {
      const silent = { ...s.subagentApproval, lastActivityMs: AGENT_NOW - 60 * 60_000 }
      const parent = {
        ...s.disconnected,
        sessionId: "codex-dashboard",
        lastActivityMs: silent.lastActivityMs + delay,
      }
      expect(build(parent, silent)[0].treePhase).toBe("finished")
    }
  )

  it("drops an unconfirmed approval when the disconnect of its parent has an older time", () => {
    const parent = {
      ...s.disconnected,
      sessionId: "codex-dashboard",
      lastActivityMs: AGENT_NOW - 90 * 60_000,
    }
    const silent = { ...s.subagentApproval, lastActivityMs: AGENT_NOW - 60 * 60_000 }
    expect(build(parent, silent)[0].treePhase).toBe("finished")
  })

  it.each(["completed", "failed", "disconnected"] as const)("does not apply to %s", (state) => {
    const [tree] = build({ ...s.staleApproval, state })
    expect(tree.phase).not.toBe("stale")
  })

  it("keeps a silent approval in the attention filter, but not in the confirmed count", () => {
    const trees = build(s.staleApproval)
    expect(treeNeedsAttention(trees[0])).toBe(true)
    expect(summarizeSessions(trees)).toMatchObject({
      approval: 0,
      unconfirmedApproval: 1,
      stale: 0,
    })
  })
})

describe("duration", () => {
  it.each([
    ["working", "12m 34s"],
    ["approval", "4m 21s"],
    ["completed", "18m 42s"],
    ["failed", "5m 0s"],
    // Counting stops at the last event.
    ["staleApproval", "15m 0s"],
    ["disconnected", "10m 0s"],
  ] as const)("shows the time of the %s session", (name, text) => {
    expect(formatSessionDuration(build(s[name])[0].durationMs ?? Number.NaN)).toBe(text)
  })

  it("is null when the start is missing or after the end", () => {
    expect(build(s.unreported)[0].durationMs).toBeNull()
    expect(build({ ...s.working, startedAtMs: AGENT_NOW + 1 })[0].durationMs).toBeNull()
  })

  it.each([
    [0, "0s"],
    [59_999, "59s"],
    [3_600_000, "1h 0m"],
    [90_000_000, "25h 0m"],
  ])("formats %d ms as %s", (durationMs, text) => {
    expect(formatSessionDuration(durationMs)).toBe(text)
  })

  it.each([
    [-5000, "just now"],
    [59_999, "just now"],
    [60_000, "1m ago"],
  ])("formats an event %d ms ago as %s", (elapsedMs, text) => {
    expect(formatLastActivity(AGENT_NOW - elapsedMs, AGENT_NOW)).toBe(text)
  })
})

describe("summary and groups", () => {
  it("counts attention per subagent and active work per session", () => {
    const trees = build(s.working, s.subagentApproval, s.approval, s.unreported, s.completed)
    const summary = summarizeSessions(trees)
    expect(summary).toEqual({
      approval: 2,
      input: 0,
      failed: 0,
      unconfirmedApproval: 0,
      active: 1,
      stale: 0,
    })
    expect(describeSummary(summary)).toBe("2 waiting for approval · 1 active")
  })

  it("does not call finished sessions active", () => {
    expect(describeSummary(summarizeSessions(build(s.completed)))).toBe("No active agents")
  })

  it("groups by project and keeps finished and unnamed sessions apart", () => {
    const second = { ...s.approval, project: "luis-dashboard" }
    const groups = groupSessions(build(s.working, second, s.unreported, s.completed), "project")
    expect(groups.map((group) => [group.title, group.trees.length])).toEqual([
      ["luis-dashboard", 2],
      ["Project not reported", 1],
      ["Recently finished", 1],
    ])
  })

  it("does not merge a project with the name of a fallback group", () => {
    const named = { ...s.working, project: "Project not reported" }
    expect(groupSessions(build(named, s.unreported), "project")).toHaveLength(2)
  })

  it("groups by agent", () => {
    const groups = groupSessions(build(s.working, s.approval, s.input), "agent")
    expect(groups.map((group) => [group.title, group.trees.length])).toEqual([
      ["Claude Code", 1],
      ["Codex", 2],
    ])
  })
})

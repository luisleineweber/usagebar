import type { AgentMonitorSession } from "../lib/agent-monitor"

export const AGENT_NOW = Date.parse("2026-06-01T10:00:00Z")

const ago = (minutes: number, seconds = 0) => AGENT_NOW - minutes * 60_000 - seconds * 1000

const working: AgentMonitorSession = {
  agent: "codex",
  sessionId: "codex-dashboard",
  parentSessionId: null,
  project: "luis-dashboard",
  workingDirectory: null,
  model: "gpt-5",
  lastAttempt: { inputTokens: 1200, outputTokens: 340, totalTokens: 1540 },
  startedAtMs: ago(12, 34),
  lastActivityMs: ago(0, 5),
  completedAtMs: null,
  state: "working",
}

const claude: AgentMonitorSession = {
  ...working,
  agent: "claudeCode",
  model: "claude-opus-5-5",
  lastAttempt: null,
}

const subagent: AgentMonitorSession = { ...working, parentSessionId: "codex-dashboard" }

/** Synthetic sessions in the JSON shape of `Session` in src-tauri/src/agent_monitor/mod.rs. */
export const agentSessions = {
  working,
  approval: {
    ...claude,
    sessionId: "claude-usagebar",
    project: "UsageBar",
    startedAtMs: ago(4, 21),
    lastActivityMs: ago(2),
    state: "waitingForApproval",
  },
  input: {
    ...working,
    sessionId: "codex-pokemon",
    project: "Pokemon Planner",
    startedAtMs: ago(5, 15),
    lastActivityMs: ago(3),
    state: "waitingForInput",
  },
  completed: {
    ...claude,
    sessionId: "claude-vinyl",
    project: "Vinyl Match",
    startedAtMs: ago(23, 42),
    lastActivityMs: ago(5),
    completedAtMs: ago(5),
    state: "completed",
  },
  failed: {
    ...claude,
    sessionId: "claude-failed",
    project: "Recipe Box",
    startedAtMs: ago(9),
    lastActivityMs: ago(4),
    completedAtMs: ago(4),
    state: "failed",
  },
  /** The hooks were added while this session was already running. */
  unreported: {
    ...working,
    sessionId: "codex-unreported",
    project: null,
    model: null,
    startedAtMs: null,
  },
  staleApproval: {
    ...claude,
    sessionId: "claude-stale",
    project: "Garden Notes",
    startedAtMs: ago(60),
    lastActivityMs: ago(45),
    state: "waitingForApproval",
  },
  disconnected: {
    ...working,
    sessionId: "codex-ended",
    project: "Archive Tool",
    startedAtMs: ago(50),
    lastActivityMs: ago(40),
    state: "disconnected",
  },
  subagentWorking: {
    ...subagent,
    sessionId: "explore-1",
    startedAtMs: ago(3),
    lastActivityMs: ago(0, 2),
  },
  subagentApproval: {
    ...subagent,
    sessionId: "migrate-1",
    startedAtMs: ago(2),
    lastActivityMs: ago(1),
    state: "waitingForApproval",
  },
  subagentCompleted: {
    ...subagent,
    sessionId: "tests-1",
    startedAtMs: ago(8),
    lastActivityMs: ago(6),
    completedAtMs: ago(6),
    state: "completed",
  },
} satisfies Record<string, AgentMonitorSession>

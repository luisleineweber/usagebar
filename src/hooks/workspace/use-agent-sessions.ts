import { useLiveResource } from "@/hooks/use-live-resource"
import type { AgentMonitorData } from "@/lib/agent-monitor"
import { AGENT_SESSIONS_CHANGED_EVENT, getAgentSessions } from "@/lib/workspace-ipc"

const EVENTS = [AGENT_SESSIONS_CHANGED_EVENT]

export function useAgentSessions(enabled: boolean): {
  data: AgentMonitorData
  reload: () => Promise<void>
} {
  const { state, reload } = useLiveResource({ load: getAgentSessions, events: EVENTS, enabled })
  if (state.status === "loading") return { data: { state: "loading" }, reload }
  if (state.status === "ready") return { data: state.data, reload }

  const { message, retained } = state
  return {
    data: {
      state: "error",
      message,
      retained:
        retained?.data.state === "ready"
          ? { sessions: retained.data.sessions, observedAtMs: retained.loadedAtMs }
          : undefined,
    },
    reload,
  }
}

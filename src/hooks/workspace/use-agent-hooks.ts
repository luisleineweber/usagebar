import { useCallback, useEffect, useRef, useState } from "react"

import type { AgentHookSetup } from "@/components/agent-monitor/hook-setup"
import type { AgentKind } from "@/lib/agent-monitor"
import { getErrorMessage } from "@/lib/error-utils"
import { getAgentHooks, setAgentHooks, type AgentHooksPayload } from "@/lib/workspace-ipc"

const AGENTS = ["claudeCode", "codex"] as const satisfies readonly AgentKind[]

function toSetup({ agent, status, configPath, error }: AgentHooksPayload): AgentHookSetup {
  return { agent, status, configPath, error: error ?? undefined }
}

export function useAgentHooks(onChanged: () => void) {
  const [agents, setAgents] = useState<AgentHookSetup[]>(() =>
    AGENTS.map((agent) => ({ agent, status: "checking", configPath: "" }))
  )
  const requests = useRef({ claudeCode: 0, codex: 0 })

  const update = useCallback((agent: AgentKind, patch: Partial<AgentHookSetup>) => {
    setAgents((previous) =>
      previous.map((setup) => (setup.agent === agent ? { ...setup, ...patch } : setup))
    )
  }, [])

  const check = useCallback(
    async (agent: AgentKind) => {
      const id = ++requests.current[agent]
      update(agent, { status: "checking", error: undefined })
      let patch: Partial<AgentHookSetup>
      try {
        patch = toSetup(await getAgentHooks(agent))
      } catch (error) {
        patch = { status: "unknown", error: getErrorMessage(error, "Unknown error") }
      }
      if (requests.current[agent] === id) update(agent, patch)
    },
    [update]
  )

  const change = useCallback(
    async (agent: AgentKind, enabled: boolean) => {
      const id = ++requests.current[agent]
      update(agent, { pending: enabled ? "adding" : "removing", error: undefined })
      let patch: Partial<AgentHookSetup>
      try {
        patch = toSetup(await setAgentHooks(agent, enabled))
      } catch (error) {
        const message = getErrorMessage(error, "Unknown error")
        // The failed change can have stopped halfway, so only a new check knows the status.
        try {
          patch = { ...toSetup(await getAgentHooks(agent)), error: message }
        } catch {
          patch = { status: "unknown", error: message }
        }
      }
      if (requests.current[agent] === id) update(agent, { ...patch, pending: undefined })
      onChanged()
    },
    [onChanged, update]
  )

  useEffect(() => {
    const current = requests.current
    for (const agent of AGENTS) void check(agent)
    return () => {
      for (const agent of AGENTS) current[agent] += 1
    }
  }, [check])

  return { agents, check, change }
}

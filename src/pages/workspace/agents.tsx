import { ArrowLeft } from "lucide-react"
import { useState } from "react"

import { AgentMonitorView } from "@/components/agent-monitor/agent-monitor-view"
import { HookSetup } from "@/components/agent-monitor/hook-setup"
import { Button } from "@/components/ui/button"
import { useNowTicker } from "@/hooks/use-now-ticker"
import { useAgentHooks } from "@/hooks/workspace/use-agent-hooks"
import { useAgentSessions } from "@/hooks/workspace/use-agent-sessions"

function AgentHookPage({ onBack, onChanged }: { onBack: () => void; onChanged: () => void }) {
  const { agents, check, change } = useAgentHooks(onChanged)
  return (
    <div className="space-y-3">
      <Button type="button" variant="ghost" size="sm" onClick={onBack} autoFocus>
        <ArrowLeft aria-hidden="true" />
        Back to sessions
      </Button>
      <HookSetup
        agents={agents}
        onAdd={(agent) => void change(agent, true)}
        onRemove={(agent) => void change(agent, false)}
        onCheck={(agent) => void check(agent)}
      />
    </div>
  )
}

export default function AgentsPage({ active }: { active: boolean }) {
  const { data, reload } = useAgentSessions(active)
  const [showSetup, setShowSetup] = useState(false)
  const nowMs = useNowTicker({ enabled: active && !showSetup })

  return (
    <div className="mx-auto max-w-3xl px-1 py-4">
      {showSetup ? (
        <AgentHookPage onBack={() => setShowSetup(false)} onChanged={reload} />
      ) : (
        <AgentMonitorView
          data={data}
          nowMs={nowMs}
          onOpenSetup={() => setShowSetup(true)}
          onRetry={() => void reload()}
        />
      )}
    </div>
  )
}

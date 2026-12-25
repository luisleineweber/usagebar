import { SubscriptionsView } from "@/components/subscriptions/subscriptions-view"
import { ErrorState } from "@/components/ui/state-message"
import { useNowTicker } from "@/hooks/use-now-ticker"
import { useSubscriptions } from "@/hooks/workspace/use-subscriptions"
import { formatLastActivity } from "@/lib/agent-monitor"
import type { SubscriptionsData } from "@/lib/subscription-contract"
import { compareSubscriptionPlan } from "@/lib/workspace-ipc"

export default function SubscriptionsPage({ active }: { active: boolean }) {
  const { state, reload, save } = useSubscriptions(active)
  const nowMs = useNowTicker({ enabled: active, intervalMs: 60_000 })
  const retry = () => void reload()

  const loaded = state.status === "ready" ? state : state.status === "error" ? state.retained : null
  const data: SubscriptionsData = loaded
    ? { state: "ready", ...loaded.data }
    : state.status === "error"
      ? { state: "error", message: state.message }
      : { state: "loading" }

  return (
    <div className="mx-auto max-w-3xl space-y-3 p-4">
      {/* The view would drop an open form in its error state, so retained data keeps the view. */}
      {state.status === "error" && state.retained ? (
        <ErrorState
          title="Subscriptions could not be updated"
          message={state.message}
          lastSuccessLabel={`Last updated ${formatLastActivity(state.retained.loadedAtMs, nowMs)}`}
          action={{ label: "Try again", onClick: retry }}
        />
      ) : null}
      <SubscriptionsView
        data={data}
        accounts={loaded?.data.accounts ?? []}
        windows={loaded?.data.windows ?? []}
        nowMs={nowMs}
        onSave={save}
        onCompare={compareSubscriptionPlan}
        onRetry={retry}
      />
    </div>
  )
}

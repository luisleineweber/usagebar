import type { ReactNode } from "react"

import { AttentionSection } from "@/components/overview/attention-section"
import { CapacityRow } from "@/components/overview/capacity-row"
import { RecommendationSection } from "@/components/overview/recommendation-section"
import { ResetSchedule } from "@/components/reset-schedule"
import { SurfacePinWidget } from "@/components/surface-pin-widget"
import { SectionHeader } from "@/components/ui/section-header"
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/state-message"
import type { DisplayPluginState } from "@/hooks/app/use-app-plugin-views"
import { useNowTicker } from "@/hooks/use-now-ticker"
import { selectAttention, selectCapacity } from "@/lib/overview-presentation"
import { providerInstanceKey } from "@/lib/provider-instance"
import type { AccountLabels, HorizonChoice } from "@/lib/recommendation-presentation"
import type { RecommendationReceipt } from "@/lib/recommendation-receipt"
import { formatResetAbsoluteLabel, formatResetRelativeLabel } from "@/lib/reset-tooltip"
import type { DisplayMode, ResetTimerDisplayMode, SurfacePin, TimeFormatMode } from "@/lib/settings"
import { openSettingsWindow } from "@/lib/settings-window"
import { upcomingResets } from "@/lib/upcoming-resets"
import { useAppUiStore } from "@/stores/app-ui-store"

const NO_ACCOUNT_LABELS: AccountLabels = new Map()

type LoadError = { message: string; onRetry: () => void }

interface OverviewPageProps {
  plugins: DisplayPluginState[]
  hasResolvedViews?: boolean
  onRetryPlugin?: (pluginId: string) => void
  displayMode: DisplayMode
  resetTimerDisplayMode: ResetTimerDisplayMode
  timeFormatMode?: TimeFormatMode
  onResetTimerDisplayModeToggle?: () => void
  surfacePins?: SurfacePin[]
  /** Result of the Rust engine. Without it, the overview shows no recommendation. */
  recommendation?: RecommendationReceipt | null
  /** The last request failed. An older recommendation can still show below the error. */
  recommendationError?: LoadError
  onRecommendationHorizonChange?: (horizon: HorizonChoice) => void
  accountLabels?: AccountLabels
  accountLabelsError?: LoadError
  /** Agent activity block, including its own section and heading. */
  agentActivity?: ReactNode
}

export function OverviewPage({
  plugins,
  hasResolvedViews = true,
  onRetryPlugin,
  displayMode,
  resetTimerDisplayMode,
  timeFormatMode,
  onResetTimerDisplayModeToggle,
  surfacePins = [],
  recommendation,
  recommendationError,
  onRecommendationHorizonChange,
  accountLabels = NO_ACCOUNT_LABELS,
  accountLabelsError,
  agentActivity,
}: OverviewPageProps) {
  const nowMs = useNowTicker({ enabled: plugins.length > 0, intervalMs: 10_000 })
  const setActiveView = useAppUiStore((state) => state.setActiveView)

  if (plugins.length === 0 && !hasResolvedViews) {
    return <LoadingState label="Loading providers..." />
  }

  if (plugins.length === 0) {
    return (
      <EmptyState
        title="No active providers yet."
        description="Connect a provider to see its limits here."
        action={{
          label: "Set up a provider",
          onClick: () => {
            openSettingsWindow({ tab: "providers" }).catch(console.error)
          },
        }}
      />
    )
  }

  const providers = plugins.map((plugin) => ({
    plugin,
    capacity: selectCapacity(plugin, displayMode, nowMs),
  }))
  const attention = selectAttention(providers)
  // The attention section already says this, with the same reset times.
  const repeatsAttention =
    attention.allExhausted !== null && recommendation?.outcome === "allExhausted"

  const openable = new Set(plugins.filter((p) => !p.hiddenFromNav).map((p) => p.meta.id))
  const openProvider = (providerId: string) =>
    openable.has(providerId) ? () => setActiveView(providerId) : undefined

  const resetText = (resetsAt: string) =>
    resetTimerDisplayMode === "absolute"
      ? formatResetAbsoluteLabel(nowMs, resetsAt, timeFormatMode)
      : formatResetRelativeLabel(nowMs, resetsAt)

  return (
    <div className="space-y-4 pb-2">
      <AttentionSection attention={attention} resetText={resetText} openProvider={openProvider} />
      {recommendationError ? (
        <ErrorState
          title="The recommendation did not load"
          message={recommendationError.message}
          action={{ label: "Try again", onClick: recommendationError.onRetry }}
        />
      ) : null}
      {recommendation && !repeatsAttention ? (
        <RecommendationSection
          receipt={recommendation}
          plugins={plugins}
          accountLabels={accountLabels}
          nowMs={nowMs}
          openProvider={openProvider}
          onHorizonChange={onRecommendationHorizonChange}
        />
      ) : null}
      <section aria-labelledby="overview-capacity">
        <SectionHeader id="overview-capacity" title="Capacity" />
        {accountLabelsError ? (
          <ErrorState
            title="Account names did not load"
            message={accountLabelsError.message}
            action={{ label: "Try again", onClick: accountLabelsError.onRetry }}
            className="mt-1"
          />
        ) : null}
        <SurfacePinWidget pins={surfacePins} plugins={plugins} displayMode={displayMode} />
        <ul className="-mx-2 mt-1 space-y-1">
          {providers.map(({ plugin, capacity }) => {
            const { meta } = plugin
            const instance = plugin.instanceRef ?? { providerId: meta.id }
            return (
              <CapacityRow
                key={meta.id}
                plugin={plugin}
                capacity={capacity}
                accountLabel={accountLabels.get(providerInstanceKey(instance))}
                nowMs={nowMs}
                displayMode={displayMode}
                resetTimerDisplayMode={resetTimerDisplayMode}
                timeFormatMode={timeFormatMode}
                onResetTimerDisplayModeToggle={onResetTimerDisplayModeToggle}
                onRetry={onRetryPlugin ? () => onRetryPlugin(meta.id) : undefined}
                onSelect={openProvider(meta.id)}
              />
            )
          })}
        </ul>
      </section>
      <ResetSchedule
        windows={upcomingResets(plugins, nowMs)}
        displayMode={displayMode}
        resetText={resetText}
        openProvider={openProvider}
      />
      {agentActivity}
    </div>
  )
}

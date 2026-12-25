import { useEffect, useState } from "react"
import { useShallow } from "zustand/react/shallow"
import { OverviewPage } from "@/pages/overview"
import { ProviderDetailPage } from "@/pages/provider-detail"
import { HistoryPage } from "@/pages/history"
import { AgentMonitorTray } from "@/components/agent-monitor/agent-monitor-tray"
import { ErrorState } from "@/components/ui/state-message"
import { UsageStorageError } from "@/components/usage-storage-error"
import { useTrayInsights } from "@/hooks/app/use-tray-insights"
import { useNowTicker } from "@/hooks/use-now-ticker"
import type { AgentMonitorData } from "@/lib/agent-monitor"
import type { WorkspaceView } from "@/lib/workspace-ipc"
import type { DisplayPluginState } from "@/hooks/app/use-app-plugin-views"
import { useAppPreferencesStore } from "@/stores/app-preferences-store"
import { useAppUiStore } from "@/stores/app-ui-store"
import type { ProviderConfig } from "@/lib/provider-settings"
import type {
  AutoUpdateIntervalMinutes,
  DisplayMode,
  GlobalShortcut,
  ResetTimerDisplayMode,
  ThemeMode,
  TimeFormatMode,
} from "@/lib/settings"

type AppContentDerivedProps = {
  displayPlugins: DisplayPluginState[]
  selectedPlugin: DisplayPluginState | null
  resolvedSelectedPlugin: DisplayPluginState | null
  hasResolvedViews: boolean
  isPanelResizing?: boolean
}

export type AppContentActionProps = {
  onRetryPlugin: (id: string) => void
  onReorder: (orderedIds: string[]) => void
  onToggle: (id: string) => void
  onProviderConfigChange: (providerId: string, patch: Partial<ProviderConfig>) => Promise<void>
  onProviderSecretSave: (providerId: string, secretKey: string, value: string) => Promise<void>
  onProviderSecretDelete: (providerId: string, secretKey: string) => Promise<void>
  onAutoUpdateIntervalChange: (value: AutoUpdateIntervalMinutes) => void
  onThemeModeChange: (mode: ThemeMode) => void
  onDisplayModeChange: (mode: DisplayMode) => void
  onResetTimerDisplayModeChange: (mode: ResetTimerDisplayMode) => void
  onResetTimerDisplayModeToggle: () => void
  onTimeFormatModeChange?: (mode: TimeFormatMode) => void
  onGlobalShortcutChange: (value: GlobalShortcut) => void
  onStartOnLoginChange: (value: boolean) => void
}

export type AppContentProps = AppContentDerivedProps & AppContentActionProps
  & {
    onOpenProviderSettings?: (providerId: string) => void
    onOpenWorkspace?: (view: WorkspaceView) => void
    /** The last attempt to open the workspace window failed. */
    workspaceError?: string | null
    onDismissWorkspaceError?: () => void
  }

function TrayAgents({ data, onOpen }: { data: AgentMonitorData; onOpen: () => void }) {
  const nowMs = useNowTicker({ enabled: data.state === "ready", intervalMs: 10_000 })
  return <AgentMonitorTray data={data} nowMs={nowMs} onOpen={onOpen} />
}

export function AppContent({
  displayPlugins,
  selectedPlugin,
  resolvedSelectedPlugin,
  hasResolvedViews,
  isPanelResizing = false,
  onRetryPlugin,
  onResetTimerDisplayModeToggle,
  onOpenProviderSettings,
  onOpenWorkspace,
  workspaceError,
  onDismissWorkspaceError,
}: AppContentProps) {
  const {
    activeView,
  } = useAppUiStore(
    useShallow((state) => ({
      activeView: state.activeView,
    }))
  )

  const {
    displayMode,
    resetTimerDisplayMode,
    timeFormatMode,
    surfacePins,
  } = useAppPreferencesStore(
    useShallow((state) => ({
      displayMode: state.displayMode,
      resetTimerDisplayMode: state.resetTimerDisplayMode,
      timeFormatMode: state.timeFormatMode,
      surfacePins: state.surfacePins,
    }))
  )
  const { enabled: hasInsights, recommendation, onHorizonChange, accounts, agents } =
    useTrayInsights(displayPlugins, activeView === "home")
  const [transitionKey, setTransitionKey] = useState(activeView)
  const [isTransitioning, setIsTransitioning] = useState(false)

  useEffect(() => {
    if (transitionKey === activeView) return
    if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setTransitionKey(activeView)
      setIsTransitioning(false)
      return
    }

    setTransitionKey(activeView)
    setIsTransitioning(true)
    const timeoutId = window.setTimeout(() => {
      setIsTransitioning(false)
    }, 120)

    return () => {
      window.clearTimeout(timeoutId)
    }
  }, [activeView, transitionKey])

  const retryPlugin = selectedPlugin ?? resolvedSelectedPlugin
  const handleRetry = retryPlugin
    && retryPlugin.meta.supportState !== "comingSoonOnWindows"
    ? () => onRetryPlugin(retryPlugin.meta.id)
    : /* v8 ignore next */ undefined

  const content =
    activeView === "home" ? (
      <OverviewPage
        plugins={displayPlugins}
        hasResolvedViews={hasResolvedViews}
        onRetryPlugin={onRetryPlugin}
        displayMode={displayMode}
        resetTimerDisplayMode={resetTimerDisplayMode}
        timeFormatMode={timeFormatMode}
        onResetTimerDisplayModeToggle={onResetTimerDisplayModeToggle}
        surfacePins={surfacePins}
        recommendation={recommendation.receipt}
        recommendationError={
          recommendation.error === null
            ? undefined
            : { message: recommendation.error, onRetry: () => void recommendation.reload() }
        }
        onRecommendationHorizonChange={onHorizonChange}
        accountLabels={accounts.labels}
        accountLabelsError={
          accounts.error === null
            ? undefined
            : { message: accounts.error, onRetry: () => void accounts.reload() }
        }
        agentActivity={
          hasInsights ? (
            <TrayAgents data={agents.data} onOpen={() => onOpenWorkspace?.("agents")} />
          ) : undefined
        }
      />
    ) : activeView === "history" ? (
      <HistoryPage
        plugins={displayPlugins}
        onOpenAnalytics={onOpenWorkspace ? () => onOpenWorkspace("analytics") : undefined}
      />
    ) : (
      <ProviderDetailPage
        plugin={resolvedSelectedPlugin}
        hasResolvedViews={hasResolvedViews}
        onRetry={handleRetry}
        onOpenProviderSettings={onOpenProviderSettings}
        displayMode={displayMode}
        resetTimerDisplayMode={resetTimerDisplayMode}
        timeFormatMode={timeFormatMode}
        onResetTimerDisplayModeToggle={onResetTimerDisplayModeToggle}
      />
    )

  return (
    <>
    {/* Outside the keyed element, because a view change must not drop the message. */}
    <UsageStorageError className="mb-2" />
    <div
      key={transitionKey}
      className={[
        "transition-[opacity,transform] duration-120 ease-out motion-reduce:transition-none",
        isTransitioning || isPanelResizing ? "opacity-95 translate-y-[1px]" : "opacity-100 translate-y-0",
      ].join(" ")}
    >
      {workspaceError ? (
        <ErrorState
          title="The workspace window did not open"
          message={workspaceError}
          action={
            onDismissWorkspaceError
              ? { label: "Dismiss", onClick: onDismissWorkspaceError }
              : undefined
          }
          className="mb-2"
        />
      ) : null}
      {content}
    </div>
    </>
  )
}

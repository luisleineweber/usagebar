import { useShallow } from "zustand/react/shallow"
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react"
import { invoke } from "@tauri-apps/api/core"
import {
  EyeOff,
  ListRestart,
  Power,
  RefreshCw,
  Settings as SettingsIcon,
  SlidersHorizontal,
} from "lucide-react"
import { AppContent, type AppContentActionProps } from "@/components/app/app-content"
import { PanelFooter } from "@/components/panel-footer"
import { PanelMoveHandle } from "@/components/panel-move-handle"
import { SideNav, type NavPlugin, type PluginContextAction } from "@/components/side-nav"
import type { DisplayPluginState } from "@/hooks/app/use-app-plugin-views"
import { useAppVersion } from "@/hooks/app/use-app-version"
import { panelPreferredMinHeightForView, usePanel } from "@/hooks/app/use-panel"
import { usePanelPlacement } from "@/hooks/app/use-panel-placement"
import { useAppUpdate } from "@/hooks/use-app-update"
import { getErrorMessage } from "@/lib/error-utils"
import { openSettingsWindow } from "@/lib/settings-window"
import { openWorkspaceWindow, type WorkspaceView } from "@/lib/workspace-ipc"
import { useAppUiStore } from "@/stores/app-ui-store"
import type { ActiveView } from "@/components/side-nav"
import { UsageEventNotice } from "@/components/usage-event-notice"
import type { UsageEvent } from "@/lib/notification-events"
import { summarizeDataFreshness } from "@/lib/data-freshness"

type AppShellProps = {
  onRefreshAll: () => void
  onPanelFocus?: (view?: ActiveView) => void
  navPlugins: NavPlugin[]
  displayPlugins: DisplayPluginState[]
  autoUpdateNextAt: number | null
  selectedPlugin: DisplayPluginState | null
  resolvedSelectedPlugin: DisplayPluginState | null
  hasResolvedViews: boolean
  onPluginContextAction: (pluginId: string, action: PluginContextAction) => void
  isPluginRefreshAvailable: (pluginId: string) => boolean
  onNavReorder: (orderedIds: string[]) => void
  appContentProps: AppContentActionProps
  showHistoryInBar: boolean
  notificationEvents?: UsageEvent[]
  onDismissNotification?: () => void
}

const CONTEXT_MENU_WIDTH_PX = 224
const CONTEXT_MENU_HEIGHT_PX = 330
const CONTEXT_MENU_MARGIN_PX = 6

export function AppShell({
  onRefreshAll,
  onPanelFocus,
  navPlugins,
  displayPlugins,
  autoUpdateNextAt,
  selectedPlugin,
  resolvedSelectedPlugin,
  hasResolvedViews,
  onPluginContextAction,
  isPluginRefreshAvailable,
  onNavReorder,
  appContentProps,
  showHistoryInBar,
  notificationEvents = [],
  onDismissNotification = () => {},
}: AppShellProps) {
  const { activeView, setActiveView, showAbout, setShowAbout } = useAppUiStore(
    useShallow((state) => ({
      activeView: state.activeView,
      setActiveView: state.setActiveView,
      showAbout: state.showAbout,
      setShowAbout: state.setShowAbout,
    }))
  )

  const {
    containerRef,
    contentColumnRef,
    scrollRef,
    contentMeasureRef,
    footerRef,
    headerRef,
    canScrollDown,
    panelHeightPx,
    maxPanelHeightPx,
    isPanelResizing,
  } = usePanel({
    activeView,
    setActiveView,
    showAbout,
    setShowAbout,
    displayPlugins,
    navPluginCount: navPlugins.length,
    showHistoryInBar,
    onPanelFocus,
  })

  const { placement } = usePanelPlacement()
  const appVersion = useAppVersion()
  const { updateStatus, triggerInstall, checkForUpdates } = useAppUpdate()
  const dataFreshness = summarizeDataFreshness(displayPlugins)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [arrangeMode, setArrangeMode] = useState(false)
  const [contextMenu, setContextMenu] = useState<{
    pluginId: string | null
    x: number
    y: number
  } | null>(null)
  const panelStyle =
    panelHeightPx != null
      ? {
          height: `${panelHeightPx}px`,
          maxHeight: `${maxPanelHeightPx ?? panelHeightPx}px`,
        }
      : maxPanelHeightPx != null
        ? { maxHeight: `${maxPanelHeightPx}px` }
        : undefined
  const contentMinHeightPx = panelPreferredMinHeightForView(activeView, navPlugins.length)

  // Each view starts at the top; a scrolled Home must not hide a provider header.
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }, [activeView, scrollRef])
  const activeProviderId = navPlugins.some((plugin) => plugin.id === activeView)
    ? activeView
    : (selectedPlugin?.meta.id ?? resolvedSelectedPlugin?.meta.id ?? null)
  const contextProviderId = contextMenu?.pluginId ?? activeProviderId
  const contextProvider = contextProviderId
    ? (navPlugins.find((plugin) => plugin.id === contextProviderId) ?? null)
    : null
  const canRefreshContextProvider = contextProvider
    ? isPluginRefreshAvailable(contextProvider.id)
    : false

  useEffect(() => {
    if (!contextMenu) return

    const handlePointerDown = (event: PointerEvent) => {
      if (menuRef.current?.contains(event.target as Node)) return
      setContextMenu(null)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setContextMenu(null)
    }

    window.addEventListener("pointerdown", handlePointerDown)
    window.addEventListener("keydown", handleKeyDown)
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown)
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [contextMenu])

  const openContextMenu = useCallback(
    (event: MouseEvent, pluginId?: string) => {
      event.preventDefault()
      const panelBounds = containerRef.current?.getBoundingClientRect()
      const minX = (panelBounds?.left ?? 0) + CONTEXT_MENU_MARGIN_PX
      const minY = (panelBounds?.top ?? 0) + CONTEXT_MENU_MARGIN_PX
      const maxX =
        (panelBounds?.right ?? window.innerWidth) - CONTEXT_MENU_WIDTH_PX - CONTEXT_MENU_MARGIN_PX
      const maxY =
        (panelBounds?.bottom ?? window.innerHeight) -
        CONTEXT_MENU_HEIGHT_PX -
        CONTEXT_MENU_MARGIN_PX

      setContextMenu({
        pluginId: pluginId ?? null,
        x: Math.max(minX, Math.min(event.clientX, maxX)),
        y: Math.max(minY, Math.min(event.clientY, maxY)),
      })
    },
    [containerRef]
  )

  const [workspaceError, setWorkspaceError] = useState<string | null>(null)
  const openWorkspace = useCallback((view: WorkspaceView) => {
    setWorkspaceError(null)
    openWorkspaceWindow(view).catch((error) => {
      setWorkspaceError(getErrorMessage(error, "Unknown error"))
    })
  }, [])

  const closePanel = useCallback(() => {
    void invoke("hide_panel").catch((error) => {
      console.error("Failed to hide panel:", error)
    })
  }, [])

  const runContextAction = useCallback(
    (action: PluginContextAction | "refresh-all" | "settings" | "provider-settings" | "close") => {
      const providerId = contextProvider?.id ?? null

      if (action === "arrange") {
        setArrangeMode(true)
        if (providerId) onPluginContextAction(providerId, "arrange")
      } else if (action === "refresh-all") {
        onRefreshAll()
      } else if (action === "settings") {
        void openSettingsWindow({ tab: "general" }).catch(console.error)
      } else if (action === "provider-settings") {
        void openSettingsWindow({
          tab: providerId ? "providers" : "general",
          providerId: providerId ?? undefined,
        }).catch(console.error)
      } else if (action === "close") {
        closePanel()
      } else if (providerId) {
        onPluginContextAction(providerId, action)
      }

      setContextMenu(null)
    },
    [closePanel, contextProvider, onPluginContextAction, onRefreshAll]
  )

  return (
    <div ref={containerRef} className="flex h-full min-h-0 flex-col bg-transparent">
      <div
        data-testid="app-panel"
        className="relative flex h-full min-h-0 w-full flex-col overflow-hidden rounded-lg border bg-card select-none"
        style={panelStyle}
        onContextMenu={openContextMenu}
      >
        <div className="flex h-full flex-1 min-h-0 flex-row">
          <SideNav
            activeView={activeView}
            onViewChange={setActiveView}
            showHistoryInBar={showHistoryInBar}
            plugins={navPlugins}
            onOpenSettings={() => {
              void openSettingsWindow({ tab: "general" }).catch(console.error)
            }}
            onOpenWorkspace={() => openWorkspace("analytics")}
            onReorder={onNavReorder}
            arrangeMode={arrangeMode}
            onArrangeModeChange={setArrangeMode}
            onOpenContextMenu={openContextMenu}
          />
          <div
            ref={contentColumnRef}
            className="flex min-h-0 min-w-0 flex-1 flex-col bg-card px-3 pb-1.5 pt-2 dark:bg-muted/50"
          >
            <div ref={headerRef}>
              <PanelMoveHandle placement={placement} />
            </div>
            <div className="relative flex-1 min-h-0">
              <div ref={scrollRef} className="h-full overflow-y-auto scrollbar-none">
                <div
                  ref={contentMeasureRef}
                  style={{ minHeight: `${contentMinHeightPx}px` }}
                  className={isPanelResizing ? "will-change-[height]" : undefined}
                >
                  <AppContent
                    {...appContentProps}
                    displayPlugins={displayPlugins}
                    selectedPlugin={selectedPlugin}
                    resolvedSelectedPlugin={resolvedSelectedPlugin}
                    hasResolvedViews={hasResolvedViews}
                    isPanelResizing={isPanelResizing}
                    onOpenWorkspace={openWorkspace}
                    workspaceError={workspaceError}
                    onDismissWorkspaceError={() => setWorkspaceError(null)}
                    onOpenProviderSettings={(providerId) => {
                      void openSettingsWindow({ tab: "providers", providerId }).catch(console.error)
                    }}
                  />
                </div>
              </div>
              <div
                className={`pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-card dark:from-muted/50 to-transparent transition-opacity duration-200 ${canScrollDown ? "opacity-100" : "opacity-0"}`}
              />
            </div>
            <div ref={footerRef}>
              <PanelFooter
                version={appVersion}
                freshness={dataFreshness}
                autoUpdateNextAt={autoUpdateNextAt}
                updateStatus={updateStatus}
                onUpdateInstall={triggerInstall}
                onUpdateCheck={checkForUpdates}
                onRefreshAll={onRefreshAll}
                showAbout={showAbout}
                onShowAbout={() => setShowAbout(true)}
                onCloseAbout={() => setShowAbout(false)}
              />
            </div>
          </div>
        </div>
        <UsageEventNotice events={notificationEvents} onDismiss={onDismissNotification} />
        {contextMenu ? (
          <div
            ref={menuRef}
            role="menu"
            aria-label="UsageBar context menu"
            className="fixed z-50 w-56 rounded-md border border-border bg-popover py-1 text-sm text-popover-foreground shadow-xl"
            style={{ left: contextMenu.x, top: contextMenu.y }}
          >
            <button
              type="button"
              role="menuitem"
              disabled={!canRefreshContextProvider}
              className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-45"
              onClick={() => runContextAction("reload")}
            >
              <RefreshCw className="size-4" />
              <span className="flex-1">Refresh provider</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-accent"
              onClick={() => runContextAction("refresh-all")}
            >
              <ListRestart className="size-4" />
              <span className="flex-1">Refresh all providers</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-accent"
              onClick={() => runContextAction("arrange")}
            >
              <SlidersHorizontal className="size-4" />
              <span className="flex-1">Arrange providers</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-accent"
              onClick={() => runContextAction("settings")}
            >
              <SettingsIcon className="size-4" />
              <span className="flex-1">Settings</span>
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={!contextProvider}
              className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-45"
              onClick={() => runContextAction("provider-settings")}
            >
              <SettingsIcon className="size-4" />
              <span className="flex-1">Provider settings</span>
            </button>
            {contextProvider ? (
              <>
                <div className="my-1 h-px bg-border" />
                <button
                  type="button"
                  role="menuitem"
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  onClick={() => runContextAction("remove")}
                >
                  <EyeOff className="size-4" />
                  <span className="flex-1">Hide provider</span>
                </button>
              </>
            ) : null}
            <button
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              onClick={() => runContextAction("close")}
            >
              <Power className="size-4" />
              <span className="flex-1">Close</span>
            </button>
          </div>
        ) : null}
      </div>
    </div>
  )
}

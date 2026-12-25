import { useEffect, useMemo, useRef } from "react"
import type { ActiveView, NavPlugin } from "@/components/side-nav"
import type { PluginMeta } from "@/lib/plugin-types"
import type { PluginSettings } from "@/lib/settings"
import type { PluginState } from "@/hooks/app/types"
import type { ProviderStatus } from "@/lib/provider-status"

export type DisplayPluginState = {
  meta: PluginMeta
  status?: ProviderStatus
  /** Hidden from the navigation, so its detail view cannot be opened. */
  hiddenFromNav?: true
} & PluginState

type UseAppPluginViewsArgs = {
  activeView: ActiveView
  setActiveView: (view: ActiveView) => void
  pluginSettings: PluginSettings | null
  pluginsMeta: PluginMeta[]
  pluginStates: Record<string, PluginState>
  providerStatuses?: Record<string, ProviderStatus>
  showHistoryInBar?: boolean
}

export function useAppPluginViews({
  activeView,
  setActiveView,
  pluginSettings,
  pluginsMeta,
  pluginStates,
  providerStatuses = {},
  showHistoryInBar = true,
}: UseAppPluginViewsArgs) {
  const lastResolvedNavPluginsRef = useRef<NavPlugin[]>([])
  const lastResolvedSelectedPluginRef = useRef<DisplayPluginState | null>(null)

  const enabledSupportedPlugins = useMemo<DisplayPluginState[]>(() => {
    if (!pluginSettings) return []
    const disabledSet = new Set(pluginSettings.disabled)
    const hiddenSet = new Set(pluginSettings.hidden ?? [])
    const metaById = new Map(pluginsMeta.map((plugin) => [plugin.id, plugin]))

    return pluginSettings.order
      .map((id) => {
        const meta = metaById.get(id)
        if (!meta) return null
        const isSupported = meta.supportState !== "comingSoonOnWindows"
        const isEnabled = !disabledSet.has(id)
        if (!isEnabled || !isSupported) return null
        const state = pluginStates[id] ?? {
          data: null,
          lastSettledData: null,
          history: undefined,
          loading: false,
          error: null,
          lastManualRefreshAt: null,
          lastSuccessAt: null,
        }
        const nextState: DisplayPluginState = {
          meta,
          ...state,
          data: state.data,
          loading: state.loading,
          error: state.error,
        }
        const status = providerStatuses[meta.id]
        if (status !== undefined) nextState.status = status
        if (hiddenSet.has(id)) nextState.hiddenFromNav = true
        return nextState
      })
      .filter((plugin): plugin is DisplayPluginState => Boolean(plugin))
  }, [pluginSettings, pluginStates, pluginsMeta, providerStatuses])

  const displayPlugins = useMemo<DisplayPluginState[]>(
    () =>
      enabledSupportedPlugins.filter(
        (plugin) => plugin.loading || plugin.data !== null || plugin.error !== null
      ),
    [enabledSupportedPlugins]
  )

  const navPlugins = useMemo<NavPlugin[]>(() => {
    return enabledSupportedPlugins
      .filter((plugin) => !plugin.hiddenFromNav)
      .map((plugin) => ({
        id: plugin.meta.id,
        name: plugin.meta.name,
        iconUrl: plugin.meta.iconUrl,
        darkIconUrl: plugin.meta.darkIconUrl,
        iconColorMode: plugin.meta.iconColorMode,
        brandColor: plugin.meta.brandColor,
        supportState: plugin.meta.supportState,
        supportMessage: plugin.meta.supportMessage,
        status: providerStatuses[plugin.meta.id],
      }))
  }, [enabledSupportedPlugins, providerStatuses])

  const hasResolvedViews = pluginSettings !== null && pluginsMeta.length > 0

  useEffect(() => {
    if (navPlugins.length > 0) {
      lastResolvedNavPluginsRef.current = navPlugins
    }
  }, [navPlugins])

  useEffect(() => {
    if (activeView === "history" && !showHistoryInBar) {
      setActiveView("home")
      return
    }
    if (activeView === "home") return
    if (!pluginSettings) return
    const isKnownPlugin = pluginsMeta.some((plugin) => plugin.id === activeView)
    if (!isKnownPlugin) return
    const isStillVisible = navPlugins.some((plugin) => plugin.id === activeView)
    if (!isStillVisible) {
      setActiveView("home")
    }
  }, [
    activeView,
    enabledSupportedPlugins,
    navPlugins,
    pluginSettings,
    pluginsMeta,
    setActiveView,
    showHistoryInBar,
  ])

  const selectedPlugin = useMemo(() => {
    if (activeView === "home") return null
    return enabledSupportedPlugins.find((plugin) => plugin.meta.id === activeView) ?? null
  }, [activeView, enabledSupportedPlugins])

  useEffect(() => {
    if (selectedPlugin) {
      lastResolvedSelectedPluginRef.current = selectedPlugin
      return
    }
    if (activeView === "home") {
      lastResolvedSelectedPluginRef.current = null
    }
  }, [activeView, selectedPlugin])

  const resolvedSelectedPlugin = useMemo(() => {
    if (selectedPlugin) return selectedPlugin
    if (activeView === "home") return null
    const fallback = lastResolvedSelectedPluginRef.current
    if (!fallback) return null
    if (fallback.meta.id !== activeView) return null
    return {
      ...fallback,
      data: fallback.data ?? fallback.lastSettledData ?? null,
      lastSettledData: fallback.lastSettledData ?? fallback.data ?? null,
      history: fallback.history,
      loading: true,
      error: null,
    }
  }, [activeView, selectedPlugin])

  return {
    displayPlugins,
    navPlugins: navPlugins.length > 0 ? navPlugins : lastResolvedNavPluginsRef.current,
    hasResolvedViews,
    selectedPlugin,
    resolvedSelectedPlugin,
  }
}

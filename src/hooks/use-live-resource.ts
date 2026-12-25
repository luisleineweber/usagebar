import { useCallback, useEffect, useRef, useState } from "react"
import { isTauri } from "@tauri-apps/api/core"
import { getCurrentWindow } from "@tauri-apps/api/window"

import { useTauriEvents } from "@/hooks/use-tauri-event"
import { getErrorMessage } from "@/lib/error-utils"

/** Data also ages without an event, for example at midnight. */
const REFRESH_ON_FOCUS_AFTER_MS = 60_000

type Loaded<T> = { data: T; loadedAtMs: number }

export type LiveState<T> =
  | { status: "loading" }
  | ({ status: "ready"; refreshing: boolean } & Loaded<T>)
  /** `retained` is the last successful load, or null when none succeeded. */
  | { status: "error"; message: string; retained: Loaded<T> | null }

/** The tray panel is hidden, not closed, and WebView2 does not report that to the document. */
async function isWindowVisible(): Promise<boolean> {
  if (document.visibilityState === "hidden") return false
  if (!isTauri()) return true
  try {
    return await getCurrentWindow().isVisible()
  } catch (error) {
    console.error("Failed to read the window visibility:", error)
    return true
  }
}

function lastLoaded<T>(state: LiveState<T>): Loaded<T> | null {
  if (state.status === "loading") return null
  if (state.status === "error") return state.retained
  return { data: state.data, loadedAtMs: state.loadedAtMs }
}

/**
 * Loads data when the key changes and after each of the events. Nothing loads while the hook is
 * disabled or the window is hidden. The missed refresh then runs on the next focus.
 */
export function useLiveResource<T>({
  key = "",
  load,
  events,
  enabled = true,
}: {
  /** Identifies the arguments of `load`. */
  key?: string
  load: () => Promise<T>
  events: readonly string[]
  enabled?: boolean
}): { state: LiveState<T>; reload: () => Promise<void> } {
  const [state, setState] = useState<LiveState<T>>({ status: "loading" })
  const loadRef = useRef(load)
  const enabledRef = useRef(false)
  const loader = useRef({
    key: null as string | null,
    generation: 0,
    inFlight: null as Promise<void> | null,
    needsLoad: true,
    settledAtMs: 0,
  })

  useEffect(() => {
    loadRef.current = load
    enabledRef.current = enabled
  }, [load, enabled])

  /** Always starts a new request. Resolves when the newest request has settled. */
  const reload = useCallback((): Promise<void> => {
    const current = loader.current
    const generation = ++current.generation
    current.needsLoad = false
    setState((previous) => {
      if (previous.status === "ready") return { ...previous, refreshing: true }
      return previous.status === "error" && previous.retained === null
        ? { status: "loading" }
        : previous
    })

    const run = async () => {
      let settle: (previous: LiveState<T>) => LiveState<T>
      try {
        const data = await loadRef.current()
        settle = () => ({ status: "ready", data, loadedAtMs: Date.now(), refreshing: false })
      } catch (error) {
        const message = getErrorMessage(error, "Unknown error")
        settle = (previous) => ({ status: "error", message, retained: lastLoaded(previous) })
      }
      // A newer request replaced this one, so its answer is outdated.
      if (generation !== current.generation) return current.inFlight ?? undefined
      current.inFlight = null
      current.settledAtMs = Date.now()
      setState(settle)
      if (current.needsLoad) void refreshRef.current()
    }
    current.inFlight = run()
    return current.inFlight
  }, [])

  /** Joins events that arrive during a request into one follow-up request. */
  const refresh = useCallback(async () => {
    const current = loader.current
    current.needsLoad = true
    if (!enabledRef.current || current.inFlight) return
    if (!(await isWindowVisible())) return
    if (enabledRef.current && current.needsLoad && !current.inFlight) await reload()
  }, [reload])
  const refreshRef = useRef(refresh)

  const subscribed = useTauriEvents<unknown>(events, () => void refresh())

  const refreshIfOld = useCallback(() => {
    const { needsLoad, settledAtMs } = loader.current
    if (needsLoad || Date.now() - settledAtMs >= REFRESH_ON_FOCUS_AFTER_MS) void refresh()
  }, [refresh])

  useEffect(() => {
    if (!enabled || !subscribed) return
    const current = loader.current
    if (current.key !== key) {
      current.key = key
      current.generation += 1
      current.inFlight = null
      current.needsLoad = true
    }
    refreshIfOld()
    window.addEventListener("focus", refreshIfOld)
    document.addEventListener("visibilitychange", refreshIfOld)
    return () => {
      window.removeEventListener("focus", refreshIfOld)
      document.removeEventListener("visibilitychange", refreshIfOld)
    }
  }, [enabled, key, refreshIfOld, subscribed])

  useEffect(() => {
    const current = loader.current
    return () => {
      enabledRef.current = false
      current.key = null
      current.generation += 1
      current.inFlight = null
    }
  }, [])

  return { state, reload }
}

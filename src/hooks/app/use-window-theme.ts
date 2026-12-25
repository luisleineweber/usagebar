import { useEffect, useState } from "react"

import { useSettingsTheme } from "@/hooks/app/use-settings-theme"
import { listenDisplayPreferenceUpdated } from "@/lib/display-preference-events"
import {
  DEFAULT_ACCENT_COLOR,
  DEFAULT_THEME_MODE,
  loadAccentColor,
  loadThemeMode,
  type AccentColor,
  type ThemeMode,
} from "@/lib/settings"
import { listenSettingsReset } from "@/lib/settings-reset-events"

/** Theme for a window that does not load the other settings. It follows changes live. */
export function useWindowTheme() {
  const [themeMode, setThemeMode] = useState<ThemeMode>(DEFAULT_THEME_MODE)
  const [accentColor, setAccentColor] = useState<AccentColor>(DEFAULT_ACCENT_COLOR)

  useEffect(() => {
    let disposed = false
    const unlisteners: (() => void)[] = []

    const setup = async () => {
      const subscriptions = [
        listenDisplayPreferenceUpdated((update) => {
          if (update.key === "themeMode") setThemeMode(update.value)
          if (update.key === "accentColor") setAccentColor(update.value)
        }),
        listenSettingsReset((settings) => {
          setThemeMode(settings.themeMode)
          setAccentColor(settings.accentColor)
        }),
      ]
      for (const subscription of subscriptions) {
        const unlisten = await subscription
        if (disposed) unlisten()
        else unlisteners.push(unlisten)
      }
      const [nextThemeMode, nextAccentColor] = await Promise.all([
        loadThemeMode(),
        loadAccentColor(),
      ])
      if (disposed) return
      setThemeMode(nextThemeMode)
      setAccentColor(nextAccentColor)
    }
    setup().catch((error) => console.error("Failed to load the window theme:", error))

    return () => {
      disposed = true
      for (const unlisten of unlisteners) unlisten()
    }
  }, [])

  useSettingsTheme(themeMode, accentColor)
}

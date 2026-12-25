import { useEffect, useRef, useState } from "react"
import { isTauri } from "@tauri-apps/api/core"
import { listen, type UnlistenFn } from "@tauri-apps/api/event"

/**
 * Listens to events for the lifetime of the component. Returns true when the subscription has
 * settled, so that a caller can load data without missing an event in between.
 */
export function useTauriEvents<T>(
  names: readonly string[],
  handler: (payload: T) => void
): boolean {
  const [settled, setSettled] = useState(false)
  const handlerRef = useRef(handler)
  useEffect(() => {
    handlerRef.current = handler
  }, [handler])

  const key = names.join("\n")
  useEffect(() => {
    let disposed = false
    const unlisteners: UnlistenFn[] = []
    const subscribe = async (name: string) => {
      const unlisten = await listen<T>(name, (event) => handlerRef.current(event.payload))
      if (disposed) unlisten()
      else unlisteners.push(unlisten)
    }

    const eventNames = isTauri() && key ? key.split("\n") : []
    void Promise.all(
      eventNames.map((name) =>
        subscribe(name).catch((error) => {
          console.error(`Failed to listen for ${name}:`, error)
        })
      )
    ).then(() => {
      if (!disposed) setSettled(true)
    })

    return () => {
      disposed = true
      for (const unlisten of unlisteners) unlisten()
    }
  }, [key])

  return settled
}

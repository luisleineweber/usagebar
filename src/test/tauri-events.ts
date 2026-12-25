import { act } from "@testing-library/react"

type Payload = { message: string } | { view: string } | null
type Handler = (event: { payload: Payload }) => void

/** Replaces `listen` from @tauri-apps/api/event in tests. */
export function createTauriEvents() {
  const handlers = new Map<string, Set<Handler>>()
  return {
    count: (name: string) => handlers.get(name)?.size ?? 0,
    listen: async (name: string, handler: Handler) => {
      const set = handlers.get(name) ?? new Set()
      handlers.set(name, set.add(handler))
      return () => {
        set.delete(handler)
      }
    },
    emit: (name: string, payload: Payload = null) =>
      act(async () => {
        for (const handler of handlers.get(name) ?? []) handler({ payload })
      }),
  }
}

export type TauriEvents = ReturnType<typeof createTauriEvents>

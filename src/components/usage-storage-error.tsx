import { useState } from "react"

import { ErrorState } from "@/components/ui/state-message"
import { useTauriEvents } from "@/hooks/use-tauri-event"
import { getErrorMessage } from "@/lib/error-utils"
import { USAGE_STORAGE_ERROR_EVENT } from "@/lib/workspace-ipc"

const EVENTS = [USAGE_STORAGE_ERROR_EVENT]

/** Stays until the user dismisses it. A later success does not bring back the lost readings. */
export function UsageStorageError({ className }: { className?: string }) {
  const [message, setMessage] = useState<string | null>(null)
  useTauriEvents<{ message: string }>(EVENTS, (payload) =>
    setMessage(getErrorMessage(payload, "Unknown error"))
  )
  if (message === null) return null
  return (
    <ErrorState
      title="Quota history could not be stored"
      message={message}
      action={{ label: "Dismiss", onClick: () => setMessage(null) }}
      className={className}
    />
  )
}

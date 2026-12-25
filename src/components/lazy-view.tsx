import { Component, Suspense, type ReactNode } from "react"

import { ErrorState, LoadingState } from "@/components/ui/state-message"
import { getErrorMessage } from "@/lib/error-utils"

/** Shows the loading and the failure of a lazy view, so that a window never stays blank. */
export class LazyView extends Component<
  { label: string; children: ReactNode },
  { message: string | null }
> {
  state = { message: null }

  static getDerivedStateFromError(error: unknown) {
    return { message: getErrorMessage(error, "Unknown error") }
  }

  render() {
    const { label, children } = this.props
    const { message } = this.state
    if (message !== null) {
      return (
        <ErrorState
          title={`${label} could not be shown`}
          message={message}
          action={{ label: "Reload window", onClick: () => window.location.reload() }}
          className="m-4"
        />
      )
    }
    return (
      <Suspense
        fallback={<LoadingState label={`Loading ${label.toLowerCase()}`} className="p-4" />}
      >
        {children}
      </Suspense>
    )
  }
}

import { useEffect, useState, type ComponentType } from "react"

import { LazyView } from "@/components/lazy-view"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { UsageStorageError } from "@/components/usage-storage-error"
import { useWindowTheme } from "@/hooks/app/use-window-theme"
import { useTauriEvents } from "@/hooks/use-tauri-event"
import {
  WORKSPACE_OPEN_EVENT,
  WORKSPACE_VIEWS,
  isWorkspaceView,
  type WorkspaceView,
} from "@/lib/workspace-ipc"
import AgentsPage from "@/pages/workspace/agents"
import AnalyticsPage from "@/pages/workspace/analytics"
import SubscriptionsPage from "@/pages/workspace/subscriptions"

const EVENTS = [WORKSPACE_OPEN_EVENT]
// Not lazy: React keeps a loading state on screen for at least 300 ms, which every first tab
// change would show for a few kilobytes of local code.
const VIEWS = {
  analytics: { label: "Analytics", Page: AnalyticsPage },
  subscriptions: { label: "Subscriptions", Page: SubscriptionsPage },
  agents: { label: "Agents", Page: AgentsPage },
} satisfies Record<WorkspaceView, { label: string; Page: ComponentType<{ active: boolean }> }>

function initialView(): WorkspaceView {
  const view = new URLSearchParams(window.location.search).get("view")
  return isWorkspaceView(view) ? view : "analytics"
}

export function WorkspaceWindowApp() {
  const [view, setView] = useState(initialView)
  // A visited view stays mounted, so a tab change keeps its filters and an unsaved form.
  const [visited, setVisited] = useState<ReadonlySet<WorkspaceView>>(() => new Set([view]))
  useWindowTheme()

  const show = (next: string) => {
    if (!isWorkspaceView(next)) {
      console.error("Unknown workspace view:", next)
      return
    }
    setView(next)
    setVisited((previous) => new Set([...previous, next]))
  }
  useTauriEvents<{ view: string }>(EVENTS, (payload) => show(payload.view))

  useEffect(() => {
    document.documentElement.dataset.window = "workspace"
    return () => {
      delete document.documentElement.dataset.window
    }
  }, [])

  return (
    <main className="min-h-screen bg-background text-foreground">
      <h1 className="sr-only">UsageBar workspace</h1>
      <Tabs value={view} onValueChange={show} className="gap-0">
        <div className="sticky top-0 z-10 border-b bg-background px-4 py-2">
          <TabsList aria-label="Workspace views">
            {WORKSPACE_VIEWS.map((name) => (
              <TabsTrigger key={name} value={name} className="px-3">
                {VIEWS[name].label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <UsageStorageError className="mx-4 mt-4" />
        {WORKSPACE_VIEWS.map((name) => {
          const { label, Page } = VIEWS[name]
          return (
            <TabsContent key={name} value={name} keepMounted>
              {visited.has(name) ? (
                <LazyView label={label}>
                  <Page active={view === name} />
                </LazyView>
              ) : null}
            </TabsContent>
          )
        })}
      </Tabs>
    </main>
  )
}

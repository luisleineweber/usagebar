import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

const tauri = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn(), isVisible: vi.fn() }))
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: () => true }))
vi.mock("@tauri-apps/api/event", () => ({ listen: tauri.listen, emit: vi.fn() }))
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ isVisible: tauri.isVisible }),
}))

import { AppContent, type AppContentProps } from "@/components/app/app-content"
import { useAppPreferencesStore } from "@/stores/app-preferences-store"
import { useAppUiStore } from "@/stores/app-ui-store"
import { agentSessions } from "@/test/agent-sessions"
import { codex, ranked, receipt } from "@/test/overview-fixtures"
import { createTauriEvents, type TauriEvents } from "@/test/tauri-events"

type Handlers = Record<string, () => unknown>

const instanceRef = { providerId: "codex", instanceId: "work" }

function props(): AppContentProps {
  return {
    displayPlugins: [{ ...codex, instanceRef }],
    selectedPlugin: null,
    resolvedSelectedPlugin: null,
    hasResolvedViews: true,
    onRetryPlugin: vi.fn(),
    onReorder: vi.fn(),
    onToggle: vi.fn(),
    onProviderConfigChange: vi.fn(),
    onProviderSecretSave: vi.fn(),
    onProviderSecretDelete: vi.fn(),
    onAutoUpdateIntervalChange: vi.fn(),
    onThemeModeChange: vi.fn(),
    onDisplayModeChange: vi.fn(),
    onResetTimerDisplayModeChange: vi.fn(),
    onResetTimerDisplayModeToggle: vi.fn(),
    onGlobalShortcutChange: vi.fn(),
    onStartOnLoginChange: vi.fn(),
    onOpenWorkspace: vi.fn(),
  }
}

describe("tray insights", () => {
  let events: TauriEvents
  let handlers: Handlers

  beforeEach(() => {
    useAppUiStore.getState().resetState()
    useAppPreferencesStore.getState().resetState()
    events = createTauriEvents()
    tauri.listen.mockImplementation(events.listen)
    tauri.isVisible.mockResolvedValue(true)
    const nowMs = Date.now()
    handlers = {
      get_recommendation: () =>
        receipt({
          request: { nowMs, horizon: { kind: "oneHour" } },
          ranked: [ranked("codex", {}, "work")],
          rejected: [],
        }),
      get_agent_sessions: () => ({
        state: "ready",
        sessions: [{ ...agentSessions.approval, lastActivityMs: nowMs }],
      }),
      list_codex_account_profiles: () => [
        { profileId: "work", label: "Work", sourceKind: "import", lastImportedAt: 1 },
      ],
    }
    tauri.invoke.mockImplementation(async (command: string) => {
      const handler = handlers[command]
      if (!handler) throw `Command ${command} not found`
      return handler()
    })
  })

  it("shows the recommendation, the account name and the agents", async () => {
    const user = userEvent.setup()
    const contentProps = props()
    render(<AppContent {...contentProps} />)
    const recommendation = await screen.findByRole("region", { name: "Recommendation" })
    await waitFor(() => expect(recommendation).toHaveTextContent("Codex (Work)"))
    expect(await screen.findByText("Approval needed")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Open agent sessions" }))
    expect(contentProps.onOpenWorkspace).toHaveBeenCalledExactlyOnceWith("agents")
  })

  it("shows each failure and no invented value", async () => {
    handlers = {}
    render(<AppContent {...props()} />)
    expect(await screen.findByText("The recommendation did not load")).toBeVisible()
    expect(await screen.findByText("Account names did not load")).toBeVisible()
    expect(await screen.findByText("Agent sessions did not load")).toBeVisible()
    expect(screen.queryByRole("region", { name: "Recommendation" })).not.toBeInTheDocument()
  })

  it("requests nothing in a hidden panel", async () => {
    tauri.isVisible.mockResolvedValue(false)
    render(<AppContent {...props()} />)
    await waitFor(() => expect(tauri.isVisible).toHaveBeenCalled())
    await events.emit("usage-data:changed")
    await events.emit("agent-sessions:changed")
    expect(tauri.invoke).not.toHaveBeenCalled()

    tauri.isVisible.mockResolvedValue(true)
    await act(async () => void window.dispatchEvent(new Event("focus")))
    expect(await screen.findByRole("region", { name: "Recommendation" })).toBeVisible()
  })

  it("requests nothing outside the overview", async () => {
    useAppUiStore.getState().setActiveView("history")
    render(<AppContent {...props()} />)
    await waitFor(() => expect(events.count("usage-data:changed")).toBeGreaterThan(0))
    await events.emit("usage-data:changed")
    expect(tauri.invoke).not.toHaveBeenCalledWith("get_recommendation", expect.anything())
    expect(tauri.invoke).not.toHaveBeenCalledWith("get_agent_sessions", undefined)
  })

  it("keeps a storage error across view changes until it is dismissed", async () => {
    const user = userEvent.setup()
    render(<AppContent {...props()} />)
    await waitFor(() => expect(events.count("usage-storage:error")).toBe(1))
    await events.emit("usage-storage:error", { message: "disk full" })
    act(() => useAppUiStore.getState().setActiveView("history"))
    expect(screen.getByRole("alert")).toHaveTextContent("disk full")
    await user.click(screen.getByRole("button", { name: "Dismiss" }))
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("shows why the workspace window did not open", () => {
    render(<AppContent {...props()} workspaceError="window creation failed" />)
    expect(screen.getByRole("alert")).toHaveTextContent("window creation failed")
  })
})

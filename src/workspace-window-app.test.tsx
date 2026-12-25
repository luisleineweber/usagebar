import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

const tauri = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }))
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: () => true }))
vi.mock("@tauri-apps/api/event", () => ({ listen: tauri.listen, emit: vi.fn() }))
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ isVisible: async () => true }),
}))
vi.mock("@/lib/settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/settings")>()),
  loadThemeMode: async () => "dark",
  loadAccentColor: async () => "#86c5ff",
}))

import { WorkspaceWindowApp } from "@/workspace-window-app"
import { agentSessions } from "@/test/agent-sessions"
import { analyticsData } from "@/test/analytics-reports"
import { accounts, ready, simulation, windows } from "@/test/subscription-reports"
import { createTauriEvents, type TauriEvents } from "@/test/tauri-events"

type CommandArgs = { agent?: string }
type Handlers = Record<string, (args: CommandArgs) => unknown>

const { state: _state, ...subscriptions } = ready
const hooksOff = { agent: "claudeCode", status: "off", configPath: "C:\\demo\\settings.json" }

describe("WorkspaceWindowApp", () => {
  let events: TauriEvents
  let handlers: Handlers

  beforeEach(() => {
    events = createTauriEvents()
    tauri.listen.mockImplementation(events.listen)
    handlers = {
      get_usage_analytics: () => analyticsData,
      get_subscriptions: () => ({ ...subscriptions, accounts, windows }),
      get_agent_sessions: () => ({ state: "ready", sessions: [agentSessions.working] }),
      get_agent_hooks: ({ agent }) => ({ ...hooksOff, agent }),
    }
    tauri.invoke.mockImplementation(async (command: string, args: CommandArgs) => {
      const handler = handlers[command]
      if (!handler) throw `Command ${command} not found`
      return handler(args)
    })
  })

  const open = (view: string) => {
    window.history.replaceState(null, "", `/index.html?window=workspace&view=${view}`)
    return { user: userEvent.setup(), ...render(<WorkspaceWindowApp />) }
  }
  const calls = (command: string) =>
    tauri.invoke.mock.calls.filter(([name]) => name === command).map(([, args]) => args)
  const heading = (name: string) =>
    screen.findByRole("heading", { level: 2, name }, { timeout: 15_000 })

  it("loads only the view of the URL, follows the theme and cleans up", async () => {
    const { unmount } = open("subscriptions")
    expect(await heading("Subscriptions")).toBeVisible()
    await waitFor(() => expect(calls("get_subscriptions")).toHaveLength(1))
    expect(calls("get_usage_analytics")).toHaveLength(0)
    expect(calls("get_agent_sessions")).toHaveLength(0)
    expect(document.documentElement).toHaveClass("dark")
    expect(document.documentElement.dataset.window).toBe("workspace")

    await events.emit("display-preferences:updated", { key: "themeMode", value: "light" })
    expect(document.documentElement).not.toHaveClass("dark")
    unmount()
    expect(document.documentElement.dataset.window).toBeUndefined()
    expect(events.count("usage-data:changed")).toBe(0)
  }, 30_000)

  it("switches views by tab and by event, and keeps a hidden view idle", async () => {
    const { user } = open("agents")
    expect(await heading("Agents")).toBeVisible()
    await user.click(screen.getByRole("tab", { name: "Analytics" }))
    expect(await heading("Analytics")).toBeVisible()
    await screen.findByText(/^As of/)

    const before = calls("get_agent_sessions").length
    await events.emit("agent-sessions:changed")
    expect(calls("get_agent_sessions")).toHaveLength(before)
    await events.emit("workspace:open", { view: "agents" })
    expect(screen.getByRole("tab", { name: "Agents" })).toHaveAttribute("aria-selected", "true")
    await waitFor(() => expect(calls("get_agent_sessions")).toHaveLength(before + 1))
  }, 30_000)

  it.each([
    ["analytics", "get_usage_analytics", "Could not load analytics"],
    ["subscriptions", "get_subscriptions", "Subscriptions could not be loaded"],
    ["agents", "get_agent_sessions", "Agent sessions did not load"],
  ])(
    "shows a missing command in %s as an error",
    async (view, command, title) => {
      delete handlers[command]
      open(view)
      const alert = await screen.findByRole("alert", {}, { timeout: 15_000 })
      expect(alert).toHaveTextContent(title)
      expect(alert).toHaveTextContent(`Command ${command} not found`)
    },
    30_000
  )

  it("runs a new analytics query and returns the filters when it fails", async () => {
    const { user } = open("analytics")
    await screen.findByText(/^As of/, {}, { timeout: 15_000 })
    handlers.get_usage_analytics = () => {
      throw "query failed"
    }
    await user.click(screen.getByRole("radio", { name: "7 days" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("query failed")
    expect(calls("get_usage_analytics").at(-1)).toMatchObject({
      query: { period: { kind: "last7" } },
    })
    expect(screen.getByRole("radio", { name: "30 days" })).toBeChecked()

    handlers.get_usage_analytics = () => analyticsData
    await user.click(screen.getByRole("radio", { name: "7 days" }))
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument())
    expect(screen.getByRole("radio", { name: "7 days" })).toBeChecked()
  }, 30_000)

  it("keeps the subscriptions and an open form when a refresh fails", async () => {
    const { user } = open("subscriptions")
    await user.click(
      await screen.findByRole("button", { name: "Add alternative plan" }, { timeout: 15_000 })
    )
    handlers.get_subscriptions = () => {
      throw "database is locked"
    }
    await events.emit("usage-data:changed")
    expect(await screen.findByRole("alert")).toHaveTextContent("database is locked")
    expect(screen.getByRole("button", { name: "Cancel" })).toBeVisible()
  }, 30_000)

  it("compares plans through the backend", async () => {
    handlers.compare_subscription_plan = () => ({ state: "ready", simulation })
    const { user } = open("subscriptions")
    await user.click(await screen.findByRole("button", { name: "Compare" }, { timeout: 15_000 }))
    expect(await screen.findByText("Would your recorded usage fit?")).toBeVisible()
    expect(calls("compare_subscription_plan")[0]).toMatchObject({
      subscriptionId: "sub-codex",
      alternativePlanId: "codex-plus",
    })
  }, 30_000)

  it("changes hooks only after the review and then reloads the sessions", async () => {
    handlers.get_agent_sessions = () => ({ state: "off" })
    handlers.set_agent_hooks = ({ agent }) => ({ ...hooksOff, agent, status: "on" })
    const { user } = open("agents")
    await user.click(
      await screen.findByRole("button", { name: "Set up monitoring" }, { timeout: 15_000 })
    )
    await user.click(await screen.findByRole("button", { name: "Set up Claude Code hooks" }))
    expect(screen.getByRole("group")).toHaveTextContent(hooksOff.configPath)
    expect(calls("set_agent_hooks")).toHaveLength(0)

    const before = calls("get_agent_sessions").length
    await user.click(screen.getByRole("button", { name: "Add hooks to Claude Code" }))
    expect(calls("set_agent_hooks")).toEqual([{ agent: "claudeCode", enabled: true }])
    expect(await screen.findByRole("button", { name: "Remove Claude Code hooks" })).toBeVisible()
    expect(calls("get_agent_sessions")).toHaveLength(before + 1)
  }, 30_000)

  it("reads the hook status again after a failed change and keeps the error", async () => {
    handlers.set_agent_hooks = () => {
      throw "file is read-only"
    }
    const { user } = open("agents")
    await user.click(
      await screen.findByRole("button", { name: "Manage hooks" }, { timeout: 15_000 })
    )
    await user.click(await screen.findByRole("button", { name: "Set up Codex hooks" }))
    handlers.get_agent_hooks = ({ agent }) => ({ ...hooksOff, agent, status: "incomplete" })
    await user.click(screen.getByRole("button", { name: "Add hooks to Codex" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("file is read-only")
    expect(screen.getByRole("button", { name: "Repair Codex hooks" })).toBeEnabled()
  }, 30_000)

  it("shows a storage error until the user dismisses it", async () => {
    const { user } = open("agents")
    await waitFor(() => expect(events.count("usage-storage:error")).toBe(1))
    await events.emit("usage-storage:error", { message: "disk full" })
    await events.emit("usage-data:changed")
    expect(screen.getByRole("alert")).toHaveTextContent("disk full")
    await user.click(screen.getByRole("button", { name: "Dismiss" }))
    expect(screen.queryByText("disk full")).not.toBeInTheDocument()
    await act(async () => {})
  }, 30_000)
})

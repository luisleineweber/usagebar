import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ComponentProps } from "react"
import { describe, expect, it, vi } from "vitest"

import { AgentMonitorTray } from "@/components/agent-monitor/agent-monitor-tray"
import { AgentMonitorView } from "@/components/agent-monitor/agent-monitor-view"
import type { AgentMonitorData, AgentMonitorSession } from "@/lib/agent-monitor"
import { AGENT_NOW, agentSessions as s } from "@/test/agent-sessions"

const ready = (...sessions: AgentMonitorSession[]): AgentMonitorData => ({
  state: "ready",
  sessions,
})

function renderView(
  data: AgentMonitorData,
  props: Partial<ComponentProps<typeof AgentMonitorView>> = {}
) {
  return render(
    <AgentMonitorView
      data={data}
      nowMs={AGENT_NOW}
      onOpenSetup={vi.fn()}
      onRetry={vi.fn()}
      {...props}
    />
  )
}

function getRow(title: string): HTMLElement {
  const row = screen.getByTitle(title).closest("li")
  if (!row) throw new Error(`No row for ${title}`)
  return row
}

describe("AgentMonitorView", () => {
  it("shows project, agent, status, duration, model and last activity", () => {
    renderView(ready(s.approval, s.input))
    const row = getRow("UsageBar")
    expect(row).toHaveTextContent("Claude Code · 4m 21s · claude-opus-5-5")
    expect(row).toHaveTextContent("Last activity 2m ago")
    expect(within(row).getByText("Approval needed")).toBeVisible()
  })

  it("separates an approval from a normal question by text, icon and outline", () => {
    renderView(ready(s.approval, s.input))
    const approval = screen.getByText("Approval needed").parentElement
    const input = screen.getByText("Waiting for input").parentElement
    expect(approval).toHaveClass("border-warning")
    expect(input).not.toHaveClass("border-warning")
    expect(approval?.querySelector("svg")?.innerHTML).not.toBe(
      input?.querySelector("svg")?.innerHTML
    )
  })

  it("names missing values and never shows request tokens as session usage", () => {
    renderView(ready(s.unreported))
    expect(getRow("Project not reported")).toHaveTextContent(
      "Codex · Duration unknown · Model not reported"
    )
    expect(screen.getByText(/Usage per session is not available/)).toBeVisible()
    expect(screen.queryByText(/1,?540/)).not.toBeInTheDocument()
  })

  it("never shows a working directory", () => {
    const { container } = renderView(ready({ ...s.working, workingDirectory: "C:\\private\\demo" }))
    expect(container.innerHTML).not.toContain("private")
  })

  it("labels a silent session with its last reported state", () => {
    renderView(ready({ ...s.staleApproval, state: "waitingForInput" }))
    const row = getRow("Garden Notes")
    expect(within(row).getByText("No recent activity")).toBeVisible()
    expect(row).toHaveTextContent("Last reported: Waiting for input")
  })

  it("shows an unconfirmed approval in its own group and weaker than a confirmed one", () => {
    renderView(ready(s.approval, s.staleApproval))
    const group = screen.getByRole("region", { name: "Approval unconfirmed" })
    const status = within(group).getByText("Approval needed, unconfirmed").parentElement
    expect(status).not.toHaveClass("border-warning")
    expect(screen.getByRole("status")).toHaveTextContent(
      "1 waiting for approval · 1 approval unconfirmed"
    )
    expect(screen.getByRole("button", { name: "Needs attention (2)" })).toBeVisible()
  })

  it("does not call an ended session completed", () => {
    renderView(ready({ ...s.disconnected, completedAtMs: s.disconnected.lastActivityMs }))
    expect(within(getRow("Archive Tool")).getByText("Session ended")).toBeVisible()
  })

  it("filters to sessions that need attention and returns from an empty result", async () => {
    const user = userEvent.setup()
    const { rerender } = renderView(ready(s.approval, s.working))
    await user.click(screen.getByRole("button", { name: "Needs attention (1)" }))
    expect(screen.queryByTitle("luis-dashboard")).not.toBeInTheDocument()
    expect(getRow("UsageBar")).toBeVisible()

    rerender(
      <AgentMonitorView
        data={ready(s.working)}
        nowMs={AGENT_NOW}
        onOpenSetup={vi.fn()}
        onRetry={vi.fn()}
      />
    )
    expect(screen.getByText("No session needs your attention")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Show all sessions" }))
    expect(getRow("luis-dashboard")).toBeVisible()
  })

  it("groups by project and by agent", async () => {
    const user = userEvent.setup()
    renderView(ready(s.approval, s.working, s.input))
    await user.click(screen.getByRole("radio", { name: "Project" }))
    const project = screen.getByRole("region", { name: "UsageBar" })
    expect(within(project).getByTitle("Claude Code")).toBeVisible()

    await user.click(screen.getByRole("radio", { name: "Agent" }))
    const codex = screen.getByRole("region", { name: "Codex" })
    expect(within(codex).getAllByRole("listitem")).toHaveLength(2)
  })

  it("nests open subagents and folds finished ones", async () => {
    const user = userEvent.setup()
    renderView(ready(s.working, s.subagentApproval, s.subagentCompleted))
    const open = screen.getByRole("list", { name: "Open subagents of luis-dashboard" })
    expect(within(open).getByText("Approval needed")).toBeVisible()
    expect(screen.getByRole("region", { name: "Needs attention" })).toContainElement(open)

    const finished = screen.getByText("Finished subagents (1)")
    expect(finished.closest("details")).not.toHaveAttribute("open")
    await user.click(finished)
    expect(finished.closest("details")).toHaveAttribute("open")
  })

  it("names a subagent without a tracked parent", () => {
    renderView(ready(s.subagentWorking))
    expect(getRow("luis-dashboard")).toHaveTextContent("Subagent, parent not tracked")
  })

  it("tells apart subagents whose IDs share a start", () => {
    const ids = ["019b2f4e-1111-7000-8000-0000aaaa1111", "019b2f4e-1111-7000-8000-0000bbbb2222"]
    renderView(ready(s.working, ...ids.map((sessionId) => ({ ...s.subagentWorking, sessionId }))))
    expect(screen.getByTitle("Subagent aaaa1111")).toBeVisible()
    expect(screen.getByTitle("Subagent bbbb2222")).toBeVisible()
  })

  it("limits finished sessions until the user asks for all", async () => {
    const user = userEvent.setup()
    const finished = Array.from({ length: 7 }, (_, index) => ({
      ...s.completed,
      sessionId: `done-${index}`,
    }))
    renderView(ready(...finished))
    expect(screen.getAllByRole("listitem")).toHaveLength(5)
    await user.click(screen.getByRole("button", { name: "Show 2 more" }))
    expect(screen.getAllByRole("listitem")).toHaveLength(7)
    await user.click(screen.getByRole("button", { name: "Show fewer" }))
    expect(screen.getAllByRole("listitem")).toHaveLength(5)
  })

  it("offers focus only for identified windows", async () => {
    const user = userEvent.setup()
    const onFocus = vi.fn()
    const key = JSON.stringify(["codex", "codex-dashboard", null])
    renderView(ready(s.working, s.approval), { focus: { keys: new Set([key]), onFocus } })
    await user.click(screen.getByRole("button", { name: /^Show window/ }))
    expect(onFocus).toHaveBeenCalledExactlyOnceWith(key)
    expect(screen.queryByText(/cannot open an agent window/)).not.toBeInTheDocument()
  })

  it("explains that focus is not available", () => {
    renderView(ready(s.working))
    expect(screen.queryByRole("button", { name: /^Show window/ })).not.toBeInTheDocument()
    expect(screen.getByText(/cannot open an agent window/)).toBeVisible()
  })

  it("keeps loading, off, empty and error apart", async () => {
    const user = userEvent.setup()
    const onOpenSetup = vi.fn()
    const onRetry = vi.fn()
    const { unmount } = renderView({ state: "loading" })
    expect(screen.getByRole("status")).toHaveTextContent("Loading agent sessions")
    unmount()

    const off = renderView({ state: "off" }, { onOpenSetup })
    await user.click(screen.getByRole("button", { name: "Set up monitoring" }))
    expect(onOpenSetup).toHaveBeenCalledOnce()
    off.unmount()

    const empty = renderView(ready())
    expect(screen.getByText("No agent sessions")).toBeVisible()
    empty.unmount()

    renderView({ state: "error", message: "unsupported monitor snapshot" }, { onRetry })
    expect(screen.getByRole("alert")).toHaveTextContent("unsupported monitor snapshot")
    expect(screen.queryByText("No agent sessions")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it("stops the clock of retained sessions at their last update", () => {
    renderView(
      {
        state: "error",
        message: "read failed",
        retained: { sessions: [s.working], observedAtMs: AGENT_NOW },
      },
      { nowMs: AGENT_NOW + 10 * 60_000 }
    )
    expect(screen.getByRole("alert")).toHaveTextContent("from the last update, 10m ago")
    expect(getRow("luis-dashboard")).toHaveTextContent("12m 34s")
  })
})

describe("AgentMonitorTray", () => {
  const renderTray = (data: AgentMonitorData, onOpen = vi.fn()) =>
    render(<AgentMonitorTray data={data} nowMs={AGENT_NOW} onOpen={onOpen} />)

  it("lists the three most urgent open sessions and counts the rest", async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    renderTray(ready(s.completed, s.unreported, s.working, s.failed, s.approval, s.input), onOpen)
    expect(screen.getByRole("status")).toHaveTextContent(
      "1 waiting for approval · 1 waiting for input · 1 failed · 2 active"
    )
    expect(screen.getAllByRole("listitem")).toHaveLength(3)
    expect(screen.queryByTitle("Vinyl Match")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Open (2 more) agent sessions" }))
    expect(onOpen).toHaveBeenCalledOnce()
  })

  it("shows the subagent state that needs the user", () => {
    renderTray(ready(s.working, s.subagentApproval))
    expect(getRow("luis-dashboard")).toHaveTextContent("Codex subagent")
    expect(screen.getByText("Approval needed")).toBeVisible()
  })

  it("keeps an unconfirmed approval above more active sessions than fit", () => {
    const active = Array.from({ length: 4 }, (_, index) => ({
      ...s.working,
      sessionId: `active-${index}`,
      project: `Active ${index}`,
    }))
    renderTray(ready(...active, s.staleApproval))
    const rows = screen.getAllByRole("listitem")
    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent("Garden Notes")
    expect(rows[0]).toHaveTextContent("Approval needed, unconfirmed")
    expect(screen.getByRole("status")).toHaveTextContent("1 approval unconfirmed · 4 active")
    expect(screen.getByRole("button", { name: "Open (2 more) agent sessions" })).toBeVisible()
  })

  it("puts a confirmed approval above an unconfirmed one", () => {
    renderTray(ready(s.working, s.staleApproval, s.approval))
    expect(screen.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      expect.stringContaining("UsageBar"),
      expect.stringContaining("Garden Notes"),
      expect.stringContaining("luis-dashboard"),
    ])
  })

  it("shows the unconfirmed approval of a subagent, not its active parent", () => {
    renderTray(
      ready(s.working, { ...s.subagentApproval, lastActivityMs: s.staleApproval.lastActivityMs })
    )
    expect(getRow("luis-dashboard")).toHaveTextContent("Codex subagent")
    expect(screen.getByText("Approval needed, unconfirmed")).toBeVisible()
  })

  it.each(["waitingForInput", "working"] as const)("does not list a silent %s session", (state) => {
    renderTray(ready({ ...s.staleApproval, state }))
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent("1 without recent activity")
  })

  it("names a subagent whose parent is not tracked", () => {
    renderTray(ready(s.subagentWorking))
    expect(getRow("luis-dashboard")).toHaveTextContent("Codex subagent")
  })

  it.each([
    [{ state: "loading" }, "Loading agent sessions"],
    [{ state: "off" }, "Monitoring is off"],
    [{ state: "error", message: "x" }, "Agent sessions did not load"],
    [
      {
        state: "error",
        message: "x",
        retained: { sessions: [s.working], observedAtMs: AGENT_NOW - 120_000 },
      },
      "Update failed. Last update 2m ago.",
    ],
    [ready(), "No active agents"],
  ] satisfies [AgentMonitorData, string][])("describes %o", (data, text) => {
    renderTray(data)
    expect(screen.getByRole("status")).toHaveTextContent(text)
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument()
  })
})

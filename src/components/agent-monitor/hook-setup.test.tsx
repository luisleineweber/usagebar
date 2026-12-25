import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { HookSetup, type AgentHookSetup } from "@/components/agent-monitor/hook-setup"

const off: AgentHookSetup = {
  agent: "claudeCode",
  status: "off",
  configPath: "C:\\Users\\demo\\.claude\\settings.json",
}

function renderSetup(...agents: AgentHookSetup[]) {
  const actions = { onAdd: vi.fn(), onRemove: vi.fn(), onCheck: vi.fn() }
  return { ...render(<HookSetup agents={agents} {...actions} />), ...actions }
}

describe("HookSetup", () => {
  it("shows the file, the stored data and the undo path before it adds hooks", async () => {
    const user = userEvent.setup()
    const { onAdd } = renderSetup(off)
    await user.click(screen.getByRole("button", { name: "Set up Claude Code hooks" }))
    expect(onAdd).not.toHaveBeenCalled()

    const review = screen.getByRole("group", { name: "Review the change to Claude Code" })
    expect(review).toHaveTextContent(off.configPath)
    expect(review).toHaveTextContent("Prompts, replies, transcripts, and full folder paths.")
    expect(review).toHaveTextContent("UsageBar removes only the entries that it added.")

    await user.click(screen.getByRole("button", { name: "Add hooks to Claude Code" }))
    expect(onAdd).toHaveBeenCalledExactlyOnceWith("claudeCode")
  })

  it("changes nothing when the user cancels", async () => {
    const user = userEvent.setup()
    const { onAdd } = renderSetup(off)
    await user.click(screen.getByRole("button", { name: "Set up Claude Code hooks" }))
    await user.click(screen.getByRole("button", { name: "Cancel" }))
    expect(screen.queryByRole("group")).not.toBeInTheDocument()
    expect(onAdd).not.toHaveBeenCalled()
  })

  it("keeps keyboard focus when a button goes away", async () => {
    const user = userEvent.setup()
    renderSetup({ ...off, status: "incomplete" })
    const repair = screen.getByRole("button", { name: "Repair Claude Code hooks" })
    const heading = screen.getByRole("heading", { name: "Claude Code" })

    await user.click(repair)
    await user.click(screen.getByRole("button", { name: "Cancel" }))
    expect(repair).toHaveFocus()

    await user.click(repair)
    await user.click(screen.getByRole("button", { name: "Add hooks to Claude Code" }))
    expect(heading).toHaveFocus()

    repair.focus()
    await user.click(screen.getByRole("button", { name: "Remove Claude Code hooks" }))
    await user.click(screen.getByRole("button", { name: "Remove hooks from Claude Code" }))
    expect(heading).toHaveFocus()
  })

  it("mentions the trust review only for Codex", async () => {
    const user = userEvent.setup()
    renderSetup(off, { ...off, agent: "codex" })
    await user.click(screen.getByRole("button", { name: "Set up Claude Code hooks" }))
    expect(screen.queryByText(/trust the new hooks/)).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Set up Codex hooks" }))
    expect(screen.getByText(/trust the new hooks/)).toBeVisible()
  })

  it("removes installed hooks only after the review", async () => {
    const user = userEvent.setup()
    const { onRemove } = renderSetup({ ...off, status: "on" })
    expect(screen.queryByRole("button", { name: /Set up/ })).not.toBeInTheDocument()
    const remove = screen.getByRole("button", { name: "Remove Claude Code hooks" })
    await user.click(remove)
    expect(screen.getByRole("group")).toHaveTextContent(off.configPath)
    await user.click(screen.getByRole("button", { name: "Cancel" }))
    expect(remove).toHaveFocus()
    expect(onRemove).not.toHaveBeenCalled()

    await user.click(remove)
    await user.click(screen.getByRole("button", { name: "Remove hooks from Claude Code" }))
    expect(onRemove).toHaveBeenCalledExactlyOnceWith("claudeCode")
  })

  it("offers repair and removal for an incomplete setup", async () => {
    const user = userEvent.setup()
    const { onAdd } = renderSetup({ ...off, status: "incomplete" })
    expect(screen.getByRole("button", { name: "Remove Claude Code hooks" })).toBeEnabled()
    await user.click(screen.getByRole("button", { name: "Repair Claude Code hooks" }))
    await user.click(screen.getByRole("button", { name: "Add hooks to Claude Code" }))
    expect(onAdd).toHaveBeenCalledOnce()
  })

  it.each([
    ["adding", "off", "Adding Claude Code hooks"],
    ["removing", "on", "Removing Claude Code hooks"],
  ] as const)("blocks actions while %s", (pending, status, name) => {
    renderSetup({ ...off, status, pending })
    expect(screen.getByRole("button", { name })).toBeDisabled()
  })

  it.each(["checking", "unknown"] as const)("offers no change while the status is %s", (status) => {
    renderSetup({ ...off, status })
    expect(
      screen.queryByRole("button", { name: /Set up|Repair|Remove|Add/ })
    ).not.toBeInTheDocument()
  })

  it("shows a failure and lets the user check again", async () => {
    const user = userEvent.setup()
    const { onCheck } = renderSetup({ ...off, error: "hook file changed" })
    expect(screen.getByRole("alert")).toHaveTextContent("hook file changed")
    await user.click(screen.getByRole("button", { name: "Check again" }))
    expect(onCheck).toHaveBeenCalledExactlyOnceWith("claudeCode")
  })
})

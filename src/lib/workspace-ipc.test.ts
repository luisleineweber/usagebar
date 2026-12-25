import { beforeEach, describe, expect, it, vi } from "vitest"

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }))
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }))

import * as ipc from "@/lib/workspace-ipc"
import { analyticsQuery } from "@/test/analytics-reports"

const timeZone = ipc.localTimeZone()

describe("workspace IPC", () => {
  beforeEach(() => {
    invokeMock.mockResolvedValue({})
  })

  it.each([
    [
      () => ipc.getUsageAnalytics(analyticsQuery),
      "get_usage_analytics",
      { query: analyticsQuery, timeZone },
    ],
    [() => ipc.getSubscriptions(), "get_subscriptions", { timeZone }],
    [
      () => ipc.compareSubscriptionPlan("sub", "plan"),
      "compare_subscription_plan",
      { subscriptionId: "sub", alternativePlanId: "plan", timeZone },
    ],
    [
      () => ipc.getRecommendation("threeHours"),
      "get_recommendation",
      { horizon: { kind: "threeHours" }, timeZone },
    ],
    [() => ipc.getAgentSessions(), "get_agent_sessions", undefined],
    [() => ipc.getAgentHooks("codex"), "get_agent_hooks", { agent: "codex" }],
    [
      () => ipc.setAgentHooks("claudeCode", true),
      "set_agent_hooks",
      { agent: "claudeCode", enabled: true },
    ],
    [() => ipc.openWorkspaceWindow("agents"), "open_workspace_window", { view: "agents" }],
  ])("%# sends the contract arguments", async (call, command, args) => {
    await call()
    expect(invokeMock).toHaveBeenCalledExactlyOnceWith(command, args)
  })

  it("wraps a save request and accepts the empty answer", async () => {
    invokeMock.mockResolvedValue(null)
    const request = {
      kind: "plan",
      plan: { id: "p", providerId: "codex", name: "Plus", limits: [] },
      price: null,
    } as const
    await ipc.saveSubscription({ ...request, plan: { ...request.plan, limits: [] } })
    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("save_subscription", { request })
  })

  it("treats a missing payload as a failure", async () => {
    invokeMock.mockResolvedValue(null)
    await expect(ipc.getAgentSessions()).rejects.toThrow("no answer from get_agent_sessions")
  })

  it("ends the rest of the day at the next local midnight", () => {
    const now = new Date(2026, 11, 31, 22, 15)
    expect(ipc.toHorizon("restOfDay", now)).toEqual({
      kind: "restOfDay",
      endsAtMs: new Date(2027, 0, 1).getTime(),
    })
  })
})

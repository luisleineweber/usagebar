import { invoke } from "@tauri-apps/api/core"

import type { AgentKind, AgentMonitorSession } from "@/lib/agent-monitor"
import type { HorizonChoice } from "@/lib/recommendation-presentation"
import type { RecommendationHorizon, RecommendationReceipt } from "@/lib/recommendation-receipt"
import type {
  KnownWindow,
  ProviderAccount,
  SaveRequest,
  SimulationResult,
  SubscriptionsData,
} from "@/lib/subscription-contract"
import type { AnalyticsData, AnalyticsQuery } from "@/lib/usage-analytics"

/** Frontend side of docs/roadmap/integration-contract.md. Every rejection is shown as an error. */

export const USAGE_DATA_CHANGED_EVENT = "usage-data:changed"
export const AGENT_SESSIONS_CHANGED_EVENT = "agent-sessions:changed"
export const USAGE_STORAGE_ERROR_EVENT = "usage-storage:error"
export const WORKSPACE_OPEN_EVENT = "workspace:open"

export const WORKSPACE_VIEWS = ["analytics", "subscriptions", "agents"] as const
export type WorkspaceView = (typeof WORKSPACE_VIEWS)[number]

export type SubscriptionsPayload = Omit<Extract<SubscriptionsData, { state: "ready" }>, "state"> & {
  accounts: ProviderAccount[]
  windows: KnownWindow[]
}

export type AgentSessionsPayload =
  | { state: "off" }
  | { state: "ready"; sessions: AgentMonitorSession[] }

export type AgentHooksPayload = {
  agent: AgentKind
  status: "off" | "on" | "incomplete" | "unknown"
  configPath: string
  error?: string | null
}

/** A command that answers without a payload has failed. It does not mean "no data". */
async function request<T extends object>(
  command: string,
  args?: Record<string, unknown>
): Promise<T> {
  const result = await invoke<T | null>(command, args)
  if (typeof result !== "object" || result === null) {
    throw new Error(`UsageBar got no answer from ${command}`)
  }
  return result
}

export function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}

export function isWorkspaceView(value: unknown): value is WorkspaceView {
  return WORKSPACE_VIEWS.some((view) => view === value)
}

export function toHorizon(choice: HorizonChoice, now: Date): RecommendationHorizon {
  if (choice !== "restOfDay") return { kind: choice }
  const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  return { kind: "restOfDay", endsAtMs: endOfDay.getTime() }
}

export function getUsageAnalytics(query: AnalyticsQuery): Promise<AnalyticsData> {
  return request("get_usage_analytics", { query, timeZone: localTimeZone() })
}

export function getSubscriptions(): Promise<SubscriptionsPayload> {
  return request("get_subscriptions", { timeZone: localTimeZone() })
}

export async function saveSubscription(saveRequest: SaveRequest): Promise<void> {
  await invoke("save_subscription", { request: saveRequest })
}

export function compareSubscriptionPlan(
  subscriptionId: string,
  alternativePlanId: string
): Promise<SimulationResult> {
  return request("compare_subscription_plan", {
    subscriptionId,
    alternativePlanId,
    timeZone: localTimeZone(),
  })
}

export function getRecommendation(choice: HorizonChoice): Promise<RecommendationReceipt> {
  return request("get_recommendation", {
    horizon: toHorizon(choice, new Date()),
    timeZone: localTimeZone(),
  })
}

export function getAgentSessions(): Promise<AgentSessionsPayload> {
  return request("get_agent_sessions")
}

export function getAgentHooks(agent: AgentKind): Promise<AgentHooksPayload> {
  return request("get_agent_hooks", { agent })
}

/** Changes a configuration file of the agent. Call it only after the user confirmed the review. */
export function setAgentHooks(agent: AgentKind, enabled: boolean): Promise<AgentHooksPayload> {
  return request("set_agent_hooks", { agent, enabled })
}

export async function openWorkspaceWindow(view: WorkspaceView): Promise<void> {
  await invoke("open_workspace_window", { view })
}

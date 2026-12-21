import type {
  MetricAvailability,
  PluginOutput,
  ProgressFormat,
  ProviderInstanceRef,
  UsageHistoryEntry,
} from "./plugin-types"

export type DataProvenance = {
  source: "provider" | "local" | "manual" | "derived"
  observedAtMs: number
  freshness: "fresh" | "stale" | "retained"
}

export type QuotaWindow = {
  windowId: string
  resetsAt?: string
  periodDurationMs?: number
} & (
  | { state: "known"; used: number; limit: number | null; format: ProgressFormat }
  | { state: MetricAvailability | "missing" | "inactive" }
)

export type UsageSnapshot = {
  version: 1
  instance: ProviderInstanceRef
  provenance: DataProvenance
  windows: QuotaWindow[]
  error?: NonNullable<PluginOutput["error"]>["category"]
}

export type UsageSample = Pick<UsageSnapshot, "instance" | "provenance"> & {
  window: Extract<QuotaWindow, { state: "known" }>
}

export type ForecastConfidence = "low" | "medium" | "high"
export type ForecastResult =
  | { state: "unavailable"; reason: "insufficientHistory" | "stale" | "noLimit" }
  | { state: "estimated"; exhaustionAtMs: number | null; confidence: ForecastConfidence }

export type RecommendationReason = "capacity" | "resetSoon" | "insufficientData" | "exhausted"
export type ProviderRecommendation = {
  instance: ProviderInstanceRef
  reason: RecommendationReason
  windowId: string
}

export type AgentStatus = "running" | "waiting" | "completed" | "failed" | "unknown"
export type AgentEvent = { sessionId: string; status: AgentStatus; occurredAtMs: number }
export type AgentSession = { instance: ProviderInstanceRef; lastEvent: AgentEvent }
export type ProjectUsage = UsageHistoryEntry & { project: string; instance: ProviderInstanceRef }
export type SubscriptionPlan = {
  instance: ProviderInstanceRef
  name: string
  monthlyPriceUsd: number | null
  provenance: DataProvenance
}
export type SubscriptionValue =
  | { state: "unknown" }
  | { state: "estimated"; equivalentApiCostUsd: number; monthlyPriceUsd: number }
export type NotificationDecision =
  | { action: "notify"; deduplicationKey: string }
  | { action: "suppress"; reason: "disabled" | "duplicate" | "stale" | "insufficientData" }

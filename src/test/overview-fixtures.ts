import type { DisplayPluginState } from "@/hooks/app/use-app-plugin-views"
import type { MetricLine } from "@/lib/plugin-types"
import type {
  RecommendationAssessment,
  RecommendationReceipt,
  RejectionReason,
} from "@/lib/recommendation-receipt"

/** Synthetic data for tests and previews. Production code must not import this file. */
export const NOW = Date.parse("2026-06-01T10:00:00Z")
export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
const SESSION = 5 * HOUR
const WEEK = 7 * 24 * HOUR

type ProgressLine = Extract<MetricLine, { type: "progress" }>

export function progress(
  label: string,
  used: number | null,
  patch: Partial<ProgressLine> = {}
): ProgressLine {
  return { type: "progress", label, used, limit: 100, format: { kind: "percent" }, ...patch }
}

export const session = (used: number, resetInMs = 2 * HOUR) =>
  progress("Session", used, {
    resetsAt: new Date(NOW + resetInMs).toISOString(),
    periodDurationMs: SESSION,
  })

export const weekly = (used: number, resetInMs = 3 * 24 * HOUR) =>
  progress("Weekly", used, {
    resetsAt: new Date(NOW + resetInMs).toISOString(),
    periodDurationMs: WEEK,
  })

export function provider(
  id: string,
  name: string,
  lines: MetricLine[],
  patch: Partial<DisplayPluginState> = {}
): DisplayPluginState {
  return {
    meta: {
      id,
      name,
      iconUrl: "icon.svg",
      primaryCandidates: [],
      lines: lines.map(({ type, label }) => ({ type, label, scope: "overview" })),
    },
    data: { providerId: id, displayName: name, iconUrl: "icon.svg", lines },
    loading: false,
    error: null,
    lastManualRefreshAt: null,
    lastSuccessAt: NOW - 2 * MINUTE,
    ...patch,
  }
}

export const codex = provider("codex", "Codex", [session(38), weekly(45)])
export const claude = provider("claude", "Claude", [session(82), weekly(41)])
export const cursor = provider("cursor", "Cursor", [
  progress("Credits", 12.4, { limit: 20, format: { kind: "dollars" } }),
  progress("Total usage", 62),
  progress("Requests", 340, { limit: 500, format: { kind: "count", suffix: "requests" } }),
])
export const copilot = provider("copilot", "Copilot", [
  progress("Premium", 0, { limit: 300, format: { kind: "count", suffix: "requests" } }),
])
export const gemini = provider("gemini", "Gemini", [weekly(100, 20 * HOUR)])

/** The last probe failed and the values are from the probe before it. */
export const retained = provider("claude", "Claude", [session(30), weekly(41)], {
  error: "Token expired. Run `claude` to sign in again.",
  lastSettledError: "Token expired. Run `claude` to sign in again.",
  errorCategory: "credentialExpired",
  lastSuccessAt: NOW - 90 * MINUTE,
})
export const failed = provider("cursor", "Cursor", [], {
  data: null,
  error: "The provider returned an unexpected response.",
  errorCategory: "providerResponse",
  lastSuccessAt: null,
})
export const stale = provider("codex", "Codex", [session(100, -HOUR), weekly(45)], {
  lastSuccessAt: NOW - 6 * HOUR,
})
export const loading: DisplayPluginState = {
  ...codex,
  data: null,
  loading: true,
  lastSuccessAt: null,
}

export function ranked(
  providerId: string,
  patch: Partial<RecommendationAssessment> = {},
  instanceId?: string
): RecommendationAssessment {
  const instance = instanceId ? { providerId, instanceId } : { providerId }
  return {
    candidate: {
      instance,
      windows: [
        {
          report: { windowId: "session" },
          reading: { state: "known", used: 38, limit: 100, format: { kind: "percent" } },
          freshness: "fresh",
        },
      ],
    },
    recommendation: { instance, reason: "capacity", windowId: "session" },
    rejections: [],
    adjustments: [],
    binding: {
      windowId: "session",
      remaining: 62,
      format: { kind: "percent" },
      runtimeMs: null,
      resetInMs: 2 * HOUR,
    },
    confidence: "medium",
    dataAgeMs: 2 * MINUTE,
    ...patch,
  }
}

export function rejected(
  providerId: string,
  reason: RejectionReason,
  windowId: string | null = "weekly",
  patch: Partial<RecommendationAssessment> = {}
): RecommendationAssessment {
  return ranked(providerId, {
    recommendation: null,
    rejections: [{ windowId, reason }],
    binding: null,
    confidence: null,
    ...patch,
  })
}

export function receipt(patch: Partial<RecommendationReceipt> = {}): RecommendationReceipt {
  return {
    version: 1,
    request: { nowMs: NOW, horizon: { kind: "oneHour" } },
    durationMs: HOUR,
    outcome: "recommended",
    ranked: [
      ranked("codex"),
      ranked("claude", {
        confidence: "low",
        adjustments: ["resetWithinHorizon"],
        binding: {
          windowId: "session",
          remaining: 18,
          format: { kind: "percent" },
          runtimeMs: 66 * MINUTE,
          resetInMs: 2 * HOUR,
        },
      }),
    ],
    rejected: [
      rejected("cursor", "insufficientHistory", "totalUsage"),
      rejected("gemini", "exhausted", "weekly", {
        binding: {
          windowId: "weekly",
          remaining: 0,
          format: { kind: "percent" },
          runtimeMs: 0,
          resetInMs: 20 * HOUR,
        },
      }),
    ],
    retainedOver: null,
    ...patch,
  }
}

export const insufficientData = receipt({
  outcome: "insufficientData",
  ranked: [],
  rejected: [
    rejected("codex", "rollingRecoveryUnknown", "session"),
    rejected("claude", "insufficientHistory", "weekly"),
  ],
})

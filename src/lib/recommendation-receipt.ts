import type {
  DataProvenance,
  ForecastConfidence,
  ProviderRecommendation,
  QuotaWindow,
} from "@/lib/domain"
import type { ProgressFormat, ProviderInstanceRef } from "@/lib/plugin-types"

/**
 * The parts of the Rust recommendation receipt (version 1) that the overview reads.
 * Rust owns every calculation. The UI only words the result.
 */
export type RecommendationHorizon =
  | { kind: "fifteenMinutes" | "thirtyMinutes" | "oneHour" | "threeHours" }
  | { kind: "restOfDay"; endsAtMs: number }
  | { kind: "custom"; durationMs: number }

export type RejectionReason =
  | "unavailable"
  | "availabilityUnknown"
  | "providerError"
  | "activeIncident"
  | "capabilityMissing"
  | "capabilitiesUnknown"
  | "modelMissing"
  | "modelsUnknown"
  | "noWindows"
  | "ageUnknown"
  | "stale"
  | "retained"
  | "readingUnknown"
  | "readingUnsupported"
  | "readingMissing"
  | "readingInactive"
  | "noLimit"
  | "exhausted"
  | "rollingRecoveryUnknown"
  | "resetUnknown"
  | "resetPassed"
  | "insufficientHistory"
  | "capacityUnknown"
  | "insufficientRuntime"

export type RecommendationAdjustment = "resetWithinHorizon" | "incidentUnknown" | "costUnknown"

export type RecommendationOutcome =
  | "recommended"
  | "retainedPrevious"
  | "noCandidates"
  | "allExhausted"
  | "insufficientData"
  | "noEligibleCandidate"

type ReceiptReading =
  | Pick<Extract<QuotaWindow, { state: "known" }>, "state" | "used" | "limit" | "format">
  | { state: Exclude<QuotaWindow["state"], "known"> }

export type RecommendationAssessment = {
  candidate: {
    instance: ProviderInstanceRef
    windows: {
      report: { windowId: string }
      reading: ReceiptReading
      freshness: DataProvenance["freshness"]
    }[]
  }
  recommendation: ProviderRecommendation | null
  /** A null windowId means that the reason concerns the whole provider instance. */
  rejections: { windowId: string | null; reason: RejectionReason }[]
  adjustments: RecommendationAdjustment[]
  binding: {
    windowId: string
    remaining: number
    format: ProgressFormat
    /** null when no exhaustion is projected before the reset. */
    runtimeMs: number | null
    resetInMs: number | null
  } | null
  confidence: ForecastConfidence | null
  dataAgeMs: number | null
}

export type RecommendationReceipt = {
  /** Only version 1 is supported. The section rejects any other version visibly. */
  version: number
  request: { nowMs: number; horizon: RecommendationHorizon }
  durationMs: number
  outcome: RecommendationOutcome
  /** The first entry is the recommendation, the rest are alternatives. */
  ranked: RecommendationAssessment[]
  rejected: RecommendationAssessment[]
  retainedOver: ProviderInstanceRef | null
}

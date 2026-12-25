import type { DisplayPluginState } from "@/hooks/app/use-app-plugin-views"
import type { ProviderInstanceRef } from "@/lib/plugin-types"
import { formatCompactDuration } from "@/lib/pace-tooltip"
import { providerInstanceKey } from "@/lib/provider-instance"
import { formatAmount, formatPercent } from "@/lib/quota-format"
import type {
  RecommendationAdjustment,
  RecommendationAssessment,
  RecommendationHorizon,
  RecommendationReceipt,
  RejectionReason,
} from "@/lib/recommendation-receipt"

/** Account names by `providerInstanceKey`. */
export type AccountLabels = ReadonlyMap<string, string>

export const HORIZON_OPTIONS = [
  { value: "fifteenMinutes", label: "15 minutes" },
  { value: "thirtyMinutes", label: "30 minutes" },
  { value: "oneHour", label: "1 hour" },
  { value: "threeHours", label: "3 hours" },
  { value: "restOfDay", label: "Rest of day" },
] as const satisfies readonly {
  value: Exclude<RecommendationHorizon["kind"], "custom">
  label: string
}[]

export type HorizonChoice = (typeof HORIZON_OPTIONS)[number]["value"]

/** `{window}` is replaced by the window name, or by "A limit" when there is none. */
const REJECTION_TEXT = {
  unavailable: "Not available right now.",
  availabilityUnknown: "Availability is unknown.",
  providerError: "The last update failed.",
  activeIncident: "The provider reports an incident.",
  capabilityMissing: "Does not have a required capability.",
  capabilitiesUnknown: "Its capabilities are unknown.",
  modelMissing: "Does not offer the required model.",
  modelsUnknown: "Its models are unknown.",
  noWindows: "Reports no limits to compare.",
  ageUnknown: "{window}: the age of the data is unknown.",
  stale: "{window}: the data is too old.",
  retained: "{window}: only the last known value is available.",
  readingUnknown: "{window}: current usage is unknown.",
  readingUnsupported: "{window}: the provider does not report usage.",
  readingMissing: "{window}: no usage data was reported.",
  readingInactive: "{window}: this limit is inactive.",
  noLimit: "{window}: no limit was reported.",
  exhausted: "{window}: limit reached.",
  rollingRecoveryUnknown:
    "{window}: this is a rolling limit, and the provider does not report when capacity returns.",
  resetUnknown: "{window}: the reset time is unknown.",
  resetPassed: "{window}: the reset time has passed. Waiting for new data.",
  insufficientHistory:
    "{window}: not enough usage history yet. A new weekly window needs about 8 hours of data.",
  capacityUnknown: "{window}: remaining capacity cannot be estimated.",
  insufficientRuntime: "{window}: likely to run out during this period.",
} satisfies Record<RejectionReason, string>

const ADJUSTMENT_TEXT = {
  resetWithinHorizon: "A limit resets during this period, so confidence is low.",
  incidentUnknown: "Incident status is unknown.",
  costUnknown: "Cost is unknown.",
} satisfies Record<RecommendationAdjustment, string>

const NO_RECOMMENDATION_TITLE = {
  noCandidates: "No providers to compare",
  allExhausted: "Every provider has reached a limit",
  insufficientData: "Not enough data for a recommendation",
  noEligibleCandidate: "No provider fits this period",
}

export type RecommendationEntry = {
  key: string
  name: string
  providerId: string
  detail: string
  notes: string[]
  assessment: RecommendationAssessment
}

export type RecommendationView =
  | { state: "unreadable" }
  | { state: "outdated" }
  | {
      state: "recommended"
      best: RecommendationEntry
      keptOver: string | null
      alternatives: RecommendationEntry[]
      rejected: RecommendationEntry[]
    }
  | { state: "none"; title: string; rejected: RecommendationEntry[] }

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "")
}

/** Uses the manifest label when the window ID matches one, otherwise a readable form of the ID. */
function windowName(plugin: DisplayPluginState | undefined, windowId: string): string {
  const label = plugin?.meta.lines.find((line) => slug(line.label) === slug(windowId))?.label
  if (label) return label
  const words = windowId
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .trim()
  return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase()
}

function capacityText(
  assessment: RecommendationAssessment,
  plugin: DisplayPluginState | undefined,
  elapsedMs: number
): string {
  const { binding, candidate } = assessment
  if (!binding) return ""
  const reading = candidate.windows.find(
    (window) => window.report.windowId === binding.windowId
  )?.reading
  const limit = reading?.state === "known" ? reading.limit : null
  const amount =
    binding.format.kind === "percent" && limit
      ? formatPercent((binding.remaining / limit) * 100)
      : formatAmount(binding.remaining, binding.format)
  const parts = [`${amount} left in ${windowName(plugin, binding.windowId)}`]
  if (binding.runtimeMs === null) {
    parts.push("not expected to run out before the reset")
  } else {
    const runtime = formatCompactDuration(binding.runtimeMs - elapsedMs) ?? "<1m"
    parts.push(`about ${runtime} at the recent pace`)
  }
  return parts.join(" · ")
}

/** An exhausted limit explains more than any data gap. The binding one recovers last. */
function primaryReason({ rejections, binding }: RecommendationAssessment) {
  const exhausted = rejections.filter((item) => item.reason === "exhausted")
  return (
    exhausted.find((item) => item.windowId === binding?.windowId) ?? exhausted[0] ?? rejections[0]
  )
}

export function presentRecommendation(
  receipt: RecommendationReceipt,
  plugins: readonly DisplayPluginState[],
  accountLabels: AccountLabels,
  nowMs: number
): RecommendationView {
  if (receipt.version !== 1) return { state: "unreadable" }
  const elapsedMs = Math.max(0, nowMs - receipt.request.nowMs)
  // The planned period is over, so the advice no longer describes the time ahead.
  if (elapsedMs >= receipt.durationMs) return { state: "outdated" }

  const instances = [...receipt.ranked, ...receipt.rejected].map((item) => item.candidate.instance)
  const pluginFor = (instance: ProviderInstanceRef) =>
    plugins.find((plugin) => plugin.meta.id === instance.providerId)

  function nameOf(instance: ProviderInstanceRef): string {
    const name = pluginFor(instance)?.meta.name ?? instance.providerId
    const isAmbiguous =
      instances.filter((other) => other.providerId === instance.providerId).length > 1
    const account =
      accountLabels.get(providerInstanceKey(instance)) ??
      (isAmbiguous ? (instance.instanceId ?? "default account") : null)
    return account ? `${name} (${account})` : name
  }

  function rejectionText(assessment: RecommendationAssessment): string {
    const primary = primaryReason(assessment)
    if (!primary) return "No reason was given."
    const plugin = pluginFor(assessment.candidate.instance)
    const window = primary.windowId === null ? "A limit" : windowName(plugin, primary.windowId)
    const text = REJECTION_TEXT[primary.reason].replace("{window}", window)
    const resetInMs = assessment.binding?.resetInMs
    if (primary.reason !== "exhausted" || resetInMs == null) return text
    const recovery = formatCompactDuration(resetInMs - elapsedMs)
    return recovery ? `${text} Resets in ${recovery}.` : text
  }

  function entry(assessment: RecommendationAssessment): RecommendationEntry {
    const { instance } = assessment.candidate
    const plugin = pluginFor(instance)
    const isRejected = assessment.rejections.length > 0
    return {
      key: providerInstanceKey(instance),
      name: nameOf(instance),
      providerId: instance.providerId,
      detail: isRejected ? rejectionText(assessment) : capacityText(assessment, plugin, elapsedMs),
      notes: assessment.adjustments.map((item) => ADJUSTMENT_TEXT[item]),
      assessment,
    }
  }

  const rejected = receipt.rejected.map(entry)
  switch (receipt.outcome) {
    case "recommended":
    case "retainedPrevious": {
      const [best, ...alternatives] = receipt.ranked.map(entry)
      if (!best) return { state: "unreadable" }
      return {
        state: "recommended",
        best,
        keptOver: receipt.retainedOver ? nameOf(receipt.retainedOver) : null,
        alternatives,
        rejected,
      }
    }
    case "noCandidates":
    case "allExhausted":
    case "insufficientData":
    case "noEligibleCandidate": {
      return {
        state: "none",
        title: NO_RECOMMENDATION_TITLE[receipt.outcome],
        rejected,
      }
    }
  }
}

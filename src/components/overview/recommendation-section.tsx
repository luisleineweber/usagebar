import { ChevronDown } from "lucide-react"
import type { ReactNode } from "react"

import { ConfidenceIndicator } from "@/components/ui/confidence-indicator"
import { FilterSelect } from "@/components/ui/filter-control"
import { InlineRecommendation } from "@/components/ui/inline-recommendation"
import { SectionHeader } from "@/components/ui/section-header"
import { ErrorState } from "@/components/ui/state-message"
import { StatusIndicator } from "@/components/ui/status-indicator"
import type { DisplayPluginState } from "@/hooks/app/use-app-plugin-views"
import {
  HORIZON_OPTIONS,
  presentRecommendation,
  type AccountLabels,
  type HorizonChoice,
  type RecommendationEntry,
} from "@/lib/recommendation-presentation"
import type { RecommendationReceipt } from "@/lib/recommendation-receipt"
import { formatCompactDuration } from "@/lib/pace-tooltip"
import { formatRelativeTime } from "@/lib/relative-time"

/** Reasons shown before the user opens the full list. */
const COMPACT_REASONS = 2

type RecommendationSectionProps = {
  receipt: RecommendationReceipt
  plugins: readonly DisplayPluginState[]
  accountLabels: AccountLabels
  nowMs: number
  openProvider: (providerId: string) => (() => void) | undefined
  onHorizonChange?: (horizon: HorizonChoice) => void
}

function EntryList({
  label,
  entries,
  openProvider,
}: {
  label: string
  entries: RecommendationEntry[]
  openProvider: (providerId: string) => (() => void) | undefined
}) {
  return (
    <ul aria-label={label} className="space-y-1.5">
      {entries.map(({ key, name, providerId, detail, notes }) => {
        const open = openProvider(providerId)
        return (
          <li key={key} className="text-xs [overflow-wrap:anywhere]">
            {open ? (
              <button
                type="button"
                aria-label={`${name}: open details`}
                onClick={open}
                className="min-h-6 cursor-pointer rounded-sm text-left text-sm font-medium underline-offset-2 hover:underline"
              >
                {name}
              </button>
            ) : (
              <span className="text-sm font-medium">{name}</span>
            )}
            {[detail, ...notes].map((text) => (
              <p key={text} className="text-muted-foreground tabular-nums">
                {text}
              </p>
            ))}
          </li>
        )
      })}
    </ul>
  )
}

function Disclosure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="group">
      <summary className="flex min-h-6 cursor-pointer list-none items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
        <ChevronDown aria-hidden="true" className="size-3.5 -rotate-90 group-open:rotate-0" />
        {label}
      </summary>
      <div className="space-y-3 pt-1 pl-4.5">{children}</div>
    </details>
  )
}

export function RecommendationSection({
  receipt,
  plugins,
  accountLabels,
  nowMs,
  openProvider,
  onHorizonChange,
}: RecommendationSectionProps) {
  const view = presentRecommendation(receipt, plugins, accountLabels, nowMs)
  const kind = receipt.request.horizon.kind
  const horizonLabel =
    HORIZON_OPTIONS.find((option) => option.value === kind)?.label ??
    formatCompactDuration(receipt.durationMs) ??
    "Custom"

  return (
    <section aria-labelledby="overview-recommendation" className="space-y-2">
      <SectionHeader
        id="overview-recommendation"
        title="Recommendation"
        action={
          view.state === "unreadable" ? undefined : onHorizonChange ? (
            <FilterSelect<HorizonChoice | "custom">
              label="Planning horizon"
              value={kind}
              options={
                kind === "custom"
                  ? [...HORIZON_OPTIONS, { value: "custom", label: horizonLabel }]
                  : HORIZON_OPTIONS
              }
              onValueChange={(value) => {
                if (value && value !== "custom") onHorizonChange(value)
              }}
            />
          ) : (
            <span className="text-xs text-muted-foreground">{horizonLabel}</span>
          )
        }
      />

      {view.state === "unreadable" ? (
        <ErrorState
          title="Recommendation unavailable"
          message="UsageBar could not read this recommendation. Your usage data below is not affected."
        />
      ) : view.state === "outdated" ? (
        <StatusIndicator tone="neutral" label="The last recommendation is out of date" />
      ) : view.state === "none" ? (
        <>
          <StatusIndicator tone="neutral" label={view.title} className="font-medium" />
          <EntryList
            label="Reasons"
            entries={view.rejected.slice(0, COMPACT_REASONS)}
            openProvider={openProvider}
          />
          {view.rejected.length > COMPACT_REASONS ? (
            <Disclosure label={`${view.rejected.length - COMPACT_REASONS} more providers`}>
              <EntryList
                label="More reasons"
                entries={view.rejected.slice(COMPACT_REASONS)}
                openProvider={openProvider}
              />
            </Disclosure>
          ) : null}
        </>
      ) : (
        <RecommendedProvider
          view={view}
          ageMs={nowMs - receipt.request.nowMs}
          openProvider={openProvider}
        />
      )}
    </section>
  )
}

function RecommendedProvider({
  view: { best, keptOver, alternatives, rejected },
  ageMs,
  openProvider,
}: {
  view: Extract<ReturnType<typeof presentRecommendation>, { state: "recommended" }>
  ageMs: number
  openProvider: (providerId: string) => (() => void) | undefined
}) {
  const { recommendation, confidence, dataAgeMs } = best.assessment
  const open = openProvider(best.providerId)
  const others = alternatives.length + rejected.length
  return (
    <>
      <InlineRecommendation
        providerName={best.name}
        reason={recommendation?.reason ?? "capacity"}
        detail={best.detail}
        action={open ? { label: "Details", onClick: open } : undefined}
      />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {confidence ? <ConfidenceIndicator confidence={confidence} /> : null}
        <span className="tabular-nums">
          {dataAgeMs === null
            ? "Data age unknown"
            : `Data from ${formatRelativeTime(dataAgeMs + Math.max(0, ageMs))}`}
        </span>
      </div>
      {best.notes.map((note) => (
        <p key={note} className="text-xs text-muted-foreground">
          {note}
        </p>
      ))}
      {keptOver ? (
        <p className="text-xs text-muted-foreground">
          Kept from last time. {keptOver} is about as good.
        </p>
      ) : null}
      {others > 0 ? (
        <Disclosure label={`Other providers (${others})`}>
          {alternatives.length > 0 ? (
            <EntryList label="Alternatives" entries={alternatives} openProvider={openProvider} />
          ) : null}
          {rejected.length > 0 ? (
            <div className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground">Not suitable now</p>
              <EntryList label="Not suitable now" entries={rejected} openProvider={openProvider} />
            </div>
          ) : null}
        </Disclosure>
      ) : null}
    </>
  )
}

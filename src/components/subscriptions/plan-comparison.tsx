import { useId, useRef, useState, type ReactNode } from "react"

import { Fact, PriceLine, WRAP_STATUS } from "@/components/subscriptions/subscription-detail"
import { Button } from "@/components/ui/button"
import { ConfidenceIndicator } from "@/components/ui/confidence-indicator"
import { SectionHeader } from "@/components/ui/section-header"
import { StatusIndicator } from "@/components/ui/status-indicator"
import { getErrorMessage } from "@/lib/error-utils"
import type {
  Assumption,
  KnownWindow,
  Plan,
  PriceEntry,
  PriceStatus,
  Simulation,
  SimulationResult,
  SubscriptionEntry,
  SubscriptionReport,
} from "@/lib/subscription-contract"
import {
  dateIn,
  describeDifference,
  describeImpact,
  effectivePrice,
  entryName,
  formatInstant,
  planOf,
  reasonText,
} from "@/lib/subscription-presentation"

const ASSUMPTIONS = {
  usageStaysTheSame: "You keep using it as recorded.",
  limitsAppliedRetroactively: "The other plan's limits are applied to past usage.",
  lastSampleBeforeResetIsLowerBound: "Usage after the last reading before a reset is not known.",
  suppliedExchangeRate: "Prices are converted with a supplied exchange rate.",
} satisfies Record<Assumption, string>

const SELECT_CLASS =
  "h-8 w-full min-w-0 rounded-md border border-control-border bg-background px-2 text-sm dark:[color-scheme:dark]"

function Choice({
  label,
  value,
  onChange,
  children,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  children: ReactNode
}) {
  const id = useId()
  return (
    <div className="min-w-0 flex-[1_1_11rem]">
      <label htmlFor={id} className="mb-1 block text-xs font-medium">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={SELECT_CLASS}
      >
        {children}
      </select>
    </div>
  )
}

/** The engine reports no price status for a plan without a subscription. */
function statusOf(price: PriceEntry | null): PriceStatus {
  if (!price) return { state: "missing" }
  return { state: price.charge.state, entry: price }
}

function Comparison({
  simulation,
  report,
  current,
  alternative,
  alternativePrice,
  windows,
}: {
  simulation: Simulation
  report: SubscriptionReport
  current: Plan
  alternative: Plan
  alternativePrice: PriceStatus
  windows: readonly KnownWindow[]
}) {
  const { impact, assumptions, monthlyPriceDifference } = simulation
  const overall = describeImpact(impact)
  const label = (windowId: string) =>
    windows.find((window) => window.windowId === windowId)?.label ?? windowId
  // The simulation replays quota readings only, so gaps in usage records do not affect it.
  const gaps = simulation.windows.flatMap(({ windowId, impact: window }) => {
    if (window.state !== "estimated") {
      return [`${label(windowId)}: ${describeImpact(window).title}`]
    }
    return window.coverage < 1 ? [`${label(windowId)}: some quota cycles have no readings`] : []
  })
  if (report.price.state === "stale") gaps.push("The current plan's price may be out of date.")

  return (
    <div className="space-y-3 text-xs">
      <div className="grid gap-3 @sm:grid-cols-2">
        <div className="min-w-0">
          <p className="font-medium">Current plan: {current.name}</p>
          <PriceLine price={report.price} />
        </div>
        <div className="min-w-0">
          <p className="font-medium">Other plan: {alternative.name}</p>
          <PriceLine price={alternativePrice} />
        </div>
      </div>
      <dl>
        <Fact term="Price difference">{describeDifference(monthlyPriceDifference)}</Fact>
      </dl>

      <div>
        <p className="font-medium">Would your recorded usage fit?</p>
        <StatusIndicator tone={overall.tone} label={overall.title} className={WRAP_STATUS} />
        {overall.details.map((detail) => (
          <p key={detail} className="text-muted-foreground">
            {detail}
          </p>
        ))}
        {simulation.windows.length === 1 ? (
          <p className="text-muted-foreground">
            Quota window compared: {label(simulation.windows[0].windowId)}.
          </p>
        ) : null}
        {impact.state !== "estimated" ? (
          <p className="text-muted-foreground">
            The price alone does not show whether this plan would cover your usage.
          </p>
        ) : null}
      </div>

      {simulation.windows.length > 1 ? (
        <div>
          <p className="font-medium">Limits by quota window</p>
          <ul className="space-y-1">
            {simulation.windows.map((window) => {
              const summary = describeImpact(window.impact)
              return (
                <li key={window.windowId}>
                  <span className="font-medium">{label(window.windowId)}:</span> {summary.title}
                  <span className="block text-muted-foreground">{summary.details.join(" ")}</span>
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}

      {impact.state === "estimated" ? (
        <p className="flex flex-wrap items-center gap-x-2">
          Comparison: <ConfidenceIndicator confidence={impact.confidence} />
        </p>
      ) : (
        <p>Comparison: no confidence rating without an estimate.</p>
      )}

      {gaps.length > 0 ? (
        <div>
          <p className="font-medium">Incomplete data</p>
          <ul className="list-disc pl-4">
            {gaps.map((gap) => (
              <li key={gap}>{gap}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="text-muted-foreground">
        <p>Assumes:</p>
        <ul className="list-disc pl-4">
          {assumptions.map((assumption) => (
            <li key={assumption}>{ASSUMPTIONS[assumption]}</li>
          ))}
          {assumptions.includes("suppliedExchangeRate")
            ? report.exchangeRates.map((rate) => (
                <li key={`${rate.from}${rate.to}`}>
                  1 {rate.from} = {rate.rate} {rate.to} ({rate.source}, {formatInstant(rate.asOfMs)}
                  )
                </li>
              ))
            : null}
        </ul>
        <p className="mt-1">
          This compares recorded prices and limits. It does not recommend a plan.
        </p>
      </div>
    </div>
  )
}

type State =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "error"; message: string }
  | SimulationResult

type PlanComparisonProps = {
  entries: readonly SubscriptionEntry[]
  plans: readonly Plan[]
  prices: Record<string, PriceEntry[]>
  windows: readonly KnownWindow[]
  onCompare: (subscriptionId: string, alternativePlanId: string) => Promise<SimulationResult>
}

export function PlanComparison({
  entries,
  plans,
  prices,
  windows,
  onCompare,
}: PlanComparisonProps) {
  const [chosenSubscription, setSubscription] = useState("")
  const [chosenPlan, setPlan] = useState("")
  const [result, setResult] = useState<State>({ state: "idle" })
  const request = useRef(0)

  const comparable = entries.flatMap((entry) => {
    if (entry.report.state !== "ready") return []
    const current = planOf(plans, entry)
    const others = plans.filter(
      (plan) => plan.providerId === current.providerId && plan.id !== current.id
    )
    return others.length > 0 ? [{ entry, report: entry.report.report, current, others }] : []
  })

  const heading = <SectionHeader level={3} title="Compare plans" />
  if (comparable.length === 0) {
    return (
      <section className="space-y-2">
        {heading}
        <p className="text-xs text-muted-foreground">
          Add another plan of a provider you subscribe to, then compare the two here.
        </p>
      </section>
    )
  }

  const selected =
    comparable.find((item) => item.entry.subscription.id === chosenSubscription) ?? comparable[0]
  const alternative = selected.others.find((plan) => plan.id === chosenPlan) ?? selected.others[0]

  const reset = () => {
    request.current += 1
    setResult({ state: "idle" })
  }
  const compare = async () => {
    const id = ++request.current
    setResult({ state: "loading" })
    let next: State
    try {
      next = await onCompare(selected.entry.subscription.id, alternative.id)
    } catch (error) {
      next = { state: "error", message: getErrorMessage(error, "Unknown error") }
    }
    // A late answer must not appear under a different selection.
    if (request.current === id) setResult(next)
  }

  const day = dateIn(selected.report.endMs - 1, selected.entry.subscription.timeZone)

  return (
    <section className="@container space-y-2">
      {heading}
      <div className="flex flex-wrap items-end gap-2">
        <Choice
          label="Subscription"
          value={selected.entry.subscription.id}
          onChange={(value) => {
            setSubscription(value)
            setPlan("")
            reset()
          }}
        >
          {comparable.map((item) => (
            <option key={item.entry.subscription.id} value={item.entry.subscription.id}>
              {entryName(item.entry, item.current)}
            </option>
          ))}
        </Choice>
        <Choice
          label="Compare with"
          value={alternative.id}
          onChange={(value) => {
            setPlan(value)
            reset()
          }}
        >
          {selected.others.map((plan) => (
            <option key={plan.id} value={plan.id}>
              {plan.name}
            </option>
          ))}
        </Choice>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={result.state === "loading"}
          onClick={() => void compare()}
        >
          Compare
        </Button>
      </div>
      <div aria-live="polite">
        {result.state === "loading" ? (
          <p className="text-xs text-muted-foreground">Comparing…</p>
        ) : result.state === "error" ? (
          <p role="alert" className="text-xs text-destructive">
            The comparison failed: {result.message}
          </p>
        ) : result.state === "unavailable" ? (
          <p className="text-xs text-muted-foreground">
            No comparison: {reasonText(result.reason)}
          </p>
        ) : result.state === "ready" &&
          // A data refresh can change the selection without a click.
          result.simulation.subscriptionId === selected.entry.subscription.id &&
          result.simulation.alternativePlanId === alternative.id ? (
          <Comparison
            simulation={result.simulation}
            report={selected.report}
            current={selected.current}
            alternative={alternative}
            alternativePrice={statusOf(effectivePrice(prices[alternative.id] ?? [], day))}
            windows={windows.filter((window) => window.providerId === selected.current.providerId)}
          />
        ) : null}
      </div>
    </section>
  )
}

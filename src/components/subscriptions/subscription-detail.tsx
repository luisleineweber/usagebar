import { TriangleAlert } from "lucide-react"
import type { ReactNode } from "react"

import { Button } from "@/components/ui/button"
import { ConfidenceIndicator } from "@/components/ui/confidence-indicator"
import { StatusIndicator } from "@/components/ui/status-indicator"
import type {
  Activity,
  KnownWindow,
  PriceEntry,
  PriceStatus,
  SubscriptionEntry,
  SubscriptionReport,
  WindowReport,
} from "@/lib/subscription-contract"
import {
  PRICE_REASONS,
  bounded,
  coverageNote,
  describeEvidence,
  formatAmount,
  formatCharge,
  formatDate,
  formatInstant,
  formatMoney,
  metricText,
  plural,
  reasonText,
  usageBound,
} from "@/lib/subscription-presentation"

/** StatusIndicator truncates its label. These sentences must stay readable in the tray. */
export const WRAP_STATUS = "items-start [&>span]:whitespace-normal"

/** A term and its value on one line, or stacked when the column is narrow. */
export function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
      <dt className="text-muted-foreground">{term}</dt>
      <dd className="min-w-0 [overflow-wrap:anywhere] tabular-nums">{children}</dd>
    </div>
  )
}

export function PriceLine({ price }: { price: PriceStatus }) {
  if (price.state === "missing") {
    return <p className="text-xs text-muted-foreground">{PRICE_REASONS.missing}</p>
  }
  const { entry } = price
  return (
    <div className="min-w-0 text-xs">
      <p className="text-sm tabular-nums">{formatCharge(entry.charge)}</p>
      <p className="[overflow-wrap:anywhere] text-muted-foreground">
        {describeEvidence(entry.evidence)} · valid from {formatDate(entry.effectiveDate)}
      </p>
      {price.state === "stale" ? (
        <StatusIndicator tone="warning" label="Price may be out of date" />
      ) : null}
    </div>
  )
}

function ActivityStatus({ activity }: { activity: Activity }) {
  if (activity.state === "active") {
    return <StatusIndicator tone="success" label="Used in this period" />
  }
  if (activity.state === "inactive") {
    return <StatusIndicator tone="neutral" label="Not used in this period" />
  }
  return (
    <StatusIndicator
      tone="neutral"
      label={`Usage unknown: ${reasonText(activity.reason)}`}
      className={WRAP_STATUS}
    />
  )
}

function percent(share: number): string {
  if (share > 0 && share < 0.01) return "<1%"
  if (share > 0.99 && share < 1) return ">99%"
  return `${Math.round(share * 100)}%`
}

function WindowUsage({ window, label }: { window: WindowReport; label: string }) {
  const { utilization } = window
  if (utilization.state === "unavailable") {
    return (
      <Fact term={label}>
        {reasonText(utilization.reason, { missing: "No completed cycle with readings" })}
      </Fact>
    )
  }
  const { averageUtilization, exhaustedCycles, completedCycles, possibleCycles } = utilization.value
  const partial = possibleCycles !== null && completedCycles < possibleCycles
  return (
    <Fact term={label}>
      {percent(averageUtilization)} used on average · limit reached in {exhaustedCycles} of{" "}
      {plural(completedCycles, "cycle")}
      {partial ? ` · only ${completedCycles} of ${possibleCycles} have readings` : null}
    </Fact>
  )
}

function UsageFigures({ report }: { report: SubscriptionReport }) {
  const bound = usageBound(report.coverage)
  const note = coverageNote(report.coverage)
  const api = report.apiEquivalentCost
  return (
    <>
      {note ? (
        <div className="flex gap-1.5 text-xs">
          <TriangleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0 text-warning" />
          <p className="min-w-0">{note}</p>
        </div>
      ) : null}
      <dl className="space-y-0.5 text-xs">
        <Fact term="API-equivalent value (estimate)">
          {metricText(api, (value) => bounded(formatAmount(value), bound, "usage"))}
        </Fact>
        <Fact term="Active days">
          {metricText(report.activeDays, (days) => bounded(String(days), bound, "usage"))}
        </Fact>
      </dl>
    </>
  )
}

function MoreFigures({
  report,
  windows,
  timeZone,
}: {
  report: SubscriptionReport
  windows: readonly KnownWindow[]
  timeZone: string
}) {
  const bound = usageBound(report.coverage)
  return (
    <dl className="space-y-0.5">
      <Fact term="Period">
        {formatInstant(report.startMs, timeZone)} to {formatInstant(report.endMs - 1, timeZone)}
      </Fact>
      <Fact term="Subscription cost for these days">
        {metricText(report.periodCost, formatAmount, PRICE_REASONS)}
      </Fact>
      <Fact term="API-equivalent value ÷ subscription cost">
        {metricText(
          report.apiEquivalentMultiplier,
          (value) => bounded(`${value.toFixed(1)}×`, bound, "usage"),
          PRICE_REASONS
        )}
      </Fact>
      <Fact term="Cost per active day">
        {metricText(
          report.costPerActiveDay,
          (value) => bounded(formatAmount(value), bound, "perUnit"),
          PRICE_REASONS
        )}
      </Fact>
      <Fact term="Cost per session">
        {metricText(
          report.costPerSession,
          (value) => bounded(formatAmount(value), bound, "perUnit"),
          PRICE_REASONS
        )}
      </Fact>
      <Fact term="Charged by the provider">
        {metricText(
          report.chargedCostUsd,
          (value) =>
            bounded(
              formatMoney({ amountMinor: Math.round(value * 100), currency: "USD" }),
              bound,
              "usage"
            ),
          { missing: "Not reported", incompleteUsage: "Not reported" }
        )}
      </Fact>
      {report.windows.map((window) => (
        <WindowUsage
          key={window.windowId}
          window={window}
          label={
            windows.find((known) => known.windowId === window.windowId)?.label ?? window.windowId
          }
        />
      ))}
      {report.exchangeRates.map((rate) => (
        <Fact key={`${rate.from}${rate.to}`} term="Exchange rate">
          1 {rate.from} = {rate.rate} {rate.to} ({rate.source}, {formatInstant(rate.asOfMs)})
        </Fact>
      ))}
    </dl>
  )
}

type SubscriptionDetailProps = {
  entry: SubscriptionEntry
  name: string
  prices: readonly PriceEntry[]
  windows: readonly KnownWindow[]
  ended: boolean
  onEdit: () => void
  onPriceChange: () => void
}

export function SubscriptionDetail({
  entry,
  name,
  prices,
  windows,
  ended,
  onEdit,
  onPriceChange,
}: SubscriptionDetailProps) {
  const { report: result, subscription } = entry
  return (
    <li className="min-w-0 space-y-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h4 className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{name}</h4>
        <div className="flex gap-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={onEdit}
            data-opener={`edit:${subscription.id}`}
            aria-label={`Edit ${name}`}
          >
            Edit
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={onPriceChange}
            data-opener={`price:${subscription.id}`}
            aria-label={`Add price change for ${name}`}
          >
            Price change
          </Button>
        </div>
      </div>
      {ended && subscription.endDate ? (
        <p className="text-xs text-muted-foreground">
          Ended. {formatDate(subscription.endDate)} was the first day without it.
        </p>
      ) : null}

      {result.state === "error" ? (
        <p role="alert" className="text-xs text-destructive">
          The report could not be loaded: {result.message}
        </p>
      ) : result.state === "unavailable" ? (
        <p className="text-xs text-muted-foreground">No report: {reasonText(result.reason)}</p>
      ) : (
        <>
          <PriceLine price={result.report.price} />
          <ActivityStatus activity={result.report.activity} />
          <UsageFigures report={result.report} />
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            Data for these figures:
            <ConfidenceIndicator confidence={result.report.confidence} />
          </p>
          <details className="text-xs">
            <summary className="cursor-pointer py-1 text-muted-foreground hover:text-foreground">
              Usage details and price history
            </summary>
            <div className="space-y-3 pt-1">
              <MoreFigures
                report={result.report}
                windows={windows}
                timeZone={subscription.timeZone}
              />
              <div>
                <p className="font-medium">Price history</p>
                {prices.length === 0 ? (
                  <p className="text-muted-foreground">{PRICE_REASONS.missing}</p>
                ) : (
                  <ul className="space-y-1">
                    {prices.map((price) => (
                      <li key={`${price.effectiveDate}:${price.evidence.observedAtMs}`}>
                        <span className="tabular-nums">
                          From {formatDate(price.effectiveDate)}: {formatCharge(price.charge)}
                        </span>
                        <span className="block [overflow-wrap:anywhere] text-muted-foreground">
                          {describeEvidence(price.evidence)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </details>
        </>
      )}
    </li>
  )
}

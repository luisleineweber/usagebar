import { useEffect, useRef, useState } from "react"

import { PlanComparison } from "@/components/subscriptions/plan-comparison"
import { PlanForm } from "@/components/subscriptions/plan-form"
import { PriceLine, SubscriptionDetail } from "@/components/subscriptions/subscription-detail"
import { Button } from "@/components/ui/button"
import { SectionHeader } from "@/components/ui/section-header"
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/state-message"
import type {
  KnownWindow,
  Plan,
  PriceEntry,
  ProviderAccount,
  ReportResult,
  SaveRequest,
  SimulationResult,
  SubscriptionEntry,
  SubscriptionsData,
} from "@/lib/subscription-contract"
import type { PlanFormTarget } from "@/lib/subscription-form"
import {
  PRICE_REASONS,
  dateIn,
  daysBetween,
  effectivePrice,
  entryName,
  formatAmount,
  formatCharge,
  formatCycle,
  formatDate,
  formatInstant,
  formatMoney,
  hasEnded,
  metricText,
  planOf,
  plural,
  reasonText,
  recurringTotals,
} from "@/lib/subscription-presentation"

type Named = { entry: SubscriptionEntry; name: string; ended: boolean }

function noReport(result: Exclude<ReportResult, { state: "ready" }>): string {
  return result.state === "error" ? "The report could not be loaded" : reasonText(result.reason)
}

function RecurringCost({
  entries,
  plans,
  nowMs,
}: {
  entries: readonly SubscriptionEntry[]
  plans: readonly Plan[]
  nowMs: number
}) {
  const { currencies, excluded } = recurringTotals(entries, plans, nowMs)
  return (
    <section className="space-y-1">
      <SectionHeader level={3} title="Recurring cost" />
      {currencies.length === 0 ? (
        <p className="text-xs text-muted-foreground">No recurring price to add up.</p>
      ) : (
        <ul className="space-y-1">
          {currencies.map((group) => (
            <li key={group.currency}>
              <p className="text-sm tabular-nums">
                {group.charges
                  .map((charge) => `${formatMoney(charge.total)} ${formatCycle(charge.cycle)}`)
                  .join(" + ")}
              </p>
              <p className="text-xs text-muted-foreground">
                {group.currency} ·{" "}
                {plural(
                  group.charges.reduce((sum, charge) => sum + charge.count, 0),
                  "subscription"
                )}
                {group.stale > 0 ? ` · ${plural(group.stale, "price")} may be out of date` : null}
              </p>
            </li>
          ))}
        </ul>
      )}
      {currencies.length > 1 || currencies.some((group) => group.charges.length > 1) ? (
        <p className="text-xs text-muted-foreground">
          Different currencies and billing cycles are listed separately and are not converted.
        </p>
      ) : null}
      {excluded.length > 0 ? (
        <div className="text-xs text-muted-foreground">
          <p>Not included:</p>
          <ul className="list-disc pl-4">
            {excluded.map((item) => (
              <li key={item.id}>
                {item.name}: {item.why}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}

/** A list, not a table: three columns break names apart in the tray. */
function CostByProvider({ items }: { items: readonly Named[] }) {
  const cost = ({ entry }: Named) => {
    const { report: result } = entry
    if (result.state !== "ready") return noReport(result)
    const { monthlyCost, annualizedCost, price } = result.report
    const month = metricText(
      monthlyCost,
      (value) => `${formatAmount(value)} per month`,
      PRICE_REASONS
    )
    const year = metricText(
      annualizedCost,
      (value) => `${formatAmount(value)} per year`,
      PRICE_REASONS
    )
    // Both usually miss for the same reason. Say it once.
    const text = month === year ? month : `${month} · ${year}`
    const stale = price.state === "stale" && monthlyCost.state !== "unavailable"
    return stale ? `${text} · price may be out of date` : text
  }
  return (
    <section className="space-y-1">
      <SectionHeader level={3} title="Cost by provider" />
      <ul className="divide-y text-xs">
        {[...items]
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((item) => (
            <li
              key={item.entry.subscription.id}
              className="flex flex-wrap items-baseline justify-between gap-x-3 py-1"
            >
              <span className="min-w-0 font-medium [overflow-wrap:anywhere]">
                {item.ended ? `${item.name} (ended)` : item.name}
              </span>
              <span className="min-w-0 tabular-nums">{cost(item)}</span>
            </li>
          ))}
      </ul>
    </section>
  )
}

function dueIn(days: number): string {
  if (days === 0) return "today"
  if (days === 1) return "tomorrow"
  return days < 0 ? "date has passed" : `in ${days} days`
}

function Renewals({ items, nowMs }: { items: readonly Named[]; nowMs: number }) {
  const dated: (Named & { date: string; charge: string })[] = []
  const undated: (Named & { why: string })[] = []
  for (const item of items) {
    const { report: result } = item.entry
    if (item.ended) continue
    if (result.state !== "ready") {
      undated.push({ ...item, why: noReport(result) })
      continue
    }
    const { nextRenewal, price } = result.report
    if (nextRenewal.state === "unavailable") {
      const why = reasonText(nextRenewal.reason, {
        missing: "No renewal date or price entered",
        unknown: "The price is unknown, so the cycle is too",
        unsupported: "No recurring price",
      })
      undated.push({ ...item, why })
    } else {
      dated.push({
        ...item,
        date: nextRenewal.value.date,
        charge: price.state === "missing" ? "" : formatCharge(price.entry.charge),
      })
    }
  }
  dated.sort((a, b) => a.date.localeCompare(b.date))

  return (
    <section className="space-y-1">
      <SectionHeader level={3} title="Renewals" />
      {dated.length + undated.length === 0 ? (
        <p className="text-xs text-muted-foreground">No running subscription.</p>
      ) : null}
      {dated.length > 0 ? (
        <ol className="space-y-1">
          {dated.map(({ entry, name, date, charge }) => (
            <li key={entry.subscription.id} className="text-xs">
              <p className="tabular-nums">
                <span className="font-medium">{formatDate(date)}</span>{" "}
                <span className="text-muted-foreground">
                  · {dueIn(daysBetween(dateIn(nowMs, entry.subscription.timeZone), date))}
                </span>
              </p>
              <p className="[overflow-wrap:anywhere]">
                {name}
                <span className="text-muted-foreground"> · {charge}</span>
              </p>
            </li>
          ))}
        </ol>
      ) : null}
      {undated.length > 0 ? (
        <ul className="space-y-1 text-xs text-muted-foreground">
          {undated.map(({ entry, name, why }) => (
            <li key={entry.subscription.id} className="[overflow-wrap:anywhere]">
              {name}: {why}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}

/** Only proven inactivity counts as unused. Every other gap says why. */
function Unused({ items }: { items: readonly Named[] }) {
  const running = items.filter((item) => !item.ended)
  const unused: (Named & { from: number; to: number })[] = []
  const unknown: (Named & { why: string })[] = []
  for (const item of running) {
    const { report: result } = item.entry
    if (result.state !== "ready") {
      unknown.push({ ...item, why: noReport(result) })
    } else if (result.report.activity.state === "inactive") {
      unused.push({ ...item, from: result.report.startMs, to: result.report.endMs - 1 })
    } else if (result.report.activity.state === "unknown") {
      unknown.push({ ...item, why: reasonText(result.report.activity.reason) })
    }
  }

  return (
    <section className="space-y-1">
      <SectionHeader level={3} title="Not used in this period" />
      {unused.length > 0 ? (
        <ul className="space-y-1 text-xs">
          {unused.map(({ entry, name, from, to }) => (
            <li key={entry.subscription.id}>
              <span className="font-medium">{name}</span>
              <span className="block text-muted-foreground">
                No usage from {formatInstant(from, entry.subscription.timeZone)} to{" "}
                {formatInstant(to, entry.subscription.timeZone)}, with complete provider data.
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">No subscription is confirmed as unused.</p>
      )}
      {unknown.length > 0 ? (
        <div className="text-xs text-muted-foreground">
          <p>Cannot tell:</p>
          <ul className="list-disc pl-4">
            {unknown.map(({ entry, name, why }) => (
              <li key={entry.subscription.id}>
                {name}: {why}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}

function OtherPlans({
  plans,
  prices,
  providerName,
  nowMs,
  onEdit,
  onPriceChange,
}: {
  plans: readonly Plan[]
  prices: Record<string, PriceEntry[]>
  providerName: (providerId: string) => string
  nowMs: number
  onEdit: (plan: Plan) => void
  onPriceChange: (plan: Plan) => void
}) {
  const today = dateIn(nowMs, Intl.DateTimeFormat().resolvedOptions().timeZone)
  return (
    <section className="space-y-1">
      <SectionHeader level={3} title="Plans without a subscription" />
      <ul className="divide-y">
        {plans.map((plan) => {
          const name = `${providerName(plan.providerId)} ${plan.name}`
          const price = effectivePrice(prices[plan.id] ?? [], today)
          return (
            <li
              key={plan.id}
              className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2"
            >
              <div className="min-w-0 flex-[1_1_10rem]">
                <p className="text-sm font-medium [overflow-wrap:anywhere]">{name}</p>
                <PriceLine
                  price={price ? { state: price.charge.state, entry: price } : { state: "missing" }}
                />
              </div>
              <div className="flex gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  data-opener={`edit:${plan.id}`}
                  aria-label={`Edit ${name}`}
                  onClick={() => onEdit(plan)}
                >
                  Edit
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  data-opener={`price:${plan.id}`}
                  aria-label={`Add price change for ${name}`}
                  onClick={() => onPriceChange(plan)}
                >
                  Price change
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

type SubscriptionsViewProps = {
  data: SubscriptionsData
  accounts: readonly ProviderAccount[]
  windows: readonly KnownWindow[]
  nowMs: number
  /** Resolve after the data shows the change. Reject to keep the form open. */
  onSave: (request: SaveRequest) => Promise<void>
  onCompare: (subscriptionId: string, alternativePlanId: string) => Promise<SimulationResult>
  onRetry?: () => void
}

export function SubscriptionsView({
  data,
  accounts,
  windows,
  nowMs,
  onSave,
  onCompare,
  onRetry,
}: SubscriptionsViewProps) {
  const [form, setForm] = useState<{ target: PlanFormTarget; opener: string } | null>(null)
  const [returnTo, setReturnTo] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  // The button that opened the form unmounts with the list. Give the focus back to it.
  useEffect(() => {
    if (returnTo === null) return
    const root = rootRef.current
    const opener = root?.querySelector<HTMLElement>(`[data-opener="${returnTo}"]`)
    ;(opener ?? root)?.focus()
    setReturnTo(null)
  }, [returnTo])

  const open = (target: PlanFormTarget, opener: string) => setForm({ target, opener })

  const content = () => {
    if (data.state === "loading") return <LoadingState label="Loading subscriptions" />
    if (data.state === "error") {
      return (
        <ErrorState
          title="Subscriptions could not be loaded"
          message={data.message}
          action={onRetry ? { label: "Try again", onClick: onRetry } : undefined}
        />
      )
    }
    const { subscriptions, plans, prices } = data
    if (form) {
      return (
        <PlanForm
          target={form.target}
          accounts={accounts}
          windows={windows}
          plans={plans}
          nowMs={nowMs}
          onSave={onSave}
          onClose={() => {
            setReturnTo(form.opener)
            setForm(null)
          }}
        />
      )
    }

    const items: Named[] = subscriptions.map((entry) => ({
      entry,
      name: entryName(entry, planOf(plans, entry)),
      ended: hasEnded(entry, nowMs),
    }))
    const subscribed = new Set(subscriptions.map((entry) => entry.subscription.planId))
    const others = plans.filter((plan) => !subscribed.has(plan.id))
    const providerName = (providerId: string) =>
      accounts.find((account) => account.instance.providerId === providerId)?.providerName ??
      providerId

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            data-opener="newSubscription"
            onClick={() => open({ kind: "newSubscription" }, "newSubscription")}
          >
            Add subscription
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-opener="newPlan"
            onClick={() => open({ kind: "newPlan" }, "newPlan")}
          >
            Add alternative plan
          </Button>
        </div>

        {items.length === 0 ? (
          <EmptyState
            title="No subscriptions yet"
            description="Add one with the price you pay. UsageBar does not look up prices."
          />
        ) : (
          <>
            <RecurringCost entries={subscriptions} plans={plans} nowMs={nowMs} />
            <CostByProvider items={items} />
            <Renewals items={items} nowMs={nowMs} />
            <Unused items={items} />
            <section>
              <SectionHeader
                level={3}
                title="Usage and value"
                description="API-equivalent value prices your usage at API list prices. It is not money you saved."
              />
              <ul className="divide-y">
                {items.map(({ entry, name, ended }) => {
                  const plan = planOf(plans, entry)
                  const { subscription } = entry
                  return (
                    <SubscriptionDetail
                      key={subscription.id}
                      entry={entry}
                      name={name}
                      ended={ended}
                      prices={prices[plan.id] ?? []}
                      windows={windows.filter((window) => window.providerId === plan.providerId)}
                      onEdit={() =>
                        open(
                          { kind: "editSubscription", subscription, plan },
                          `edit:${subscription.id}`
                        )
                      }
                      onPriceChange={() =>
                        open({ kind: "priceChange", plan }, `price:${subscription.id}`)
                      }
                    />
                  )
                })}
              </ul>
            </section>
            <PlanComparison
              entries={subscriptions}
              plans={plans}
              prices={prices}
              windows={windows}
              onCompare={onCompare}
            />
          </>
        )}

        {others.length > 0 ? (
          <OtherPlans
            plans={others}
            prices={prices}
            providerName={providerName}
            nowMs={nowMs}
            onEdit={(plan) => open({ kind: "editPlan", plan }, `edit:${plan.id}`)}
            onPriceChange={(plan) => open({ kind: "priceChange", plan }, `price:${plan.id}`)}
          />
        ) : null}
      </div>
    )
  }

  return (
    <div ref={rootRef} tabIndex={-1} className="min-w-0 space-y-3 outline-none">
      <SectionHeader title="Subscriptions" />
      {content()}
    </div>
  )
}

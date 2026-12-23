// Validates manual plan input at the form boundary. Rust validates again when it saves.

import type {
  ChargeInput,
  CycleUnit,
  KnownWindow,
  LimitValue,
  Plan,
  PlanLimit,
  PriceInput,
  ProviderAccount,
  SaveRequest,
  Subscription,
} from "./subscription-contract"
import { minorDigits } from "./subscription-presentation"

export type PlanFormTarget =
  | { kind: "newSubscription" }
  | { kind: "editSubscription"; subscription: Subscription; plan: Plan }
  | { kind: "newPlan" }
  | { kind: "editPlan"; plan: Plan }
  | { kind: "priceChange"; plan: Plan }

export type LimitDraft = { windowId: string; state: LimitValue["state"]; limit: string }

export type PlanFormValues = {
  /** Index into the accounts list, or empty while nothing is chosen. */
  account: string
  name: string
  chargeState: ChargeInput["state"]
  amount: string
  currency: string
  cycleCount: string
  cycleUnit: CycleUnit
  effectiveDate: string
  reference: string
  startDate: string
  endDate: string
  renewalDate: string
  timeZone: string
  limits: LimitDraft[]
}

export type PlanFormField = Exclude<keyof PlanFormValues, "limits"> | `limit:${string}`
export type PlanFormErrors = Partial<Record<PlanFormField, string>>

export const showsPlanFields = (target: PlanFormTarget) => target.kind !== "priceChange"
export const showsPriceFields = (target: PlanFormTarget) =>
  target.kind === "newSubscription" || target.kind === "newPlan" || target.kind === "priceChange"
export const showsSubscriptionFields = (target: PlanFormTarget) =>
  target.kind === "newSubscription" || target.kind === "editSubscription"

export function initialValues(target: PlanFormTarget, timeZone: string): PlanFormValues {
  const plan = "plan" in target ? target.plan : null
  const subscription = target.kind === "editSubscription" ? target.subscription : null
  return {
    account: "",
    name: plan?.name ?? "",
    chargeState: "known",
    amount: "",
    currency: "",
    cycleCount: "1",
    cycleUnit: "month",
    effectiveDate: "",
    reference: "",
    startDate: subscription?.startDate ?? "",
    endDate: subscription?.endDate ?? "",
    renewalDate: subscription?.renewalDate ?? "",
    timeZone: subscription?.timeZone ?? timeZone,
    limits:
      plan?.limits.map(({ windowId, value }) => ({
        windowId,
        state: value.state,
        limit: value.state === "known" ? String(value.limit) : "",
      })) ?? [],
  }
}

/** Accepts what `Money::parse` accepts, plus a ceiling that JSON numbers can carry. */
export function amountError(amount: string, currency: string): string | null {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(amount.trim())
  if (!match) return "Enter a number such as 12.50, without signs or thousands separators."
  const digits = minorDigits(currency)
  const fraction = (match[2] ?? "").replace(/0+$/, "")
  if (fraction.length > digits) {
    return digits === 0
      ? `${currency} has no decimal places.`
      : `${currency} allows at most ${digits} decimal places.`
  }
  const minor = BigInt(match[1] + fraction.padEnd(digits, "0"))
  return minor > BigInt(Number.MAX_SAFE_INTEGER) ? "This amount is too large." : null
}

function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false
  const ms = Date.parse(`${text}T00:00:00Z`)
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(text)
}

function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name })
    return true
  } catch {
    // Intl throws a RangeError for a name it does not know.
    return false
  }
}

type BuildContext = {
  target: PlanFormTarget
  values: PlanFormValues
  accounts: readonly ProviderAccount[]
  windows: readonly KnownWindow[]
  /** IDs for new records. Keep them across retries, so a retry updates the same record. */
  ids: { plan: string; subscription: string }
  nowMs: number
}

export type BuildResult = { ok: true; request: SaveRequest } | { ok: false; errors: PlanFormErrors }

export function buildSaveRequest(context: BuildContext): BuildResult {
  const { target, values, accounts, windows, ids, nowMs } = context
  const errors: PlanFormErrors = {}
  const date = (field: "effectiveDate" | "startDate" | "endDate" | "renewalDate") => {
    const text = values[field]
    if (text && !isDate(text)) errors[field] = "Enter a valid date."
    return text
  }

  const account = values.account === "" ? undefined : accounts[Number(values.account)]
  if (target.kind === "newSubscription" || target.kind === "newPlan") {
    if (!account) errors.account = "Choose a provider."
  }
  if (showsPlanFields(target) && !values.name.trim()) errors.name = "Enter a plan name."

  let price: PriceInput | null = null
  if (showsPriceFields(target)) {
    let charge: ChargeInput = {
      state: values.chargeState === "unknown" ? "unknown" : "unsupported",
    }
    if (values.chargeState === "known") {
      const currency = values.currency.trim()
      const validCurrency = /^[A-Z]{3}$/.test(currency)
      if (!validCurrency) errors.currency = "Enter a three-letter currency code such as USD."
      if (!values.amount.trim()) errors.amount = "Enter the price, or mark it as unknown."
      else if (validCurrency) {
        const error = amountError(values.amount, currency)
        if (error) errors.amount = error
      }
      const count = Number(values.cycleCount)
      if (!/^\d+$/.test(values.cycleCount.trim()) || count < 1 || count > 65_535) {
        errors.cycleCount = "Enter a whole number from 1 to 65535."
      }
      charge = {
        state: "known",
        amount: values.amount.trim(),
        currency,
        cycle: { unit: values.cycleUnit, count },
      }
    }
    const effectiveDate = date("effectiveDate")
    if (!effectiveDate) errors.effectiveDate = "Enter the first day this price applies."
    price = {
      effectiveDate,
      charge,
      evidence: {
        source: "manual",
        reference: values.reference.trim() || null,
        observedAtMs: nowMs,
      },
    }
  }

  let dates: Pick<Subscription, "startDate" | "endDate" | "renewalDate" | "timeZone"> | null = null
  if (showsSubscriptionFields(target)) {
    const startDate = date("startDate")
    const endDate = date("endDate")
    const renewalDate = date("renewalDate")
    if (!startDate) errors.startDate = "Enter the start date."
    if (startDate && endDate && !errors.endDate && endDate <= startDate) {
      errors.endDate = "The end date must be after the start date."
    }
    const timeZone = values.timeZone.trim()
    if (!isTimeZone(timeZone)) errors.timeZone = "Enter a time zone such as Europe/Berlin."
    dates = { startDate, endDate: endDate || null, renewalDate: renewalDate || null, timeZone }
  }

  const existing = "plan" in target ? target.plan : null
  const providerId = existing?.providerId ?? account?.instance.providerId
  const limits: PlanLimit[] = []
  for (const draft of showsPlanFields(target) ? values.limits : []) {
    const before = existing?.limits.find((limit) => limit.windowId === draft.windowId)
    const window = windows.find(
      (candidate) => candidate.providerId === providerId && candidate.windowId === draft.windowId
    )
    let value: LimitValue
    if (draft.state === "known") {
      const limit = Number(draft.limit)
      const format = before?.value.state === "known" ? before.value.format : window?.format
      if (!draft.limit.trim() || !Number.isFinite(limit) || limit <= 0) {
        errors[`limit:${draft.windowId}`] = "Enter a limit above zero."
        continue
      }
      if (!format) {
        errors[`limit:${draft.windowId}`] = "The unit of this window is not known yet."
        continue
      }
      value = { state: "known", limit, format }
    } else {
      value = { state: draft.state }
    }
    // An untouched limit keeps its evidence. Saving must not make old data look fresh.
    const unchanged =
      before &&
      before.value.state === value.state &&
      (value.state !== "known" ||
        (before.value.state === "known" && before.value.limit === value.limit))
    limits.push(
      unchanged
        ? before
        : {
            windowId: draft.windowId,
            periodDurationMs: before?.periodDurationMs ?? window?.periodDurationMs ?? null,
            value,
            evidence: { source: "manual", reference: null, observedAtMs: nowMs },
          }
    )
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors }

  if (target.kind === "priceChange") {
    return { ok: true, request: { kind: "price", planId: target.plan.id, price: price! } }
  }
  const plan: Plan = {
    id: existing?.id ?? ids.plan,
    providerId: providerId!,
    name: values.name.trim(),
    limits,
  }
  if (target.kind === "newPlan" || target.kind === "editPlan") {
    return { ok: true, request: { kind: "plan", plan, price } }
  }
  const subscription: Subscription =
    target.kind === "editSubscription"
      ? { ...target.subscription, ...dates! }
      : { id: ids.subscription, instance: account!.instance, planId: plan.id, ...dates! }
  return { ok: true, request: { kind: "subscription", plan, price, subscription } }
}

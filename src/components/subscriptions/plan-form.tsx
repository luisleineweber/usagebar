import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react"

import { Button } from "@/components/ui/button"
import { SectionHeader } from "@/components/ui/section-header"
import { SettingsRow, type SettingsRowControlProps } from "@/components/ui/settings-row"
import { getErrorMessage } from "@/lib/error-utils"
import type { KnownWindow, Plan, ProviderAccount, SaveRequest } from "@/lib/subscription-contract"
import {
  buildSaveRequest,
  initialValues,
  showsPlanFields,
  showsPriceFields,
  showsSubscriptionFields,
  type LimitDraft,
  type PlanFormErrors,
  type PlanFormTarget,
  type PlanFormValues,
} from "@/lib/subscription-form"
import { cn } from "@/lib/utils"

const CONTROL_CLASS =
  "h-8 w-44 max-w-full min-w-0 rounded-md border border-control-border bg-background px-2 text-sm aria-invalid:border-destructive dark:[color-scheme:dark]"

const TITLES = {
  newSubscription: "Add subscription",
  editSubscription: "Edit subscription",
  newPlan: "Add alternative plan",
  editPlan: "Edit plan",
  priceChange: "Add price change",
} satisfies Record<PlanFormTarget["kind"], string>

type TextRowProps = {
  label: string
  description?: string
  error?: string
  value: string
  onChange: (value: string) => void
  type?: "text" | "date"
  inputMode?: "decimal" | "numeric"
  maxLength?: number
  placeholder?: string
  required?: boolean
}

function TextRow({
  label,
  description,
  error,
  value,
  onChange,
  type = "text",
  required,
  ...input
}: TextRowProps) {
  return (
    <SettingsRow label={label} description={description} error={error}>
      {(control) => (
        <input
          {...control}
          {...input}
          type={type}
          required={required}
          autoComplete="off"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className={CONTROL_CLASS}
        />
      )}
    </SettingsRow>
  )
}

function SelectControl({
  control,
  value,
  onChange,
  children,
}: {
  control: SettingsRowControlProps
  value: string
  onChange: (value: string) => void
  children: ReactNode
}) {
  return (
    <select
      {...control}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={CONTROL_CLASS}
    >
      {children}
    </select>
  )
}

function unitName(format: KnownWindow["format"] | undefined): string {
  if (!format) return "unit not known"
  if (format.kind === "percent") return "percent"
  return format.kind === "dollars" ? "US dollars" : format.suffix || "count"
}

function LimitFields({
  windows,
  plan,
  drafts,
  errors,
  onChange,
}: {
  windows: readonly KnownWindow[]
  plan: Plan | null
  drafts: readonly LimitDraft[]
  errors: PlanFormErrors
  onChange: (drafts: LimitDraft[]) => void
}) {
  // A saved limit stays editable even if the host no longer knows its window.
  const ids = [...new Set([...windows.map((w) => w.windowId), ...drafts.map((d) => d.windowId)])]
  if (ids.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        Limits can be added once UsageBar has recorded quota windows for this provider.
      </p>
    )
  }

  return ids.map((windowId) => {
    const window = windows.find((candidate) => candidate.windowId === windowId)
    const label = window?.label ?? windowId
    const draft = drafts.find((candidate) => candidate.windowId === windowId)
    const saved = plan?.limits.find((limit) => limit.windowId === windowId)?.value
    const format = saved?.state === "known" ? saved.format : window?.format
    const update = (next: LimitDraft | null) =>
      onChange([
        ...drafts.filter((candidate) => candidate.windowId !== windowId),
        ...(next ? [next] : []),
      ])
    return (
      <div key={windowId}>
        <SettingsRow
          label={`${label} limit`}
          description={
            format?.kind === "percent"
              ? "This window is reported as a percentage, which cannot be compared between plans."
              : undefined
          }
        >
          {(control) => (
            <SelectControl
              control={control}
              value={draft?.state ?? ""}
              onChange={(state) =>
                update(
                  state
                    ? { windowId, state: state as LimitDraft["state"], limit: draft?.limit ?? "" }
                    : null
                )
              }
            >
              <option value="">Not entered</option>
              <option value="known">Has a limit</option>
              <option value="unlimited">Unlimited</option>
              <option value="unknown">Unknown</option>
              <option value="unsupported">Not offered</option>
            </SelectControl>
          )}
        </SettingsRow>
        {draft?.state === "known" ? (
          <TextRow
            label={`${label} limit amount (${unitName(format)})`}
            inputMode="decimal"
            error={errors[`limit:${windowId}`]}
            value={draft.limit}
            onChange={(limit) => update({ ...draft, limit })}
          />
        ) : null}
      </div>
    )
  })
}

type PlanFormProps = {
  target: PlanFormTarget
  accounts: readonly ProviderAccount[]
  windows: readonly KnownWindow[]
  /** Plans a new subscription can use instead of a new one. */
  plans: readonly Plan[]
  nowMs: number
  onSave: (request: SaveRequest) => Promise<void>
  onClose: () => void
}

export function PlanForm({
  target,
  accounts,
  windows,
  plans,
  nowMs,
  onSave,
  onClose,
}: PlanFormProps) {
  const [values, setValues] = useState(() =>
    initialValues(target, Intl.DateTimeFormat().resolvedOptions().timeZone)
  )
  const [existingPlanId, setExistingPlanId] = useState("")
  const [ids] = useState(() => ({ plan: crypto.randomUUID(), subscription: crypto.randomUUID() }))
  const [errors, setErrors] = useState<PlanFormErrors>({})
  const [rejected, setRejected] = useState(0)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const formRef = useRef<HTMLFormElement>(null)

  const set = <Key extends keyof PlanFormValues>(key: Key, value: PlanFormValues[Key]) =>
    setValues((current) => ({ ...current, [key]: value }))

  const account = values.account === "" ? undefined : accounts[Number(values.account)]
  const plan = "plan" in target ? target.plan : null
  const providerId = plan?.providerId ?? account?.instance.providerId
  const providerPlans = plans.filter((candidate) => candidate.providerId === providerId)
  const existingPlan =
    target.kind === "newSubscription"
      ? providerPlans.find((candidate) => candidate.id === existingPlanId)
      : undefined
  // With an existing plan, its name, price and limits stay as they are.
  const effectiveTarget: PlanFormTarget =
    existingPlan && account
      ? {
          kind: "editSubscription",
          plan: existingPlan,
          subscription: {
            id: ids.subscription,
            instance: account.instance,
            planId: existingPlan.id,
            startDate: "",
            endDate: null,
            renewalDate: null,
            timeZone: values.timeZone,
          },
        }
      : target

  // The button that opened the form is gone, so the first field takes the focus.
  useEffect(() => {
    formRef.current?.querySelector<HTMLElement>("select, input")?.focus()
  }, [])

  useEffect(() => {
    if (rejected > 0) {
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
    }
  }, [rejected])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSaveError(null)
    const built = buildSaveRequest({
      target: effectiveTarget,
      values: existingPlan
        ? {
            ...values,
            name: existingPlan.name,
            limits: initialValues(effectiveTarget, values.timeZone).limits,
          }
        : values,
      accounts,
      windows,
      ids,
      nowMs,
    })
    if (!built.ok) {
      setErrors(built.errors)
      setRejected((count) => count + 1)
      return
    }
    setErrors({})
    setSaving(true)
    try {
      await onSave(built.request)
      onClose()
    } catch (error) {
      setSaveError(getErrorMessage(error, "Could not save. Nothing may have been stored."))
      setSaving(false)
    }
  }

  const invalid = Object.keys(errors).length

  return (
    <form ref={formRef} noValidate onSubmit={(event) => void submit(event)} className="space-y-4">
      <SectionHeader
        title={TITLES[target.kind]}
        description={
          target.kind === "priceChange"
            ? `${target.plan.name}. Earlier prices stay in the history.`
            : "You enter the prices. UsageBar does not look them up."
        }
      />

      {target.kind === "newSubscription" || target.kind === "newPlan" ? (
        <div>
          <SettingsRow label="Provider account" error={errors.account}>
            {(control) => (
              <SelectControl
                control={control}
                value={values.account}
                onChange={(value) => {
                  setExistingPlanId("")
                  setValues((current) => ({ ...current, account: value, limits: [] }))
                }}
              >
                <option value="">Choose…</option>
                {accounts.map((option, index) => (
                  <option key={index} value={String(index)}>
                    {option.providerName}
                    {option.accountLabel ? ` (${option.accountLabel})` : ""}
                  </option>
                ))}
              </SelectControl>
            )}
          </SettingsRow>
          {target.kind === "newSubscription" && providerPlans.length > 0 ? (
            <SettingsRow label="Use plan">
              {(control) => (
                <SelectControl
                  control={control}
                  value={existingPlanId}
                  onChange={setExistingPlanId}
                >
                  <option value="">Enter a new plan</option>
                  {providerPlans.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name}
                    </option>
                  ))}
                </SelectControl>
              )}
            </SettingsRow>
          ) : null}
        </div>
      ) : null}

      {showsPlanFields(target) && !existingPlan ? (
        <fieldset className="min-w-0">
          <legend className="text-sm font-semibold">Plan</legend>
          <TextRow
            label="Plan name"
            required
            error={errors.name}
            value={values.name}
            onChange={(value) => set("name", value)}
          />
        </fieldset>
      ) : null}

      {showsPriceFields(target) && !existingPlan ? (
        <fieldset className="min-w-0">
          <legend className="text-sm font-semibold">Price</legend>
          <SettingsRow label="Price type">
            {(control) => (
              <SelectControl
                control={control}
                value={values.chargeState}
                onChange={(value) => set("chargeState", value as PlanFormValues["chargeState"])}
              >
                <option value="known">Recurring price</option>
                <option value="unknown">I do not know it</option>
                <option value="unsupported">No recurring price (pay as you go)</option>
              </SelectControl>
            )}
          </SettingsRow>
          {values.chargeState === "known" ? (
            <>
              <TextRow
                label="Price"
                description="Per billing cycle. Enter 0 for a free plan."
                inputMode="decimal"
                required
                error={errors.amount}
                value={values.amount}
                onChange={(value) => set("amount", value)}
              />
              <TextRow
                label="Currency"
                description="Three-letter code, such as USD or EUR."
                maxLength={3}
                required
                error={errors.currency}
                value={values.currency}
                onChange={(value) => set("currency", value.toUpperCase())}
              />
              <TextRow
                label="Billed every"
                inputMode="numeric"
                required
                error={errors.cycleCount}
                value={values.cycleCount}
                onChange={(value) => set("cycleCount", value)}
              />
              <SettingsRow label="Cycle unit">
                {(control) => (
                  <SelectControl
                    control={control}
                    value={values.cycleUnit}
                    onChange={(value) => set("cycleUnit", value as PlanFormValues["cycleUnit"])}
                  >
                    <option value="day">Days</option>
                    <option value="week">Weeks</option>
                    <option value="month">Months</option>
                    <option value="year">Years</option>
                  </SelectControl>
                )}
              </SettingsRow>
            </>
          ) : null}
          <TextRow
            label="Price valid from"
            description="Days before this date use an earlier price, if there is one."
            type="date"
            required
            error={errors.effectiveDate}
            value={values.effectiveDate}
            onChange={(value) => set("effectiveDate", value)}
          />
          <TextRow
            label="Price source (optional)"
            description="A link or note. Do not enter account names or credentials."
            value={values.reference}
            onChange={(value) => set("reference", value)}
          />
        </fieldset>
      ) : null}

      {showsSubscriptionFields(target) ? (
        <fieldset className="min-w-0">
          <legend className="text-sm font-semibold">Dates</legend>
          <TextRow
            label="Start date"
            type="date"
            required
            error={errors.startDate}
            value={values.startDate}
            onChange={(value) => set("startDate", value)}
          />
          <TextRow
            label="Renewal date (optional)"
            description="Any past or coming renewal. Needed for the renewal timeline."
            type="date"
            error={errors.renewalDate}
            value={values.renewalDate}
            onChange={(value) => set("renewalDate", value)}
          />
          <TextRow
            label="End date (optional)"
            description="The first day without the subscription."
            type="date"
            error={errors.endDate}
            value={values.endDate}
            onChange={(value) => set("endDate", value)}
          />
          <TextRow
            label="Time zone"
            description="Decides on which day a renewal falls."
            required
            error={errors.timeZone}
            value={values.timeZone}
            onChange={(value) => set("timeZone", value)}
          />
        </fieldset>
      ) : null}

      {showsPlanFields(target) && !existingPlan && providerId ? (
        <fieldset className="min-w-0">
          <legend className="text-sm font-semibold">Limits (optional)</legend>
          <LimitFields
            windows={windows.filter((window) => window.providerId === providerId)}
            plan={plan}
            drafts={values.limits}
            errors={errors}
            onChange={(limits) => set("limits", limits)}
          />
        </fieldset>
      ) : null}

      {saveError ? (
        <p role="alert" className="text-xs [overflow-wrap:anywhere] text-destructive">
          {saveError}
        </p>
      ) : null}
      <p role="status" className={cn("text-xs text-destructive", invalid === 0 && "sr-only")}>
        {invalid > 0 ? `Check the marked ${invalid === 1 ? "field" : "fields"}.` : ""}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

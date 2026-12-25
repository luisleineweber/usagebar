import { useId, useState, type FormEvent } from "react"

import { Button } from "@/components/ui/button"
import { FilterSelect } from "@/components/ui/filter-control"
import { SegmentedControl } from "@/components/ui/segmented-control"
import {
  dayInZone,
  reportDays,
  type AnalyticsData,
  type AnalyticsPeriod,
  type AnalyticsQuery,
} from "@/lib/usage-analytics"

const PERIODS: readonly { value: AnalyticsPeriod["kind"]; label: string }[] = [
  { value: "last7", label: "7 days" },
  { value: "last30", label: "30 days" },
  { value: "last90", label: "90 days" },
  { value: "custom", label: "Custom" },
]

const DATE_CLASS =
  "h-8 min-w-0 rounded-md border border-control-border bg-background px-2 text-xs dark:scheme-dark"

function CustomRange({
  first,
  last,
  max,
  onApply,
}: {
  first: string
  last: string
  max: string
  onApply: (first: string, last: string) => void
}) {
  const id = useId()
  const [draft, setDraft] = useState({ first, last })
  const [error, setError] = useState<string | null>(null)

  const apply = (event: FormEvent) => {
    event.preventDefault()
    if (!draft.first || !draft.last) {
      setError("Enter a start and an end date.")
    } else if (draft.first > draft.last) {
      setError("The start date must not be after the end date.")
    } else if (draft.last > max) {
      setError("The end date must not be in the future.")
    } else {
      setError(null)
      onApply(draft.first, draft.last)
    }
  }

  return (
    // The browser messages differ by language and platform, so the form shows its own.
    <form noValidate onSubmit={apply} className="flex flex-wrap items-center gap-2 text-xs">
      <label htmlFor={`${id}-first`}>From</label>
      <input
        id={`${id}-first`}
        type="date"
        max={max}
        value={draft.first}
        aria-invalid={error !== null}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => setDraft({ ...draft, first: event.target.value })}
        className={DATE_CLASS}
      />
      <label htmlFor={`${id}-last`}>to</label>
      <input
        id={`${id}-last`}
        type="date"
        max={max}
        value={draft.last}
        aria-invalid={error !== null}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => setDraft({ ...draft, last: event.target.value })}
        className={DATE_CLASS}
      />
      <Button type="submit" variant="outline" size="sm">
        Apply
      </Button>
      {error ? (
        <p id={`${id}-error`} role="alert" className="w-full text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  )
}

export function AnalyticsFilters({
  data,
  query,
  onQueryChange,
}: {
  data: AnalyticsData
  query: AnalyticsQuery
  onQueryChange: (query: AnalyticsQuery) => void
}) {
  const setPeriod = (kind: AnalyticsPeriod["kind"]) => {
    if (kind !== "custom") {
      onQueryChange({ ...query, period: { kind } })
      return
    }
    const days = reportDays(data.byDay, data.timeZone)
    const today = dayInZone(data.generatedAtMs, data.timeZone)
    onQueryChange({
      ...query,
      period: { kind, first: days[0] ?? today, last: days[days.length - 1] ?? today },
    })
  }

  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filters">
      <SegmentedControl
        label="Date range"
        value={query.period.kind}
        options={PERIODS}
        onValueChange={setPeriod}
        className="*:flex-auto"
      />
      {query.period.kind === "custom" ? (
        <CustomRange
          key={`${query.period.first}/${query.period.last}`}
          first={query.period.first}
          last={query.period.last}
          max={dayInZone(data.generatedAtMs, data.timeZone)}
          onApply={(first, last) =>
            onQueryChange({ ...query, period: { kind: "custom", first, last } })
          }
        />
      ) : null}
      <FilterSelect
        label="Provider"
        allLabel="All providers"
        value={query.providerId}
        options={data.providers}
        onValueChange={(providerId) => onQueryChange({ ...query, providerId })}
        className="max-w-44"
      />
      <FilterSelect
        label="Model"
        allLabel="All models"
        value={query.model}
        options={data.models}
        onValueChange={(model) => onQueryChange({ ...query, model })}
        className="max-w-44"
      />
      <FilterSelect
        label="Project"
        allLabel="All projects"
        value={query.project}
        options={data.projects}
        onValueChange={(project) => onQueryChange({ ...query, project })}
        className="max-w-44"
      />
      {query.providerId || query.model || query.project ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onQueryChange({ ...query, providerId: null, model: null, project: null })}
        >
          Clear filters
        </Button>
      ) : null}
    </div>
  )
}

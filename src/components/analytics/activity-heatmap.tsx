import type { MouseEvent } from "react"

import { ChartTooltip } from "@/components/analytics/chart-tooltip"
import { useChartCursor } from "@/components/analytics/use-chart-cursor"
import {
  axisTicks,
  describeValue,
  formatCompactMetric,
  formatDay,
  formatMonth,
  formatWeekday,
  metricInfo,
  weekdayIndex,
  type AnalyticsMetric,
  type ChartValue,
  type DayPoint,
} from "@/lib/usage-analytics"
import { cn } from "@/lib/utils"

const LEVEL_CLASSES = [
  "bg-page-accent/30",
  "bg-page-accent/50",
  "bg-page-accent/75",
  "bg-page-accent",
]
const ZERO_CLASS = "border border-control-border"
const UNKNOWN_CLASS = "border border-dashed border-control-border"
const MISSING_CLASS = "bg-foreground/5"

function cellClass(value: ChartValue, top: number): string {
  if (value.state === "unknown") return UNKNOWN_CLASS
  if (value.state !== "known") return MISSING_CLASS
  if (value.value === 0) return ZERO_CLASS
  const level = Math.ceil((value.value / top) * LEVEL_CLASSES.length)
  return LEVEL_CLASSES[Math.min(Math.max(level, 1), LEVEL_CLASSES.length) - 1]
}

function cellIndex(event: MouseEvent): number | null {
  const index = event.target instanceof HTMLElement ? event.target.dataset.index : undefined
  return index === undefined ? null : Number(index)
}

function Swatch({ className, label }: { className: string; label: string }) {
  return (
    <li className="inline-flex items-center gap-1.5">
      <span
        aria-hidden="true"
        className={cn("size-3 shrink-0 rounded-[3px] forced-color-adjust-none", className)}
      />
      {label}
    </li>
  )
}

export function ActivityHeatmap({
  label,
  points,
  metric,
  onSelect,
}: {
  label: string
  points: DayPoint[]
  metric: AnalyticsMetric
  onSelect: (day: string) => void
}) {
  const cursor = useChartCursor({
    label,
    count: points.length,
    keySteps: { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 },
    describe: (index) =>
      `${formatDay(points[index].day)}. ${describeValue(points[index].value, metric)}`,
    onSelect: (index) => onSelect(points[index].day),
  })
  const known = points.flatMap(({ value }) => (value.state === "known" ? [value.value] : []))
  if (known.length === 0) {
    return (
      <p className="py-6 text-center text-xs text-muted-foreground">
        No data for {metricInfo(metric).noun} on these days.
      </p>
    )
  }

  const ticks = axisTicks(Math.max(...known), metric === "totalTokens" || metric === "requests")
  const top = ticks[ticks.length - 1]
  const offset = weekdayIndex(points[0].day)
  const weeks = Math.ceil((offset + points.length) / 7)
  const columns = { gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))` }
  const weekOf = (index: number) => Math.floor((offset + index) / 7)
  const firstMonday = (7 - offset) % 7
  const has = (state: ChartValue["state"]) => points.some(({ value }) => value.state === state)

  return (
    <div data-slot="activity-heatmap" className="max-w-md">
      <div className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-2 gap-y-1">
        <div
          aria-hidden="true"
          className="col-start-2 grid h-4 gap-1 text-xs whitespace-nowrap text-muted-foreground"
          style={columns}
        >
          {points.map(({ day }, index) =>
            day.endsWith("-01") && weekOf(index) < weeks - 1 ? (
              <span key={day} className="w-0" style={{ gridColumn: weekOf(index) + 1, gridRow: 1 }}>
                {formatMonth(day)}
              </span>
            ) : null
          )}
        </div>
        <div
          aria-hidden="true"
          className="grid grid-rows-7 gap-1 text-xs leading-none text-muted-foreground"
        >
          {points.slice(firstMonday, firstMonday + 7).map(({ day }, row) => (
            <span key={day} className="flex items-center">
              {row % 2 === 0 ? formatWeekday(day) : ""}
            </span>
          ))}
        </div>
        <div
          {...cursor.surfaceProps}
          className="relative grid cursor-pointer grid-flow-col grid-rows-7 gap-1 rounded-sm"
          style={columns}
          onPointerMove={(event) => {
            const index = cellIndex(event)
            if (index !== null) cursor.moveTo(index)
          }}
          onPointerLeave={cursor.hide}
          onClick={(event) => {
            const index = cellIndex(event)
            if (index !== null) cursor.select(index)
          }}
        >
          {points.map(({ day, value }, index) => (
            <span
              key={day}
              aria-hidden="true"
              data-index={index}
              data-state={value.state}
              className={cn(
                "aspect-square rounded-sm forced-color-adjust-none",
                cellClass(value, top),
                index === cursor.active && "outline-2 outline-foreground"
              )}
              style={index === 0 ? { gridRowStart: offset + 1 } : undefined}
            />
          ))}
          {cursor.active !== null ? (
            <ChartTooltip
              title={formatDay(points[cursor.active].day)}
              lines={[describeValue(points[cursor.active].value, metric)]}
              positionPercent={((weekOf(cursor.active) + 0.5) / weeks) * 100}
            />
          ) : null}
        </div>
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
        {LEVEL_CLASSES.map((className, index) => (
          <Swatch
            key={className}
            className={className}
            label={`≤ ${formatCompactMetric((top / LEVEL_CLASSES.length) * (index + 1), metric)}`}
          />
        ))}
        {known.includes(0) ? <Swatch className={ZERO_CLASS} label="Zero" /> : null}
        {has("unknown") ? <Swatch className={UNKNOWN_CLASS} label="Value unknown" /> : null}
        {has("missing") ? <Swatch className={MISSING_CLASS} label="No record" /> : null}
      </ul>
    </div>
  )
}

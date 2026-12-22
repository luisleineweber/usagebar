import type { MouseEvent } from "react"

import { ChartTooltip } from "@/components/analytics/chart-tooltip"
import { useChartCursor } from "@/components/analytics/use-chart-cursor"
import {
  axisTicks,
  describeValue,
  formatCompactMetric,
  metricInfo,
  type AnalyticsMetric,
  type ChartValue,
} from "@/lib/usage-analytics"
import { cn } from "@/lib/utils"

export type BarSlot = { key: string; title: string; tick: string }

export type BarSeries = {
  id: string
  /** Prefix for the value in the tooltip. Omit it when there is only one series. */
  label?: string
  /** One value per slot. Null when the period has no such day, for example 30 February. */
  values: (ChartValue | null)[]
  /** Outlined bars stay distinct from filled ones without relying on color. */
  outlined?: boolean
}

type BarChartProps = {
  label: string
  slots: BarSlot[]
  series: BarSeries[]
  metric: AnalyticsMetric
  onSelect?: (index: number) => void
}

const HEIGHT = 100
const STUB = 1.5
const UNKNOWN_HEIGHT = 7

const rect = (x: number, width: number, height: number) =>
  `M${x.toFixed(3)} ${HEIGHT}v${(-height).toFixed(3)}h${width.toFixed(3)}v${height.toFixed(3)}z`

/** One path per series and state, so hundreds of days stay a handful of DOM nodes. */
function buildPaths(series: BarSeries, index: number, seriesCount: number, top: number) {
  const slots = series.values.length
  // Few slots get thinner bars, otherwise a one-day range draws a block.
  const group = Math.min(0.76, slots * 0.05 * seriesCount)
  const width = group / seriesCount
  let known = ""
  let unknown = ""
  series.values.forEach((value, slot) => {
    const x = slot + (1 - group) / 2 + index * width
    const inner = width * (seriesCount > 1 ? 0.86 : 1)
    if (value?.state === "known") {
      const height = top > 0 ? (value.value / top) * HEIGHT : 0
      known += rect(x, inner, Math.max(height, STUB))
    } else if (value?.state === "unknown") {
      unknown += rect(x, inner, UNKNOWN_HEIGHT)
    }
  })
  return { known, unknown }
}

function LegendItem({ className, label }: { className: string; label: string }) {
  return (
    <li className="inline-flex items-center gap-1.5">
      <span
        aria-hidden="true"
        className={cn("size-2.5 shrink-0 forced-color-adjust-none", className)}
      />
      {label}
    </li>
  )
}

export function BarChart({ label, slots, series, metric, onSelect }: BarChartProps) {
  const describeLines = (index: number) =>
    series.flatMap((entry) => {
      const value = entry.values[index]
      if (!value) return []
      const text = describeValue(value, metric)
      return [entry.label ? `${entry.label}: ${text}` : text]
    })
  const cursor = useChartCursor({
    label,
    count: slots.length,
    keySteps: { ArrowLeft: -1, ArrowRight: 1, ArrowUp: 1, ArrowDown: -1 },
    describe: (index) => [slots[index].title, ...describeLines(index)].join(". "),
    onSelect,
  })

  const values = series.flatMap((entry) => entry.values)
  const known = values.flatMap((value) => (value?.state === "known" ? [value.value] : []))
  if (known.length === 0) {
    return (
      <p className="py-6 text-center text-xs text-muted-foreground">
        No data for {metricInfo(metric).noun} on these days.
      </p>
    )
  }

  const ticks = axisTicks(Math.max(...known), metric === "totalTokens" || metric === "requests")
  const top = ticks[ticks.length - 1]
  const labelStep = slots.length <= 7 ? 1 : Math.ceil(slots.length / 6)
  const dense = slots[0].tick.length > 3
  const indexAt = (event: MouseEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    return Math.floor(((event.clientX - box.left) / box.width) * slots.length)
  }
  const position = (index: number) => ((index + 0.5) / slots.length) * 100
  const has = (state: ChartValue["state"]) => values.some((value) => value?.state === state)

  return (
    <div data-slot="bar-chart" className="@container">
      <div className="pt-2 pl-14">
        <div
          {...cursor.surfaceProps}
          className="relative h-40 cursor-crosshair rounded-sm"
          onPointerMove={(event) => cursor.moveTo(indexAt(event))}
          onPointerLeave={cursor.hide}
          onClick={(event) => cursor.select(indexAt(event))}
        >
          {ticks.map((tick) => (
            <span
              key={tick}
              aria-hidden="true"
              className="absolute right-full mr-2 translate-y-1/2 text-xs whitespace-nowrap text-muted-foreground tabular-nums"
              style={{ bottom: `${top > 0 ? (tick / top) * 100 : 0}%` }}
            >
              {formatCompactMetric(tick, metric)}
            </span>
          ))}
          <svg
            aria-hidden="true"
            viewBox={`0 0 ${slots.length} ${HEIGHT}`}
            preserveAspectRatio="none"
            className="absolute inset-0 size-full overflow-visible"
          >
            {ticks.map((tick) => {
              const y = top > 0 ? HEIGHT - (tick / top) * HEIGHT : HEIGHT
              return (
                <line
                  key={tick}
                  x1={0}
                  x2={slots.length}
                  y1={y}
                  y2={y}
                  vectorEffect="non-scaling-stroke"
                  className={tick === 0 ? "stroke-control-border" : "stroke-border"}
                />
              )
            })}
            {cursor.active !== null ? (
              <rect x={cursor.active} width={1} height={HEIGHT} className="fill-foreground/8" />
            ) : null}
            {series.map((entry, index) => {
              const paths = buildPaths(entry, index, series.length, top)
              return (
                <g key={entry.id}>
                  <path
                    d={paths.known}
                    vectorEffect="non-scaling-stroke"
                    className={
                      entry.outlined ? "fill-none stroke-muted-foreground" : "fill-page-accent"
                    }
                  />
                  <path
                    d={paths.unknown}
                    vectorEffect="non-scaling-stroke"
                    strokeDasharray="2 2"
                    className="fill-none stroke-muted-foreground"
                  />
                </g>
              )
            })}
          </svg>
          {cursor.active !== null ? (
            <ChartTooltip
              title={slots[cursor.active].title}
              lines={describeLines(cursor.active)}
              positionPercent={position(cursor.active)}
            />
          ) : null}
        </div>
        <div aria-hidden="true" className="relative mt-1 h-4 text-xs text-muted-foreground">
          {slots.map((slot, index) =>
            index % labelStep === 0 ? (
              <span
                key={slot.key}
                className={cn(
                  "absolute whitespace-nowrap tabular-nums",
                  dense && (index / labelStep) % 2 === 1 && "@max-md:hidden"
                )}
                style={{
                  left: `${position(index)}%`,
                  transform: `translateX(-${position(index) > 90 ? 80 : 50}%)`,
                }}
              >
                {slot.tick}
              </span>
            ) : null
          )}
        </div>
      </div>
      <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1 pl-14 text-xs text-muted-foreground">
        {series.map((entry) =>
          entry.label ? (
            <LegendItem
              key={entry.id}
              label={entry.label}
              className={entry.outlined ? "border border-muted-foreground" : "bg-page-accent"}
            />
          ) : null
        )}
        {has("unknown") ? (
          <LegendItem
            label="Recorded, value unknown"
            className="border border-dashed border-muted-foreground"
          />
        ) : null}
        {has("missing") ? <li>Gap: no record, not zero</li> : null}
      </ul>
    </div>
  )
}

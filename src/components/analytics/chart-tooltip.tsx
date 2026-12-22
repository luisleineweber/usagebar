type ChartTooltipProps = {
  title: string
  lines: string[]
  /** Horizontal anchor, 0 to 100. The shift keeps the box inside the chart at both ends. */
  positionPercent: number
}

/** Visual copy of the slider value text, which is what assistive technology reads. */
export function ChartTooltip({ title, lines, positionPercent }: ChartTooltipProps) {
  return (
    <div
      data-slot="chart-tooltip"
      aria-hidden="true"
      className="pointer-events-none absolute bottom-full z-10 mb-1 w-max max-w-full rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md"
      style={{ left: `${positionPercent}%`, transform: `translateX(-${positionPercent}%)` }}
    >
      <p className="font-medium">{title}</p>
      {lines.map((line) => (
        <p key={line} className="tabular-nums">
          {line}
        </p>
      ))}
    </div>
  )
}

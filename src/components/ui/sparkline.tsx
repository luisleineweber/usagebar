import { cn } from "@/lib/utils"

const WIDTH = 100
const HEIGHT = 24
const INSET = 2

/** One subpath per run of values. A gap stays a gap, and a lone value becomes a dot. */
function buildPath(points: (number | null)[], max: number): string {
  const step = points.length > 1 ? (WIDTH - 2 * INSET) / (points.length - 1) : 0
  return points
    .map((value, index) => {
      if (value === null) return ""
      const x = INSET + index * step
      const y = HEIGHT - INSET - (max > 0 ? value / max : 0) * (HEIGHT - 2 * INSET)
      const position = `${x.toFixed(2)} ${y.toFixed(2)}`
      const startsRun = index === 0 || points[index - 1] === null
      return startsRun ? `M${position}L${position}` : `L${position}`
    })
    .join("")
}

type SparklineProps = {
  /** Ordered, non-negative samples. Use null for a period without data, never 0. */
  points: (number | null)[]
  /** Describes the series and its trend, for example "Daily cost, last 7 days, $2 to $9". */
  label: string
  className?: string
}

/** Zero-based trend line. Show the exact values next to it or in a DataTable. */
function Sparkline({ points, label, className }: SparklineProps) {
  const values = points.filter((point) => point !== null)
  if (values.length === 0) {
    return <span className={cn("text-xs text-muted-foreground", className)}>No history</span>
  }
  return (
    <svg
      data-slot="sparkline"
      role="img"
      aria-label={label}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="none"
      className={cn("h-6 w-20 shrink-0 text-muted-foreground", className)}
    >
      <path
        d={buildPath(points, Math.max(...values))}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

export { Sparkline }

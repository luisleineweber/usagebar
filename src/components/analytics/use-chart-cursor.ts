import { useState, type KeyboardEvent } from "react"

type ChartCursorOptions = {
  label: string
  count: number
  /** How far each arrow key moves. */
  keySteps: { ArrowLeft: number; ArrowRight: number; ArrowUp: number; ArrowDown: number }
  describe: (index: number) => string
  /** Called for a click and for each keyboard move. Hovering only moves the tooltip. */
  onSelect?: (index: number) => void
}

/**
 * One tab stop for a whole chart. Slider semantics make a screen reader announce each point as
 * the arrow keys move, without one focusable element per day.
 */
export function useChartCursor({ label, count, keySteps, describe, onSelect }: ChartCursorOptions) {
  const [visible, setVisible] = useState(false)
  const [index, setIndex] = useState<number | null>(null)
  const last = count - 1
  const current = Math.min(index ?? last, last)

  const moveTo = (next: number) => {
    setIndex(Math.min(Math.max(next, 0), last))
    setVisible(true)
  }
  const select = (next: number) => {
    moveTo(next)
    onSelect?.(next)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    let next: number
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowRight":
      case "ArrowUp":
      case "ArrowDown":
        next = current + keySteps[event.key]
        // A vertical step in the heatmap must not land on an unrelated edge day.
        if (next < 0 || next > last) next = current
        break
      case "Home":
        next = 0
        break
      case "End":
        next = last
        break
      case "Escape":
        setVisible(false)
        return
      default:
        return
    }
    event.preventDefault()
    select(next)
  }

  return {
    active: visible ? current : null,
    moveTo,
    selectActive: () => {
      if (visible) select(current)
    },
    hide: () => setVisible(false),
    surfaceProps: {
      role: "slider",
      tabIndex: 0,
      "aria-label": label,
      "aria-valuemin": 1,
      "aria-valuemax": count,
      "aria-valuenow": current + 1,
      "aria-valuetext": describe(current),
      onKeyDown,
      onFocus: () => setVisible(true),
      onBlur: () => setVisible(false),
    } as const,
  }
}

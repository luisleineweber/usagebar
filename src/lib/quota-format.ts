import type { ProgressFormat } from "@/lib/plugin-types"
import { formatCountNumber, formatFixedPrecisionNumber } from "@/lib/utils"

/** Keeps small and almost-full values distinct from an authoritative 0% or 100%. */
export function formatPercent(percent: number): string {
  if (percent > 0 && percent < 1) return "<1%"
  if (percent > 99 && percent < 100) return ">99%"
  return `${Math.round(percent)}%`
}

export function formatAmount(amount: number, format: ProgressFormat): string {
  switch (format.kind) {
    case "percent":
      return formatPercent(amount)
    case "dollars":
      return `$${formatFixedPrecisionNumber(amount)}`
    case "count":
      return `${formatCountNumber(amount)} ${format.suffix}`
  }
}

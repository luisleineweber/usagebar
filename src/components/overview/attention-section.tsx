import { useState } from "react"

import { Button } from "@/components/ui/button"
import { ListRow } from "@/components/ui/list-row"
import { SectionHeader } from "@/components/ui/section-header"
import { StatusIndicator } from "@/components/ui/status-indicator"
import type { Attention } from "@/lib/overview-presentation"

const COMPACT_ITEMS = 3

type AttentionSectionProps = {
  attention: Attention
  resetText: (resetsAt: string) => string | null
  /** Returns undefined for a provider without a detail view. */
  openProvider: (providerId: string) => (() => void) | undefined
}

export function AttentionSection({ attention, resetText, openProvider }: AttentionSectionProps) {
  const [showAll, setShowAll] = useState(false)
  const { items, allExhausted } = attention
  if (items.length === 0) return null

  const compactCount = allExhausted ? 0 : COMPACT_ITEMS
  const visible = showAll ? items : items.slice(0, compactCount)
  const hiddenCount = items.length - compactCount

  return (
    <section aria-labelledby="overview-attention">
      <SectionHeader
        id="overview-attention"
        title="Needs attention"
        action={
          hiddenCount > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-expanded={showAll}
              onClick={() => setShowAll((value) => !value)}
            >
              {showAll ? "Show less" : allExhausted ? "Show providers" : `Show ${hiddenCount} more`}
            </Button>
          ) : undefined
        }
      />
      {allExhausted ? (
        <div className="mt-1">
          <StatusIndicator tone="danger" label="Every provider has reached a limit" />
          <p className="pl-4.5 text-xs text-muted-foreground tabular-nums">
            {allExhausted.earliest
              ? `Earliest known: ${allExhausted.earliest.name} · ${resetText(allExhausted.earliest.resetsAt)}`
              : "No reset time is known"}
          </p>
        </div>
      ) : null}
      {visible.length > 0 ? (
        <ul className="-mx-2 mt-1">
          {visible.map((item) => {
            const reset = item.resetsAt ? resetText(item.resetsAt) : null
            const text = reset ? `${item.text} · ${reset}` : item.text
            return (
              <ListRow
                key={item.providerId}
                title={item.name}
                description={
                  <span title={text}>
                    <StatusIndicator tone={item.tone} label={text} className="max-w-full" />
                  </span>
                }
                selectLabel={`${item.name}: ${text}. Open details`}
                onSelect={openProvider(item.providerId)}
                className="px-2 py-1"
              />
            )
          })}
        </ul>
      ) : null}
    </section>
  )
}

import { fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { act } from "react"
import type { DisplayPluginState } from "@/hooks/app/use-app-plugin-views"
import type { MetricLine } from "@/lib/plugin-types"
import { quotaShare, upcomingResets } from "@/lib/upcoming-resets"
import { OverviewPage } from "@/pages/overview"
import { useAppUiStore } from "@/stores/app-ui-store"
import { NOW as now, progress, provider as makeProvider } from "@/test/overview-fixtures"

type Progress = Extract<MetricLine, { type: "progress" }>

function provider(id: string, minutes: number, patch: Partial<Progress> = {}): DisplayPluginState {
  const plugin = makeProvider(id, id, [
    progress("Session", 80, {
      resetsAt: new Date(now + minutes * 60000).toISOString(),
      ...patch,
    }),
  ])
  return {
    ...plugin,
    meta: { ...plugin.meta, lines: [{ type: "progress", label: "Session", scope: "overview" }] },
  }
}

function renderOverview(plugins: DisplayPluginState[], resetMode: "relative" | "absolute") {
  vi.useFakeTimers()
  vi.setSystemTime(now)
  render(<OverviewPage plugins={plugins} displayMode="left" resetTimerDisplayMode={resetMode} />)
}

afterEach(() => {
  vi.useRealTimers()
  useAppUiStore.getState().resetState()
})

describe("ResetSchedule", () => {
  it("orders providers, opens details and expires a window without a probe", () => {
    renderOverview([provider("Late", 60), provider("Early", 1), provider("Middle", 30)], "relative")
    const summary = screen.getByText(/^Next: Early Session/).closest("summary")!
    fireEvent.click(summary)
    const list = screen.getByRole("list", { name: "Upcoming resets" })
    const rows = within(list).getAllByRole("button")
    expect(rows).toHaveLength(3)
    expect(rows[1]).toHaveTextContent("Middle Session")
    expect(rows[2]).toHaveTextContent("Resets in 1h 0m")
    expect(within(list).getAllByText("20% left")).toHaveLength(3)
    act(() => vi.advanceTimersByTime(60000))
    expect(screen.queryByText(/^Next: Early/)).toBeNull()
    expect(screen.getByText(/^Next: Middle Session/)).toBeInTheDocument()
    fireEvent.click(within(list).getAllByRole("button")[0])
    expect(useAppUiStore.getState().activeView).toBe("Middle")
  })

  it("avoids duplicating a single reset", () => {
    renderOverview([provider("A", 30)], "absolute")
    expect(screen.queryByText("Upcoming resets")).toBeNull()
    expect(screen.getAllByText(/^Resets /)).toHaveLength(1)
  })

  it("excludes failed, retained, mismatched and fallback snapshots", () => {
    const p = provider("A", 10)
    expect(
      upcomingResets(
        [
          { ...p, error: "offline" },
          { ...p, lastSettledError: "offline", loading: true },
          { ...p, data: null, lastSettledData: p.data },
          { ...p, instanceRef: { providerId: "A", instanceId: "other" } },
          {
            ...p,
            data: {
              ...p.data!,
              freshness: { quota: { state: "retained", observedAt: new Date(now).toISOString() } },
            },
          },
        ],
        now
      )
    ).toEqual([])
  })

  it("excludes invalid, expired, unavailable and hidden metrics", () => {
    const patches: Partial<Progress>[] = [
      { resetsAt: "invalid" },
      { used: null },
      { limit: 0 },
      { limit: Infinity },
      { used: NaN },
      { used: -1 },
      { availability: "unknown" },
      { availability: "unsupported" },
      { label: "Hidden" },
    ]
    expect(
      upcomingResets([provider("Old", 0), ...patches.map((p) => provider("A", 10, p))], now)
    ).toEqual([])
  })

  it("keeps a true zero separate from a fraction below one percent", () => {
    const [empty, low] = upcomingResets(
      [provider("A", 10, { used: 0 }), provider("B", 20, { used: 99.9 })],
      now
    )
    expect(quotaShare(empty, "used")).toBe("0% used")
    expect(quotaShare(low, "left")).toBe("<1% left")
    expect(quotaShare(low, "used")).toBe(">99% used")
  })
})

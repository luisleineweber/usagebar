import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ResetSchedule } from "@/components/reset-schedule"
import type { DisplayPluginState } from "@/hooks/app/use-app-plugin-views"
import type { MetricLine } from "@/lib/plugin-types"
import { upcomingResets, quotaShare } from "@/lib/upcoming-resets"
import { useAppUiStore } from "@/stores/app-ui-store"

const now = Date.parse("2026-06-01T10:00:00Z")
type Progress = Extract<MetricLine, { type: "progress" }>

function provider(id: string, minutes: number, patch: Partial<Progress> = {}): DisplayPluginState {
  return {
    meta: {
      id,
      name: id,
      iconUrl: "",
      primaryCandidates: ["Session"],
      lines: [{ type: "progress", label: "Session", scope: "overview" }],
    },
    data: {
      providerId: id,
      displayName: id,
      iconUrl: "",
      lines: [
        {
          type: "progress",
          label: "Session",
          used: 80,
          limit: 100,
          format: { kind: "percent" },
          resetsAt: new Date(now + minutes * 60000).toISOString(),
          ...patch,
        },
      ],
    },
    loading: false,
    error: null,
    lastManualRefreshAt: null,
    lastSuccessAt: now,
  }
}

afterEach(() => {
  vi.useRealTimers()
  useAppUiStore.getState().resetState()
})

describe("ResetSchedule", () => {
  it("orders providers, opens details and expires a window without a probe", () => {
    vi.useFakeTimers()
    vi.setSystemTime(now)
    const plugins = [provider("Late", 60), provider("Early", 1), provider("Middle", 30)]
    render(<ResetSchedule plugins={plugins} displayMode="left" resetTimerDisplayMode="relative" />)
    const summary = screen.getByText("Next reset · Early · Session").closest("summary")!
    expect(summary).toHaveTextContent("20% left")
    fireEvent.click(summary)
    const rows = screen.getAllByRole("button")
    expect(rows[1]).toHaveTextContent("Middle")
    expect(rows[2]).toHaveTextContent("Resets in 1h 0m")
    fireEvent.click(rows[1])
    expect(useAppUiStore.getState().activeView).toBe("Middle")
    act(() => vi.advanceTimersByTime(60000))
    expect(screen.queryByText(/Early/)).toBeNull()
    expect(screen.getByText("Next reset · Middle · Session")).toBeInTheDocument()
  })

  it("avoids duplicating a single reset", () => {
    vi.useFakeTimers()
    vi.setSystemTime(now)
    const { container } = render(
      <ResetSchedule
        plugins={[provider("A", 30)]}
        displayMode="used"
        resetTimerDisplayMode="absolute"
      />
    )
    expect(container).toBeEmptyDOMElement()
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

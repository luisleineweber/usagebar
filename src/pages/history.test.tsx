import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { HistoryPage } from "@/pages/history"

describe("HistoryPage", () => {
  it("links to the analytics view next to the report", () => {
    const onOpenAnalytics = vi.fn()
    const now = Date.now()
    const history = {
      source: "test",
      timeZone: "UTC",
      entries: [
        {
          periodStart: new Date(now - 60_000).toISOString(),
          periodEnd: new Date(now).toISOString(),
          totalTokens: 10,
          costUsd: 1,
        },
      ],
    }
    render(
      <HistoryPage
        onOpenAnalytics={onOpenAnalytics}
        plugins={[
          {
            meta: { id: "a", name: "Alpha", iconUrl: "", lines: [], primaryCandidates: [] },
            data: { providerId: "a", displayName: "Alpha", iconUrl: "", lines: [], history },
            loading: false,
            error: null,
            lastManualRefreshAt: null,
          },
        ]}
      />
    )
    fireEvent.click(screen.getByRole("button", { name: "Open analytics" }))
    expect(onOpenAnalytics).toHaveBeenCalledOnce()
  })

  it("shows the heading and an empty state when no provider has history entries", () => {
    render(
      <HistoryPage
        plugins={[
          {
            meta: { id: "a", name: "Alpha", iconUrl: "", lines: [] },
            data: { providerId: "a", displayName: "Alpha", iconUrl: "", lines: [] },
            loading: false,
            error: null,
            lastManualRefreshAt: null,
          },
        ]}
      />
    )

    expect(screen.getByRole("heading", { level: 2, name: "Usage History" })).toBeInTheDocument()
    expect(screen.getByRole("status", { name: "No usage history yet" })).toBeInTheDocument()
  })
})

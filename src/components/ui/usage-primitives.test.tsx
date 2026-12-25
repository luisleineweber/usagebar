import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { AgentStatusRow } from "@/components/ui/agent-status-row"
import { ConfidenceIndicator } from "@/components/ui/confidence-indicator"
import { InlineRecommendation } from "@/components/ui/inline-recommendation"
import { ProviderRow } from "@/components/ui/provider-row"
import { QuotaMeter } from "@/components/ui/quota-meter"
import { ResetLabel } from "@/components/ui/reset-label"
import { Sparkline } from "@/components/ui/sparkline"
import type { AgentStatus, QuotaWindow, UsageSnapshot } from "@/lib/domain"
import type { DisplayMode } from "@/lib/settings"
import { snapshots } from "@/test/usage-snapshots"

const NOW = Date.parse("2026-06-01T10:00:00Z")

function renderMeter(window: QuotaWindow, displayMode: DisplayMode = "used") {
  return render(
    <QuotaMeter label="Session" ownerName="Codex" window={window} displayMode={displayMode} />
  )
}

function firstWindow(snapshot: UsageSnapshot): QuotaWindow {
  return snapshot.windows[0]
}

describe("QuotaMeter", () => {
  it.each([
    ["missing", "No data reported"],
    ["unknown", "Unknown"],
    ["unsupported", "Not supported"],
    ["inactive", "Inactive"],
  ] as const)("shows %s as text and draws no meter", (state, text) => {
    renderMeter(firstWindow(snapshots[state]))
    expect(screen.getByText(text)).toBeVisible()
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument()
    expect(screen.queryByText(/%/)).not.toBeInTheDocument()
  })

  it("shows an authoritative zero as a real value", () => {
    renderMeter(firstWindow(snapshots.zero))
    expect(screen.getByText("0% used")).toBeVisible()
    expect(screen.getByRole("progressbar", { name: "Codex Session" })).toHaveAttribute(
      "aria-valuenow",
      "0"
    )
  })

  it.each([
    [0.4, "used", "<1% used"],
    [99.6, "used", ">99% used"],
    [99.6, "left", "<1% left"],
    [120, "used", "120% used"],
    [120, "left", "0% left"],
  ] as const)("formats %s of 100 as %s without rounding to a boundary", (used, mode, text) => {
    renderMeter(
      { windowId: "s", state: "known", used, limit: 100, format: { kind: "percent" } },
      mode
    )
    expect(screen.getByText(text)).toBeVisible()
  })

  it("names an exhausted window in text and in the meter value", () => {
    renderMeter(firstWindow(snapshots.exhausted), "left")
    expect(screen.getByText("Limit reached")).toBeVisible()
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuetext",
      "0% left, Limit reached"
    )
  })

  it("shows usage without a meter when no limit is reported", () => {
    renderMeter(
      { windowId: "c", state: "known", used: 12.5, limit: null, format: { kind: "dollars" } },
      "left"
    )
    expect(screen.getByText("$12.50 used")).toBeVisible()
    expect(screen.getByText(/No limit reported/)).toBeVisible()
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument()
  })

  it("names the unit of a count once", () => {
    renderMeter({
      windowId: "c",
      state: "known",
      used: 1200,
      limit: 5000,
      format: { kind: "count", suffix: "credits" },
    })
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuetext",
      "1,200 used of 5,000 credits"
    )
  })

  it.each([
    [Number.NaN, 100],
    [-1, 100],
    [5, 0],
    [5, Number.POSITIVE_INFINITY],
  ])("treats used %s with limit %s as unknown", (used, limit) => {
    renderMeter({ windowId: "s", state: "known", used, limit, format: { kind: "percent" } })
    expect(screen.getByText("Unknown")).toBeVisible()
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument()
  })

  it.each([
    ["stale", /Stale/],
    ["retained", /Last known value/],
  ] as const)("labels %s data", (freshness, text) => {
    render(
      <QuotaMeter
        label="Session"
        ownerName="Codex"
        window={firstWindow(snapshots.healthy)}
        displayMode="used"
        freshness={freshness}
      />
    )
    expect(screen.getByText(text)).toBeVisible()
    expect(screen.getByRole("progressbar").getAttribute("aria-valuetext")).toMatch(text)
  })

  it("mirrors the pace marker when it shows what is left", () => {
    const { container } = render(
      <QuotaMeter
        label="Session"
        ownerName="Codex"
        window={firstWindow(snapshots.healthy)}
        displayMode="left"
        paceMarker={30}
      />
    )
    expect(container.querySelector('[data-slot="progress-marker"]')).toHaveStyle({ left: "70%" })
  })
})

describe("ResetLabel", () => {
  it.each([
    [undefined, "Reset time unknown"],
    ["not a date", "Reset time unknown"],
    ["2026-06-01T09:59:59Z", "Reset time passed"],
    ["2026-06-01T10:00:00Z", "Reset time passed"],
    ["2026-06-01T11:30:00Z", "Resets in 1h 30m"],
  ])("shows %s as %s", (resetsAt, text) => {
    render(<ResetLabel resetsAt={resetsAt} nowMs={NOW} displayMode="relative" />)
    expect(screen.getByText(text)).toBeVisible()
  })

  it("toggles the display mode from the keyboard", async () => {
    const onToggle = vi.fn()
    render(
      <ResetLabel
        resetsAt="2026-06-01T11:30:00Z"
        nowMs={NOW}
        displayMode="relative"
        onToggleDisplayMode={onToggle}
      />
    )
    await userEvent.tab()
    expect(screen.getByRole("button", { name: "Resets in 1h 30m" })).toHaveFocus()
    await userEvent.keyboard("{Enter}")
    expect(onToggle).toHaveBeenCalledOnce()
  })
})

describe("Sparkline", () => {
  const pathOf = () => screen.getByRole("img").querySelector("path")?.getAttribute("d") ?? ""

  it("breaks the line at missing periods and keeps zero on the baseline", () => {
    render(<Sparkline points={[4, 0, null, 2]} label="Cost" />)
    expect(pathOf()).toBe("M2.00 2.00L2.00 2.00L34.00 22.00M98.00 12.00L98.00 12.00")
  })

  it("draws an all-zero series as a flat baseline", () => {
    render(<Sparkline points={[0, 0]} label="Cost" />)
    expect(pathOf()).toBe("M2.00 22.00L2.00 22.00L98.00 22.00")
  })

  it.each([[[]], [[null, null]]])("shows text when no period has data", (points) => {
    render(<Sparkline points={points} label="Cost" />)
    expect(screen.getByText("No history")).toBeVisible()
    expect(screen.queryByRole("img")).not.toBeInTheDocument()
  })
})

describe("status rows", () => {
  it.each([
    ["running", "Running"],
    ["waiting", "Waiting"],
    ["completed", "Completed"],
    ["failed", "Failed"],
    ["unknown", "Status unknown"],
  ] satisfies [AgentStatus, string][])("names the agent status %s", (status, text) => {
    render(
      <ul>
        <AgentStatusRow title="Refactor" status={status} timeLabel="4m ago" />
      </ul>
    )
    expect(screen.getByText(text)).toBeVisible()
  })

  it("selects a provider row without capturing controls inside it", async () => {
    const onSelect = vi.fn()
    const onReset = vi.fn()
    render(
      <ul>
        <ProviderRow
          icon={<span />}
          name="Codex"
          accountLabel="Work"
          plan="Pro"
          status={{ tone: "success", label: "Connected" }}
          onSelect={onSelect}
          selected
        >
          <ResetLabel
            resetsAt="2026-06-01T11:30:00Z"
            nowMs={NOW}
            displayMode="relative"
            onToggleDisplayMode={onReset}
          />
        </ProviderRow>
      </ul>
    )
    const row = screen.getByRole("button", { name: "Codex Work" })
    expect(row).toHaveAttribute("aria-current", "true")
    expect(screen.getByText("Connected")).toBeVisible()
    await userEvent.click(screen.getByRole("button", { name: "Resets in 1h 30m" }))
    expect(onReset).toHaveBeenCalledOnce()
    expect(onSelect).not.toHaveBeenCalled()
    await userEvent.click(row)
    expect(onSelect).toHaveBeenCalledOnce()
  })
})

it.each(["low", "medium", "high"] as const)("names %s confidence", (confidence) => {
  render(<ConfidenceIndicator confidence={confidence} />)
  expect(screen.getByText(new RegExp(`^${confidence} confidence$`, "i"))).toBeVisible()
})

it("does not present missing data as a recommendation", () => {
  render(<InlineRecommendation providerName="Codex" reason="insufficientData" />)
  expect(screen.getByText(/has too little data for a recommendation/)).toBeVisible()
})

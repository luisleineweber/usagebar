import { fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { DisplayPluginState } from "@/hooks/app/use-app-plugin-views"
import type { RejectionReason } from "@/lib/recommendation-receipt"
import { OverviewPage } from "@/pages/overview"
import { useAppUiStore } from "@/stores/app-ui-store"
import * as f from "@/test/overview-fixtures"

type PageProps = Partial<Parameters<typeof OverviewPage>[0]>

function renderPage(plugins: DisplayPluginState[], props: PageProps = {}) {
  return render(
    <OverviewPage
      plugins={plugins}
      displayMode="left"
      resetTimerDisplayMode="relative"
      {...props}
    />
  )
}

const region = (name: string) => screen.getByRole("region", { name })
const queryRegion = (name: string) => screen.queryByRole("region", { name })

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(f.NOW)
})
afterEach(() => {
  vi.useRealTimers()
  useAppUiStore.getState().resetState()
})

describe("overview order and composition", () => {
  it("orders attention, recommendation, capacity, resets and the agent slot", () => {
    renderPage([f.codex, f.gemini, f.claude], {
      recommendation: f.receipt(),
      agentActivity: (
        <section aria-label="Agent activity">
          <h2>Agent activity</h2>
        </section>
      ),
    })
    expect(screen.getAllByRole("heading", { level: 2 }).map((node) => node.textContent)).toEqual([
      "Needs attention",
      "Recommendation",
      "Capacity",
      "Upcoming resets",
      "Agent activity",
    ])
  })

  it("shows no recommendation without a receipt and nothing to attend to", () => {
    renderPage([f.codex])
    expect(queryRegion("Recommendation")).toBeNull()
    expect(queryRegion("Needs attention")).toBeNull()
    expect(within(region("Capacity")).getByText("62% left")).toBeVisible()
  })

  it("keeps the provider order from settings and pinned metrics", () => {
    renderPage([f.gemini, f.codex, f.claude], {
      surfacePins: [{ providerId: "codex", metricLabel: "Weekly", presentation: "text" }],
    })
    const names = within(region("Capacity"))
      .getAllByRole("button", { name: /: open details$/ })
      .map((node) => node.textContent?.trim())
    expect(names).toEqual(["Gemini", "Codex", "Claude"])
    expect(screen.getByRole("region", { name: "Pinned metrics" })).toHaveTextContent("Codex")
  })

  it("follows the display and reset-time preferences", () => {
    const onToggle = vi.fn()
    renderPage([f.codex], {
      displayMode: "used",
      resetTimerDisplayMode: "absolute",
      onResetTimerDisplayModeToggle: onToggle,
    })
    expect(within(region("Capacity")).getByText("38% used")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: /^Resets (today|tomorrow) at/ }))
    expect(onToggle).toHaveBeenCalledOnce()
  })

  it("opens details, except for a provider hidden from the navigation", () => {
    renderPage([f.codex, { ...f.claude, hiddenFromNav: true }])
    expect(screen.queryByRole("button", { name: "Claude: open details" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Codex: open details" }))
    expect(useAppUiStore.getState().activeView).toBe("codex")
  })
})

describe("attention", () => {
  it("lists severe problems first and collapses a long list", () => {
    renderPage([f.claude, f.gemini, f.failed, f.provider("d", "Delta", [f.session(100)])])
    const section = within(region("Needs attention"))
    expect(section.getAllByRole("listitem").map((node) => node.textContent)).toEqual([
      expect.stringContaining("Gemini Weekly limit reached · Resets in 20h 0m"),
      expect.stringContaining("Cursor Update failed, no usage data"),
      expect.stringContaining("Delta Session limit reached"),
    ])
    const more = section.getByRole("button", { name: "Show 1 more" })
    expect(more).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(more)
    expect(section.getByText(/^Session: runs out in 39m at this pace$/)).toBeVisible()
  })

  it("summarizes when every provider has reached a limit", () => {
    renderPage([f.gemini, f.provider("codex", "Codex", [f.session(100, 40 * f.MINUTE)])], {
      recommendation: f.receipt({ outcome: "allExhausted", ranked: [] }),
    })
    const section = within(region("Needs attention"))
    expect(section.getByText("Every provider has reached a limit")).toBeVisible()
    expect(section.getByText("Earliest known: Codex · Resets in 40m")).toBeVisible()
    expect(section.queryByRole("list")).toBeNull()
    expect(queryRegion("Recommendation")).toBeNull()
  })

  it("waits for the last limit to reset and does not guess an unknown reset", () => {
    renderPage([
      f.provider("a", "Alpha", [f.session(100, f.HOUR), f.weekly(100, 9 * f.HOUR)]),
      f.provider("b", "Beta", [f.session(100, f.HOUR), f.progress("Weekly", 100)]),
    ])
    expect(screen.getByText("Earliest known: Alpha · Resets in 9h 0m")).toBeVisible()
  })

  it("reports an incident", () => {
    const status = {
      indicator: "major" as const,
      description: "API outage",
      updatedAt: null,
      checkedAt: f.NOW,
    }
    renderPage([{ ...f.codex, status }])
    expect(within(region("Needs attention")).getByText("API outage")).toBeVisible()
    expect(within(region("Capacity")).getByText("Incident")).toBeVisible()
  })
})

describe("capacity states", () => {
  it("keeps zero, unknown, unsupported, no limit and no data distinct", () => {
    renderPage(
      [
        f.copilot,
        f.provider("a", "Alpha", [
          f.progress("Session", null),
          f.progress("Weekly", null, { availability: "unsupported" }),
        ]),
        f.provider("b", "Beta", [
          f.progress("Spend", 12, { limit: null, format: { kind: "dollars" } }),
        ]),
        f.provider("c", "Gamma", []),
      ],
      { displayMode: "used" }
    )
    expect(screen.getByText("0 used")).toBeVisible()
    expect(screen.getByText("Unknown")).toBeVisible()
    expect(screen.getByText("Not supported")).toBeVisible()
    expect(screen.getByText("$12 used")).toBeVisible()
    expect(screen.getByText(/No limit reported/)).toBeVisible()
    expect(screen.getByText("No usage data reported")).toBeVisible()
    expect(screen.getAllByRole("progressbar")).toHaveLength(1)
  })

  it("shows retained values with the error and without a pace warning", () => {
    renderPage([{ ...f.retained, data: { ...f.retained.data!, lines: [f.session(82)] } }])
    expect(screen.getByRole("alert")).toHaveTextContent("Credentials expired")
    expect(screen.getByText(/Last known value/)).toBeVisible()
    expect(screen.getByText("Last updated 1h ago")).toBeVisible()
    expect(screen.getByText("Sign-in needs attention, showing last known values")).toBeVisible()
    expect(screen.queryByText("At risk")).toBeNull()
  })

  it("marks old data as stale and drops a limit whose reset has passed", () => {
    renderPage([f.stale])
    expect(screen.getAllByText(/· Stale/)).toHaveLength(2)
    expect(screen.getByText("Reset time passed")).toBeVisible()
    expect(screen.queryByText("Limit reached")).toBeNull()
    expect(queryRegion("Needs attention")).toBeNull()
  })

  it("shows a first load without values", () => {
    renderPage([f.loading])
    expect(screen.getByText("Loading")).toBeVisible()
    expect(screen.queryByRole("progressbar")).toBeNull()
    expect(screen.queryByText(/%/)).toBeNull()
  })

  it("keeps values visible during a refresh", () => {
    renderPage([{ ...f.codex, loading: true }])
    expect(screen.getByText("Refreshing")).toBeVisible()
    expect(within(region("Capacity")).getByText("62% left")).toBeVisible()
  })

  it("reveals further metrics on request, but never hides a reached limit", () => {
    renderPage([
      f.provider("a", "Alpha", [
        f.progress("One", 1),
        f.progress("Two", 2),
        f.progress("Three", 3),
        f.progress("Four", 100),
        { type: "text", label: "Budget", value: "$20" },
      ]),
    ])
    expect(screen.getByText("Limit reached")).toBeVisible()
    expect(screen.queryByText("Three")).toBeNull()
    expect(screen.queryByText("Budget")).toBeNull()
    const more = screen.getByRole("button", { name: "More about Alpha" })
    fireEvent.click(more)
    expect(more).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByText("Three")).toBeVisible()
    expect(screen.getByText("Budget")).toBeVisible()
    expect(screen.getByText("One pace: not enough data")).toBeVisible()
  })

  it("names the account of a provider instance", () => {
    renderPage([{ ...f.codex, instanceRef: { providerId: "codex", instanceId: "p1" } }], {
      accountLabels: new Map([["codex\u0000p1", "Work"]]),
    })
    expect(screen.getByRole("button", { name: "Codex, Work: open details" })).toBeVisible()
    expect(screen.getByText("Work")).toBeVisible()
  })
})

describe("recommendation", () => {
  const plugins = [f.codex, f.claude, f.cursor, f.gemini]

  it("shows the provider, capacity, runtime outlook, confidence and data age", () => {
    renderPage(plugins, { recommendation: f.receipt() })
    const section = within(region("Recommendation"))
    expect(section.getByText("Codex")).toBeVisible()
    expect(
      section.getByText("62% left in Session · not expected to run out before the reset")
    ).toBeVisible()
    expect(section.getByText("Medium confidence")).toBeVisible()
    expect(section.getByText("Data from 2m ago")).toBeVisible()
    fireEvent.click(section.getByRole("button", { name: "Details" }))
    expect(useAppUiStore.getState().activeView).toBe("codex")
  })

  it("offers alternatives and reasons behind a disclosure", () => {
    renderPage(plugins, { recommendation: f.receipt() })
    const section = within(region("Recommendation"))
    const summary = section.getByText("Other providers (3)")
    expect(summary.closest("details")).not.toHaveAttribute("open")
    fireEvent.click(summary)
    expect(section.getByText(/^18% left in Session · about 1h 6m/)).toBeVisible()
    expect(
      section.getByText("A limit resets during this period, so confidence is low.")
    ).toBeVisible()
    expect(section.getByText("Weekly: limit reached. Resets in 20h 0m.")).toBeVisible()
    expect(section.getByText(/^Total usage: not enough usage history yet/)).toBeVisible()
  })

  it("explains rolling limits and short history without a provider suggestion", () => {
    renderPage([f.codex, f.claude], { recommendation: f.insufficientData })
    const section = within(region("Recommendation"))
    expect(section.getByText("Not enough data for a recommendation")).toBeVisible()
    expect(
      section.getByText(
        "Session: this is a rolling limit, and the provider does not report when capacity returns."
      )
    ).toBeVisible()
    expect(section.getByText(/A new weekly window needs about 8 hours of data\.$/)).toBeVisible()
    expect(section.queryByText(/has capacity available/)).toBeNull()
  })

  const reasons: RejectionReason[] = [
    "providerError",
    "activeIncident",
    "readingUnknown",
    "readingUnsupported",
    "readingMissing",
    "readingInactive",
    "stale",
    "retained",
  ]
  it("gives each data state its own reason", () => {
    renderPage([f.codex], {
      recommendation: f.receipt({
        outcome: "noEligibleCandidate",
        ranked: [],
        rejected: reasons.map((reason, i) => f.rejected(`p${i}`, reason)),
      }),
    })
    const texts = [...region("Recommendation").querySelectorAll("li p")].map((p) => p.textContent)
    expect(new Set(texts).size).toBe(reasons.length)
  })

  it("explains why the previous provider stays first and separates accounts", () => {
    renderPage([f.codex], {
      recommendation: f.receipt({
        outcome: "retainedPrevious",
        ranked: [f.ranked("codex", {}, "work"), f.ranked("codex", {}, "home")],
        rejected: [],
        retainedOver: { providerId: "codex", instanceId: "home" },
      }),
      accountLabels: new Map([["codex\u0000work", "Work"]]),
    })
    const section = within(region("Recommendation"))
    expect(section.getByText("Codex (Work)")).toBeVisible()
    expect(section.getByText("Kept from last time. Codex (home) is about as good.")).toBeVisible()
  })

  it("lets the user change the planning horizon", async () => {
    vi.useRealTimers()
    const onChange = vi.fn()
    renderPage([f.codex], {
      recommendation: f.receipt({
        request: { nowMs: Date.now(), horizon: { kind: "oneHour" } },
      }),
      onRecommendationHorizonChange: onChange,
    })
    const trigger = screen.getByRole("combobox", { name: "Planning horizon" })
    expect(trigger).toHaveTextContent("1 hour")
    trigger.focus()
    fireEvent.keyDown(trigger, { key: "ArrowDown" })
    const option = await screen.findByRole("option", { name: "3 hours" })
    fireEvent.pointerDown(option, { pointerType: "mouse" })
    fireEvent.mouseMove(option)
    fireEvent.click(option)
    expect(onChange).toHaveBeenCalledWith("threeHours")
  }, 20_000)

  it.each([
    ["an unsupported version", f.receipt({ version: 2 })],
    ["a missing ranked entry", f.receipt({ ranked: [] })],
  ])("reports %s", (_name, recommendation) => {
    renderPage([f.codex], { recommendation })
    expect(screen.getByRole("alert")).toHaveTextContent("Recommendation unavailable")
  })

  it("withdraws advice when its period is over", () => {
    renderPage([f.codex], {
      recommendation: f.receipt({
        request: { nowMs: f.NOW - f.HOUR, horizon: { kind: "oneHour" } },
      }),
    })
    expect(screen.getByText("The last recommendation is out of date")).toBeVisible()
    expect(screen.queryByText(/has capacity available/)).toBeNull()
  })
})

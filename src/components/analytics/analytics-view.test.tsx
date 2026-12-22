import { fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { AnalyticsView, type AnalyticsState } from "@/components/analytics/analytics-view"
import type { AnalyticsData, AnalyticsQuery } from "@/lib/usage-analytics"
import { analyticsData, analyticsQuery, key, report, summary } from "@/test/analytics-reports"
import "@/test/pin-locale"

function renderView(
  state: AnalyticsState = { status: "ready", data: analyticsData, refreshing: false },
  query: AnalyticsQuery = analyticsQuery
) {
  const onQueryChange = vi.fn()
  const onRetry = vi.fn()
  const view = render(
    <AnalyticsView state={state} query={query} onQueryChange={onQueryChange} onRetry={onRetry} />
  )
  return { ...view, onQueryChange, onRetry }
}

const ready = (overrides: Partial<AnalyticsData>): AnalyticsState => ({
  status: "ready",
  data: { ...analyticsData, ...overrides },
  refreshing: false,
})
/** Finds the section by its heading. A role query over the whole page takes seconds in jsdom. */
const region = (name: RegExp) => {
  const section = screen.getByText(name, { selector: "h3" }).closest("section")
  if (!section) throw new Error(`No section for ${name}`)
  return within(section)
}

describe("AnalyticsView states", () => {
  it("shows no reports during the first load", () => {
    const { container } = renderView({ status: "loading" })
    expect(screen.getByText("Loading analytics")).toBeVisible()
    expect(container.querySelector("section")).toBeNull()
  })

  it("keeps the reports visible during a refresh", () => {
    const { container } = renderView({ status: "ready", data: analyticsData, refreshing: true })
    expect(screen.getByText("Updating")).toBeVisible()
    expect(container.querySelectorAll("section[aria-labelledby]")).toHaveLength(7)
  })

  it("keeps the last reports below a failed refresh", () => {
    renderView({ status: "error", message: "history failed", data: analyticsData })
    expect(screen.getByText("history failed")).toBeVisible()
    expect(screen.getByText(/Showing the reports from/)).toBeVisible()
    expect(region(/how much did i use/i).getByText("97,310,000")).toBeVisible()
  })

  it("shows only the error and a retry when nothing was loaded", async () => {
    const { container, onRetry } = renderView({ status: "error", message: "down", data: null })
    expect(screen.getByRole("alert")).toHaveTextContent("down")
    expect(container.querySelector("section")).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it("does not call an empty range zero", async () => {
    const empty = report("2026-12-01", "2026-12-08", [], summary(null))
    const { onQueryChange } = renderView(ready({ byDay: empty }), {
      ...analyticsQuery,
      project: "usagebar",
    })
    expect(screen.getByText("No records in this range")).toBeVisible()
    const [clear] = screen.getAllByRole("button", { name: "Clear filters" })
    await userEvent.click(clear)
    expect(onQueryChange).toHaveBeenCalledWith(analyticsQuery)
  })
})

describe("report caveats", () => {
  it("warns next to every total that lost local rows", () => {
    renderView()
    const usage = region(/how much did i use/i)
    expect(usage.getByText("Totals may be too low")).toBeVisible()
    expect(usage.getByText(/12 local log entries were left out/)).toBeVisible()
    expect(usage.getByText("Totals may include usage from outside these dates")).toBeVisible()
    for (const name of [/where does/i, /most active/i, /which sessions/i, /last week/i]) {
      expect(region(name).getByText(/may be too low/)).toBeVisible()
    }
    const comparison = region(/using more/i)
    expect(comparison.getByText("Last week totals may be too low")).toBeVisible()
    expect(comparison.queryByText("This week totals may be too low")).not.toBeInTheDocument()
  })

  it("shows no warning for a complete report", () => {
    const totals = summary(5)
    renderView(ready({ byDay: { ...analyticsData.byDay, totals, overlappingLocalRows: 0 } }))
    expect(region(/how much did i use/i).queryByText(/may be too low|outside/)).toBeNull()
  })

  it("warns about boundary rows before a comparison", () => {
    const [week] = analyticsData.comparisons
    const previous = {
      ...week.previous,
      totals: { ...week.previous.totals, crossesBoundary: true },
    }
    renderView(ready({ comparisons: [{ ...week, previous }] }))
    expect(
      region(/using more/i).getByText("Last week totals may include usage from outside these dates")
    ).toBeVisible()
  })
})

describe("usage timeline", () => {
  it("labels estimated and charged cost separately and claims no savings", () => {
    const { container } = renderView()
    const usage = region(/how much did i use/i)
    expect(usage.getByText("Est. API cost")).toBeVisible()
    expect(usage.getByText("$243.28")).toBeVisible()
    expect(usage.getByText("Charged")).toBeVisible()
    expect(usage.getByText("$41.20")).toBeVisible()
    expect(container).not.toHaveTextContent(/saving|saved/i)
  })

  it("reads each day by keyboard and opens the selected one", async () => {
    const user = userEvent.setup()
    const { onQueryChange, container } = renderView()
    const chart = screen.getByRole("slider", { name: "Daily tokens" })
    expect(chart).toHaveAttribute("aria-valuetext", expect.stringMatching(/Dec 22, 2026, so far/))

    fireEvent.focus(chart)
    expect(container.querySelector('[data-slot="chart-tooltip"]')).toHaveTextContent("Dec 22, 2026")
    fireEvent.keyDown(chart, { key: "Escape" })
    expect(container.querySelector('[data-slot="chart-tooltip"]')).toBeNull()

    const read = (presses: number) => {
      for (let press = 0; press < presses; press += 1)
        fireEvent.keyDown(chart, { key: "ArrowLeft" })
      return chart.getAttribute("aria-valuetext")
    }
    expect(read(2)).toBe("Sun, Dec 20, 2026. No record")
    expect(read(4)).toBe("Wed, Dec 16, 2026. 0 tokens")
    expect(read(6)).toBe("Thu, Dec 10, 2026. Unknown")
    await user.click(screen.getByRole("button", { name: "Show only Thu, Dec 10, 2026" }))
    expect(onQueryChange).toHaveBeenCalledWith({
      ...analyticsQuery,
      period: { kind: "custom", first: "2026-12-10", last: "2026-12-10" },
    })
    fireEvent.keyDown(chart, { key: "Home" })
    expect(chart).toHaveAttribute("aria-valuenow", "1")
    fireEvent.keyDown(chart, { key: "End" })
    expect(chart).toHaveAttribute("aria-valuenow", "30")
  })

  it("selects the bar under the pointer, up to the right edge", () => {
    const { container } = renderView()
    const chart = screen.getByRole("slider", { name: "Daily tokens" })
    vi.spyOn(chart, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 300, 160))
    fireEvent.pointerMove(chart, { clientX: 5 })
    expect(container.querySelector('[data-slot="chart-tooltip"]')).toHaveTextContent("Nov 23, 2026")
    fireEvent.click(chart, { clientX: 300 })
    expect(screen.getByRole("button", { name: "Show only Tue, Dec 22, 2026" })).toBeVisible()
  })

  it("states usage that no day can claim and lists exact days in a table", async () => {
    renderView()
    const usage = region(/how much did i use/i)
    expect(usage.getByText(/Not in the chart \(tokens\): 1,840,000/)).toBeVisible()
    const summaryElement = usage.getByText("Daily usage as a table")
    await userEvent.click(summaryElement)
    const table = await usage.findByRole("table")
    const row = within(table).getByRole("row", { name: /Dec 20, 2026/ })
    expect(row).toHaveTextContent("No record")
    expect(within(table).getByRole("row", { name: /Dec 10, 2026/ })).toHaveTextContent("Unknown")
  })

  it("changes the unit everywhere and names a metric without data", async () => {
    renderView()
    await userEvent.click(screen.getByRole("radio", { name: "Charged" }))
    const usage = region(/how much did i use/i)
    expect(usage.getByText("No data for reported charges on these days.")).toBeVisible()
    expect(usage.queryByRole("slider")).not.toBeInTheDocument()
  })

  it("keeps a long range to a few chart nodes", () => {
    const days = Array.from({ length: 640 }, (_, index) => {
      const day = new Date(Date.UTC(2025, 3, 1 + index)).toISOString().slice(0, 10)
      return [key(day), summary(index)] as [ReturnType<typeof key>, ReturnType<typeof summary>]
    })
    const { container } = renderView(
      ready({ byDay: report("2025-04-01", "2027-01-01", days, summary(1)) })
    )
    const chart = container.querySelector('[data-slot="bar-chart"]')
    expect(chart?.querySelectorAll("*").length).toBeLessThan(60)
    expect(screen.getByRole("slider", { name: "Daily tokens" })).toHaveAttribute(
      "aria-valuemax",
      "640"
    )
  })
})

describe("activity calendar", () => {
  it("moves by day and week and stays inside the calendar", () => {
    renderView()
    const calendar = screen.getByRole("slider", { name: /Activity calendar/ })
    fireEvent.keyDown(calendar, { key: "ArrowRight" })
    expect(calendar).toHaveAttribute("aria-valuenow", "90")
    fireEvent.keyDown(calendar, { key: "ArrowLeft" })
    expect(calendar).toHaveAttribute("aria-valuetext", expect.stringContaining("Dec 15, 2026"))
    fireEvent.keyDown(calendar, { key: "ArrowUp" })
    expect(calendar).toHaveAttribute("aria-valuetext", expect.stringContaining("Dec 14, 2026"))
  })

  it("selects a day with the pointer", () => {
    const { container } = renderView()
    const zero = container.querySelector('[data-state="known"][data-index="83"]')
    // A tap sends no pointer move first.
    fireEvent.click(zero!)
    expect(screen.getByRole("button", { name: "Show only Wed, Dec 16, 2026" })).toBeVisible()
  })
})

describe("breakdown", () => {
  it("drills down from provider to its models", async () => {
    const { onQueryChange } = renderView()
    const breakdown = region(/where does/i)
    expect(breakdown.getByRole("row", { name: /Cursor/ })).toHaveTextContent("Unknown")
    await userEvent.click(breakdown.getByRole("button", { name: "Claude" }))
    expect(onQueryChange).toHaveBeenCalledWith({ ...analyticsQuery, providerId: "claude" })
    expect(breakdown.getByRole("radio", { name: "Model" })).toBeChecked()

    expect(breakdown.getByText("Not assigned to a model")).toBeVisible()
    await userEvent.click(breakdown.getByRole("button", { name: "gpt-5.2-codex" }))
    expect(onQueryChange).toHaveBeenLastCalledWith({ ...analyticsQuery, model: "gpt-5.2-codex" })
    await userEvent.click(breakdown.getByRole("button", { name: "usagebar" }))
    expect(onQueryChange).toHaveBeenLastCalledWith({ ...analyticsQuery, project: "usagebar" })
  })
})

describe("comparison", () => {
  it("gives a percentage only for two finished periods", async () => {
    renderView()
    const comparison = region(/using more/i)
    expect(comparison.getByText(/This week is not finished/)).toBeVisible()
    expect(comparison.queryByRole("columnheader", { name: "Change" })).not.toBeInTheDocument()
    expect(comparison.getByRole("slider")).toHaveAttribute(
      "aria-valuetext",
      "Sun. Last week: No record. This week: Not yet"
    )

    await userEvent.click(comparison.getByRole("radio", { name: "7 full days" }))
    expect(comparison.getByRole("row", { name: /^Tokens/ })).toHaveTextContent("+20%")
    expect(comparison.getByRole("row", { name: /^Est. API cost/ })).toHaveTextContent(
      "Not comparable"
    )
  })

  it("does not invent days in a shorter finished month", async () => {
    const [, month] = analyticsData.comparisons
    const current = report(
      "2026-11-01",
      "2026-12-01",
      [[key("2026-11-02"), summary(5)]],
      summary(5)
    )
    const previous = report(
      "2026-10-01",
      "2026-11-01",
      [[key("2026-10-02"), summary(5)]],
      summary(5)
    )
    renderView(ready({ comparisons: [{ ...month, current, previous }] }))
    const comparison = region(/using more/i)
    await userEvent.click(comparison.getByText("Daily tokens as a table"))
    const day = await comparison.findByText("Day 31")
    expect(day.closest("tr")).toHaveTextContent("No such day")
  })

  it("is absent without comparisons", () => {
    renderView(ready({ comparisons: [] }))
    expect(screen.queryByText(/using more/i)).not.toBeInTheDocument()
  })
})

describe("weekly recap", () => {
  it("names the busiest day and the days without evidence", () => {
    renderView()
    const recap = region(/last week/i)
    expect(recap.getByText(/Busiest day by tokens/)).toBeVisible()
    expect(recap.getByText(/Days with a record: 5 of 7/)).toBeVisible()
  })

  it("limits the busiest day claim when a day is unknown", () => {
    const groups = [...analyticsData.weeklyRecap.groups.slice(1)]
    groups.push([key("2026-12-14"), summary(null)])
    renderView(ready({ weeklyRecap: { ...analyticsData.weeklyRecap, groups } }))
    expect(region(/last week/i).getByText(/Busiest day with a known value/)).toBeVisible()
  })

  it("does not report an empty week as no usage", () => {
    renderView(ready({ weeklyRecap: { ...analyticsData.weeklyRecap, groups: [] } }))
    expect(region(/last week/i).getByText(/does not mean that you used nothing/)).toBeVisible()
  })
})

describe("limits", () => {
  it("counts reached cycles and leaves a running cycle open", () => {
    renderView()
    const limits = region(/reach my limits/i)
    expect(limits.getByText(/Limit reached in/)).toHaveTextContent("2 of 4 observed cycles")
    expect(limits.getByRole("row", { name: /Dec 25, 2026/ })).toHaveTextContent("Still running")
    expect(limits.getByRole("row", { name: /Dec 11, 2026/ })).toHaveTextContent("38% of 100%")
  })

  it("does not read missing evidence as never reached, and shows a failed window", () => {
    const [, codex, cursor] = analyticsData.limits
    const { unmount } = renderView(ready({ limits: [codex] }))
    expect(screen.getByText(/unknown whether the limit was reached/)).toBeVisible()
    unmount()
    renderView(ready({ limits: [cursor] }))
    expect(screen.getByRole("alert")).toHaveTextContent("inconsistent quota cycle")
  })

  it("says when the filter has no limits", () => {
    renderView(ready({ limits: [] }))
    expect(screen.getByText("No limits to show for this filter.")).toBeVisible()
  })
})

describe("sessions", () => {
  it("shows a page at a time with the account name", async () => {
    renderView()
    const sessions = region(/which sessions/i)
    expect(sessions.getAllByRole("row")).toHaveLength(9)
    expect(sessions.getByRole("row", { name: /codex-session-001/ })).toHaveTextContent(
      "Codex, Work account"
    )
    expect(sessions.getByText("No session ID")).toBeVisible()
    await userEvent.click(sessions.getByRole("button", { name: "Show 50 more of 64" }))
    expect(sessions.getAllByRole("row")).toHaveLength(59)
  })
})

describe("filters", () => {
  it("starts a custom range from the visible dates", async () => {
    const { onQueryChange } = renderView()
    await userEvent.click(screen.getByRole("radio", { name: "Custom" }))
    expect(onQueryChange).toHaveBeenCalledWith({
      ...analyticsQuery,
      period: { kind: "custom", first: "2026-11-23", last: "2026-12-22" },
    })
    await userEvent.click(screen.getByRole("radio", { name: "7 days" }))
    expect(onQueryChange).toHaveBeenLastCalledWith({
      ...analyticsQuery,
      period: { kind: "last7" },
    })
  })

  it.each([
    ["", "2026-12-10", "Enter a start and an end date."],
    ["2026-12-11", "2026-12-10", "The start date must not be after the end date."],
    ["2026-12-11", "2026-12-23", "The end date must not be in the future."],
  ])("rejects %s to %s", async (first, last, message) => {
    const { onQueryChange } = renderView(undefined, {
      ...analyticsQuery,
      period: { kind: "custom", first: "2026-12-01", last: "2026-12-05" },
    })
    fireEvent.change(screen.getByLabelText("From"), { target: { value: first } })
    fireEvent.change(screen.getByLabelText("to"), { target: { value: last } })
    await userEvent.click(screen.getByRole("button", { name: "Apply" }))
    expect(screen.getByRole("alert")).toHaveTextContent(message)
    expect(onQueryChange).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-12-02" } })
    fireEvent.change(screen.getByLabelText("to"), { target: { value: "2026-12-04" } })
    await userEvent.click(screen.getByRole("button", { name: "Apply" }))
    expect(onQueryChange).toHaveBeenCalledWith({
      ...analyticsQuery,
      period: { kind: "custom", first: "2026-12-02", last: "2026-12-04" },
    })
  })
})

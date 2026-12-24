import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { SubscriptionsView } from "@/components/subscriptions/subscriptions-view"
import type {
  SaveRequest,
  SimulationResult,
  SubscriptionReport,
  SubscriptionsData,
} from "@/lib/subscription-contract"
import {
  NOW,
  accounts,
  codexEntry,
  gapReport,
  plans,
  ready,
  report,
  simulation,
  windows,
} from "@/test/subscription-reports"

function setup(data: SubscriptionsData = ready) {
  const onSave = vi.fn<(request: SaveRequest) => Promise<void>>().mockResolvedValue()
  const onCompare = vi
    .fn<(subscriptionId: string, planId: string) => Promise<SimulationResult>>()
    .mockResolvedValue({ state: "ready", simulation })
  const view = render(
    <SubscriptionsView
      data={data}
      accounts={accounts}
      windows={windows}
      nowMs={NOW}
      onSave={onSave}
      onCompare={onCompare}
    />
  )
  return { ...view, onSave, onCompare, user: userEvent.setup() }
}

const only = (patch: Partial<SubscriptionReport>): SubscriptionsData => ({
  ...ready,
  subscriptions: [{ ...codexEntry, report: { state: "ready", report: { ...report, ...patch } } }],
})

const section = (title: string) =>
  within(screen.getByRole("heading", { name: title }).closest("section")!)

const factValue = (term: string) => screen.getByText(term).nextElementSibling

describe("SubscriptionsView", () => {
  it("shows loading and failure as different states", async () => {
    const { unmount } = setup({ state: "loading" })
    expect(screen.getByRole("status")).toHaveTextContent("Loading subscriptions")
    unmount()

    const onRetry = vi.fn()
    render(
      <SubscriptionsView
        data={{ state: "error", message: "database is locked" }}
        accounts={[]}
        windows={[]}
        nowMs={NOW}
        onSave={vi.fn()}
        onCompare={vi.fn()}
        onRetry={onRetry}
      />
    )
    expect(screen.getByRole("alert")).toHaveTextContent("database is locked")
    await userEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it("asks for a first subscription without inventing a price", () => {
    setup({ state: "ready", subscriptions: [], plans: [], prices: {} })
    expect(screen.getByText("No subscriptions yet")).toBeVisible()
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument()
  })

  it("lists totals per currency, renewals, and price provenance", () => {
    setup()
    const recurring = section("Recurring cost")
    expect(recurring.getByText("€180.00 every year")).toBeVisible()
    expect(recurring.getByText("$30.00 every month")).toBeVisible()
    expect(recurring.getByText(/1 price may be out of date/)).toBeVisible()

    const [claude, codex] = section("Cost by provider").getAllByRole("listitem")
    expect(codex).toHaveTextContent("Codex Pro$30.00 per month · $360.00 per year")
    expect(claude).toHaveTextContent("price may be out of date")

    expect(section("Renewals").getAllByRole("listitem")[0]).toHaveTextContent("in 11 days")
    expect(screen.getAllByText(/Entered by you on .* valid from Jan 1, 2026/)[0]).toBeVisible()
  })

  it("calls a subscription unused only when the engine proved inactivity", () => {
    setup()
    const unused = section("Not used in this period")
    expect(unused.getByText("Claude Max")).toBeVisible()
    expect(unused.queryByText("Codex Pro")).not.toBeInTheDocument()
  })

  it("says why unknown activity is unknown", () => {
    setup(only({ activity: { state: "unknown", reason: "insufficientCoverage" } }))
    const unused = section("Not used in this period")
    expect(unused.getByText("No subscription is confirmed as unused.")).toBeVisible()
    expect(unused.getByText(/does not cover the whole period/)).toBeVisible()
  })

  it("marks bounds next to the affected numbers when usage may be understated", () => {
    setup(only({ coverage: gapReport.coverage }))
    expect(screen.getByText(/Usage data is incomplete \(12 of 22 days/)).toBeVisible()
    expect(factValue("API-equivalent value (estimate)")).toHaveTextContent("at least $42.10")
    expect(factValue("Active days")).toHaveTextContent("at least 14")
    expect(factValue("Cost per active day")).toHaveTextContent("at most $1.57")
    expect(factValue("Cost per session")).toHaveTextContent("at most $0.46")
    expect(factValue("API-equivalent value ÷ subscription cost")).toHaveTextContent("at least 1.9×")
  })

  it("shows utilization and how often the limit was reached", () => {
    setup(only({}))
    expect(factValue("Weekly")).toHaveTextContent(
      "62% used on average · limit reached in 1 of 3 cycles · only 3 of 4 have readings"
    )
  })

  it("never calls the estimate savings", () => {
    const { container } = setup()
    const disclaimer = /It is not money you saved\./g
    expect(container.textContent).toMatch(disclaimer)
    expect(container.textContent!.replace(disclaimer, "")).not.toMatch(/sav(e|ed|ing)/i)
  })

  it("keeps a failed report apart from an empty one", () => {
    setup({
      ...ready,
      subscriptions: [{ ...codexEntry, report: { state: "error", message: "database is locked" } }],
    })
    expect(screen.getByRole("alert")).toHaveTextContent("database is locked")
    expect(section("Recurring cost").getByText("No recurring price to add up.")).toBeVisible()
  })
})

describe("plan comparison", () => {
  it("explains the current plan, the other plan, the difference and the evidence", async () => {
    const { user, onCompare } = setup()
    await user.click(screen.getByRole("button", { name: "Compare" }))

    expect(onCompare).toHaveBeenCalledWith("sub-codex", "codex-plus")
    const compare = section("Compare plans")
    expect(compare.getByText("Current plan: Pro")).toBeVisible()
    expect(compare.getByText("Other plan: Plus")).toBeVisible()
    expect(factValue("Price difference")).toHaveTextContent(
      "$20.00 less per month than the current plan"
    )
    expect(
      compare.getByText("The other plan's limit would have been reached 2 times")
    ).toBeVisible()
    expect(compare.getByText("Low confidence")).toBeVisible()
    expect(compare.getByText("Weekly: some quota cycles have no readings")).toBeVisible()
    expect(compare.getByText(/does not recommend a plan/)).toBeVisible()
  })

  it("explains limits that cannot be compared and offers no verdict", async () => {
    const { user, onCompare } = setup()
    onCompare.mockResolvedValue({
      state: "ready",
      simulation: {
        ...simulation,
        impact: { state: "unavailable", reason: "notComparable" },
        windows: [
          { windowId: "weekly", impact: { state: "unavailable", reason: "notComparable" } },
        ],
      },
    })
    await user.click(screen.getByRole("button", { name: "Compare" }))

    const compare = section("Compare plans")
    expect(compare.getAllByText(/Percentage limits never compare/)[0]).toBeVisible()
    expect(compare.getByText(/price alone does not show/)).toBeVisible()
    expect(compare.getByText("Weekly: Cannot be compared")).toBeVisible()
    expect(compare.getByText(/no confidence rating/)).toBeVisible()
  })

  it("surfaces a failed comparison", async () => {
    const { user, onCompare } = setup()
    onCompare.mockRejectedValue(new Error("no such table"))
    await user.click(screen.getByRole("button", { name: "Compare" }))
    expect(screen.getByRole("alert")).toHaveTextContent("The comparison failed: no such table")
  })

  it("drops an answer that arrives after the selection changed", async () => {
    const { user, onCompare } = setup({
      ...ready,
      plans: [...ready.plans, { ...plans.codexPlus, id: "codex-team", name: "Team" }],
    })
    let answer: (result: SimulationResult) => void = () => {}
    onCompare.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await user.click(screen.getByRole("button", { name: "Compare" }))
    await user.selectOptions(screen.getByLabelText("Compare with"), "codex-team")
    answer({ state: "ready", simulation })

    await Promise.resolve()
    expect(screen.queryByText("Price difference")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Compare" })).toBeEnabled()
  })
})

describe("plan form", () => {
  it("starts without a price and marks what is missing", async () => {
    const { user, onSave } = setup()
    await user.click(screen.getByRole("button", { name: "Add subscription" }))
    await user.selectOptions(screen.getByLabelText("Provider account"), "0")
    await user.selectOptions(screen.getByLabelText("Use plan"), "")
    expect(screen.getByLabelText("Price")).toHaveValue("")
    expect(screen.getByLabelText("Currency")).toHaveValue("")

    await user.click(screen.getByRole("button", { name: "Save" }))
    expect(onSave).not.toHaveBeenCalled()
    const name = screen.getByLabelText("Plan name")
    expect(name).toHaveFocus()
    expect(name).toHaveAccessibleDescription("Enter a plan name.")
    expect(screen.getByLabelText("Price")).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByLabelText("Start date")).toHaveAttribute("aria-invalid", "true")
  })

  async function fillNewSubscription(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: "Add subscription" }))
    await user.selectOptions(screen.getByLabelText("Provider account"), "0")
    await user.type(screen.getByLabelText("Plan name"), "Team")
    await user.type(screen.getByLabelText("Price"), "19.99")
    await user.type(screen.getByLabelText("Currency"), "usd")
    await user.type(screen.getByLabelText("Price valid from"), "2026-06-01")
    await user.type(screen.getByLabelText("Start date"), "2026-06-01")
    await user.selectOptions(screen.getByLabelText("Weekly limit"), "known")
    await user.type(screen.getByLabelText("Weekly limit amount (credits)"), "500")
  }

  it("sends the price as text together with the plan and the subscription", async () => {
    const { user, onSave } = setup()
    await fillNewSubscription(user)
    await user.click(screen.getByRole("button", { name: "Save" }))

    const request = onSave.mock.calls[0][0]
    expect(request).toMatchObject({
      kind: "subscription",
      plan: {
        providerId: "codex",
        name: "Team",
        limits: [{ windowId: "weekly", value: { state: "known", limit: 500 } }],
      },
      price: {
        effectiveDate: "2026-06-01",
        charge: {
          state: "known",
          amount: "19.99",
          currency: "USD",
          cycle: { unit: "month", count: 1 },
        },
        evidence: { source: "manual", reference: null, observedAtMs: NOW },
      },
      subscription: { instance: { providerId: "codex" }, startDate: "2026-06-01", endDate: null },
    })
    if (request.kind !== "subscription") throw new Error("expected a subscription")
    expect(request.subscription.planId).toBe(request.plan.id)
    expect(screen.getByRole("button", { name: "Add subscription" })).toHaveFocus()
  })

  it("keeps the input and the record IDs when saving fails", async () => {
    const { user, onSave } = setup()
    onSave.mockRejectedValueOnce(new Error("overlapping subscriptions"))
    await fillNewSubscription(user)
    await user.click(screen.getByRole("button", { name: "Save" }))

    expect(screen.getByRole("alert")).toHaveTextContent("overlapping subscriptions")
    expect(screen.getByLabelText("Price")).toHaveValue("19.99")

    await user.click(screen.getByRole("button", { name: "Save" }))
    const [first, second] = onSave.mock.calls.map(([request]) => request)
    if (first.kind !== "subscription" || second.kind !== "subscription") {
      throw new Error("expected subscriptions")
    }
    expect(second.plan.id).toBe(first.plan.id)
    expect(second.subscription.id).toBe(first.subscription.id)
  })

  it("reuses an existing plan without asking for its price again", async () => {
    const { user, onSave } = setup()
    await user.click(screen.getByRole("button", { name: "Add subscription" }))
    await user.selectOptions(screen.getByLabelText("Provider account"), "0")
    await user.selectOptions(screen.getByLabelText("Use plan"), "codex-plus")
    expect(screen.queryByLabelText("Price")).not.toBeInTheDocument()
    await user.type(screen.getByLabelText("Start date"), "2026-07-01")
    await user.click(screen.getByRole("button", { name: "Save" }))

    expect(onSave.mock.calls[0][0]).toMatchObject({
      kind: "subscription",
      price: null,
      plan: plans.codexPlus,
      subscription: { planId: "codex-plus", startDate: "2026-07-01" },
    })
  })

  it("moves the focus into the form and back to the button that opened it", async () => {
    const { user } = setup()
    await user.click(screen.getByRole("button", { name: "Edit Codex Pro" }))
    expect(screen.getByLabelText("Plan name")).toHaveFocus()
    await user.click(screen.getByRole("button", { name: "Cancel" }))
    expect(screen.getByRole("button", { name: "Edit Codex Pro" })).toHaveFocus()
  })
})

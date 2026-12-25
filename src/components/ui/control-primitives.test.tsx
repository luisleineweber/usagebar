import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { describe, expect, it, vi } from "vitest"

import { Checkbox } from "@/components/ui/checkbox"
import { DataTable, type DataTableColumn, type DataTableSort } from "@/components/ui/data-table"
import { FilterSelect, FilterToggle } from "@/components/ui/filter-control"
import { SectionHeader } from "@/components/ui/section-header"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { SettingsRow } from "@/components/ui/settings-row"
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/state-message"

const PERIODS = [
  { value: "today", label: "Today" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days", disabled: true },
] as const

it("moves a segmented control selection with the arrow keys", async () => {
  const onChange = vi.fn()
  function Example() {
    const [value, setValue] = useState<"today" | "7d" | "30d">("today")
    return (
      <SegmentedControl
        label="Period"
        value={value}
        options={PERIODS}
        onValueChange={(next) => {
          onChange(next)
          setValue(next)
        }}
      />
    )
  }
  render(<Example />)
  expect(screen.getByRole("radiogroup", { name: "Period" })).toBeVisible()
  await userEvent.tab()
  expect(screen.getByRole("radio", { name: "Today" })).toHaveFocus()
  await userEvent.keyboard("{ArrowRight}")
  expect(onChange).toHaveBeenLastCalledWith("7d")
  expect(screen.getByRole("radio", { name: "7 days" })).toBeChecked()
  await userEvent.click(screen.getByRole("radio", { name: "30 days" }))
  expect(onChange).toHaveBeenCalledOnce()
})

describe("filters", () => {
  it("selects and clears a filter from the keyboard", async () => {
    const onChange = vi.fn()
    function Example() {
      const [value, setValue] = useState<string | null>(null)
      return (
        <FilterSelect
          label="Provider"
          allLabel="All providers"
          value={value}
          options={[{ value: "codex", label: "Codex" }]}
          onValueChange={(next) => {
            onChange(next)
            setValue(next)
          }}
        />
      )
    }
    render(<Example />)
    const trigger = screen.getByRole("combobox", { name: "Provider" })
    expect(trigger).toHaveTextContent("All providers")
    await userEvent.click(trigger)
    await userEvent.click(await screen.findByRole("option", { name: "Codex" }))
    expect(onChange).toHaveBeenLastCalledWith("codex")
    expect(trigger).toHaveTextContent("Codex")
    trigger.focus()
    await userEvent.keyboard("{Enter}")
    await screen.findByRole("option", { name: "All providers" })
    await userEvent.keyboard("{Home}{Enter}")
    expect(onChange).toHaveBeenLastCalledWith(null)
  })

  it("exposes the pressed state of a toggle and requests the opposite", async () => {
    const onChange = vi.fn()
    render(<FilterToggle label="Failed only" pressed onPressedChange={onChange} />)
    const toggle = screen.getByRole("button", { name: "Failed only", pressed: true })
    await userEvent.click(toggle)
    expect(onChange).toHaveBeenCalledWith(false)
  })
})

describe("DataTable", () => {
  type Row = { model: string; cost: number | null }
  const columns: DataTableColumn<Row>[] = [
    { id: "model", header: "Model", cell: (row) => row.model },
    { id: "cost", header: "Cost", cell: (row) => row.cost, numeric: true, sortable: true },
  ]
  const renderTable = (rows: Row[], sort?: DataTableSort, onSortChange = vi.fn()) => {
    render(
      <DataTable
        caption="Cost by model"
        columns={columns}
        rows={rows}
        getRowKey={(row) => row.model}
        emptyMessage="No usage in this period"
        sort={sort}
        onSortChange={onSortChange}
      />
    )
    return onSortChange
  }

  it("keeps zero and missing values distinct", () => {
    renderTable([
      { model: "gpt", cost: 0 },
      { model: "opus", cost: null },
    ])
    const table = screen.getByRole("table", { name: "Cost by model" })
    expect(within(table).getByRole("row", { name: "gpt 0" })).toBeVisible()
    expect(within(table).getByRole("row", { name: "opus No data" })).toBeVisible()
    expect(within(table).getByRole("rowheader", { name: "gpt" })).toBeVisible()
  })

  it("shows the sort order and requests the next one", async () => {
    const onSortChange = renderTable([{ model: "gpt", cost: 1 }], {
      columnId: "cost",
      direction: "descending",
    })
    expect(screen.getByRole("columnheader", { name: "Cost" })).toHaveAttribute(
      "aria-sort",
      "descending"
    )
    await userEvent.click(screen.getByRole("button", { name: "Cost" }))
    expect(onSortChange).toHaveBeenCalledWith({ columnId: "cost", direction: "ascending" })
  })

  it("explains an empty table", () => {
    renderTable([])
    expect(screen.getByText("No usage in this period")).toBeVisible()
  })
})

it("connects a settings control to its label, help and error", async () => {
  const onCheckedChange = vi.fn()
  render(
    <SettingsRow label="Start with Windows" description="Opens the tray." error="Not saved.">
      {(control) => <Checkbox {...control} onCheckedChange={onCheckedChange} />}
    </SettingsRow>
  )
  const checkbox = screen.getByRole("checkbox", { name: "Start with Windows" })
  expect(checkbox).toHaveAccessibleDescription("Opens the tray. Not saved.")
  expect(checkbox).toHaveAttribute("aria-invalid", "true")
  await userEvent.click(screen.getByText("Start with Windows"))
  expect(onCheckedChange).toHaveBeenCalledOnce()
})

it("keeps the heading level independent of its size", () => {
  render(<SectionHeader title="Accounts" level={3} description="Two connected" />)
  expect(screen.getByRole("heading", { name: "Accounts", level: 3 })).toBeVisible()
})

describe("state messages", () => {
  it("announces an error, keeps the last success and offers a retry", async () => {
    const onRetry = vi.fn()
    render(
      <ErrorState
        title="Codex could not refresh"
        message="HTTP 503"
        lastSuccessLabel="Last updated 12m ago"
        action={{ label: "Try again", onClick: onRetry }}
      />
    )
    expect(screen.getByRole("alert")).toHaveTextContent("HTTP 503")
    expect(screen.getByText("Last updated 12m ago")).toBeVisible()
    await userEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it("announces loading with text that does not depend on animation", () => {
    render(<LoadingState label="Loading providers" />)
    expect(screen.getByRole("status")).toHaveTextContent("Loading providers")
  })

  it("does not announce an empty result as an error", () => {
    render(<EmptyState title="No sessions" description="Start an agent to see it here." />)
    expect(screen.getByText("No sessions")).toBeVisible()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })
})

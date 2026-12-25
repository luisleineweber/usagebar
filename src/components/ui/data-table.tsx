import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react"
import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

export type DataTableColumn<Row> = {
  id: string
  header: string
  /** Return null when the row has no value. The table then shows "No data", not 0. */
  cell: (row: Row) => ReactNode
  numeric?: boolean
  sortable?: boolean
  /** Hidden when the table is narrower than 24rem, as in the tray. */
  wideOnly?: boolean
}

export type DataTableSort = { columnId: string; direction: "ascending" | "descending" }

type DataTableProps<Row> = {
  caption: string
  /** The first column names the row. */
  columns: readonly DataTableColumn<Row>[]
  rows: readonly Row[]
  getRowKey: (row: Row) => string
  emptyMessage: string
  /** The caller sorts the rows. The table only shows and requests the order. */
  sort?: DataTableSort
  onSortChange?: (sort: DataTableSort) => void
  className?: string
}

const SORT_ICONS = { ascending: ArrowUp, descending: ArrowDown }

function SortableHeader({
  header,
  direction,
  onToggle,
}: {
  header: string
  direction?: DataTableSort["direction"]
  onToggle: () => void
}) {
  const Icon = direction ? SORT_ICONS[direction] : ChevronsUpDown
  return (
    <button
      type="button"
      onClick={onToggle}
      className="relative inline-flex after:absolute after:inset-x-0 after:-inset-y-1 cursor-pointer items-center gap-1 rounded-sm hover:text-foreground"
    >
      {header}
      <Icon aria-hidden="true" className="size-3 shrink-0" />
    </button>
  )
}

function DataTable<Row>({
  caption,
  columns,
  rows,
  getRowKey,
  emptyMessage,
  sort,
  onSortChange,
  className,
}: DataTableProps<Row>) {
  const cellClass = (column: DataTableColumn<Row>) =>
    cn(
      "px-2 py-1.5 align-baseline first:pl-0 last:pr-0",
      column.numeric ? "text-right tabular-nums" : "text-left [overflow-wrap:anywhere]",
      column.wideOnly && "@max-sm:hidden"
    )

  return (
    <div data-slot="data-table" className={cn("@container w-full", className)}>
      <table className="w-full border-collapse text-xs">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b text-muted-foreground">
            {columns.map((column) => {
              const direction = sort?.columnId === column.id ? sort.direction : undefined
              return (
                <th
                  key={column.id}
                  scope="col"
                  aria-sort={direction}
                  className={cn(cellClass(column), "font-medium")}
                >
                  {column.sortable && onSortChange ? (
                    <SortableHeader
                      header={column.header}
                      direction={direction}
                      onToggle={() =>
                        onSortChange({
                          columnId: column.id,
                          direction: direction === "descending" ? "ascending" : "descending",
                        })
                      }
                    />
                  ) : (
                    column.header
                  )}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="py-6 text-center text-muted-foreground">
                {emptyMessage}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={getRowKey(row)} className="border-b last:border-b-0">
                {columns.map((column, index) => {
                  const content = column.cell(row) ?? (
                    <span className="text-muted-foreground">No data</span>
                  )
                  return index === 0 ? (
                    <th
                      key={column.id}
                      scope="row"
                      className={cn(cellClass(column), "font-medium")}
                    >
                      {content}
                    </th>
                  ) : (
                    <td key={column.id} className={cellClass(column)}>
                      {content}
                    </td>
                  )
                })}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  )
}

export { DataTable }

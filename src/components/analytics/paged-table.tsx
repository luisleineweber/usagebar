import { useState } from "react"

import { Button } from "@/components/ui/button"
import { DataTable, type DataTableColumn } from "@/components/ui/data-table"

type PagedTableProps<Row> = {
  caption: string
  columns: readonly DataTableColumn<Row>[]
  rows: readonly Row[]
  getRowKey: (row: Row) => string
  emptyMessage: string
  initialRows?: number
}

const PAGE = 50

/** Renders a bounded number of rows, so a long session list does not build thousands of nodes. */
export function PagedTable<Row>({ rows, initialRows = 8, ...table }: PagedTableProps<Row>) {
  const [limit, setLimit] = useState(initialRows)
  const hidden = rows.length - limit
  return (
    <div>
      <DataTable {...table} rows={rows.slice(0, limit)} />
      {hidden > 0 ? (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="mt-1"
          onClick={() => setLimit(limit + PAGE)}
        >
          Show {Math.min(hidden, PAGE)} more of {rows.length}
        </Button>
      ) : null}
    </div>
  )
}

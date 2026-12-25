# Analytics view

`AnalyticsView` in `src/components/analytics` shows the reports of the Rust analytics engine. It is a desktop view for a window of its own. It also works at tray width, where the columns stack and tables keep only the selected measure.

`src/pages/workspace/analytics.tsx` shows it in the workspace window. The data comes from the `get_usage_analytics` command.

## Data flow

1. The caller holds one `AnalyticsQuery`: period, provider, model and project.
2. Rust runs the queries for it and returns `AnalyticsData`. The types are in `src/lib/usage-analytics.ts`.
3. The view shows the reports. Each filter, date range and drill-down calls `onQueryChange`. The caller then runs the new query.
4. After a failed query, the last reports stay, and the filters return to the query of those reports.

Rust owns every total. The view only sorts groups, puts day groups on a calendar and formats values. The one calculation is the percentage change between two totals.

## Questions and sources

| Section                          | Report                                                      |
| -------------------------------- | ----------------------------------------------------------- |
| How much did I use?              | `byDay` for the selected range                              |
| Where does the usage go?         | `byProvider`, `byModel`, `byProject` for the selected range |
| When am I most active?           | `activity`, last 90 days by day                             |
| Am I using more than before?     | `comparisons`, pairs of reports by day                      |
| How was last week?               | `weeklyRecap`                                               |
| How often did I reach my limits? | `limits`, quota cycles per window and provider instance     |
| Which sessions used the most?    | `bySession` for the selected range                          |

## Rules for values

- A known zero, an unknown value, a day without a record and a day that is still to come have different text and marks.
- A null group key is "Not assigned". For days, the amount is stated below the chart, because no bar can show it.
- When `overlappingLocalRows` is above zero, every section that uses the report says that its totals may be too low.
- When `crossesBoundary` is true, the section says that its totals may include usage from outside the dates.
- `costUsd` is "Est. API cost". `chargedCostUsd` is "Charged". The view never subtracts them.
- The percentage change appears only when the current period is finished, both values are known and the base is not zero.

## What the reports cannot answer

- **Hour by weekday:** the engine groups by hour or by weekday, not by both. The heatmap is a calendar of days.
- **Session times and titles:** a session group has only an ID and totals. The user can open one day to see its sessions.
- **Top model or provider of last week:** the recap has only day groups.
- **Never reached a limit:** no observation is not proof, so the view says "Not observed".

## Charts

`BarChart` and `ActivityHeatmap` follow the hand-written SVG approach of `UsageReport` and add no dependency. Each chart is one tab stop with slider semantics. Arrow keys, Home and End move between days, and Escape closes the tooltip. The bar chart draws one path per series, so a range of several years stays small. Each chart has a table with exact values, built when the user opens it.

## History page in the tray

The tray keeps `UsageReport` on its History page, because the analytics view does not replace these parts:

- the periods "This week" and "This month",
- the editor for model prices, and costs that use those prices,
- the names of the data sources.

The History page has a button that opens the analytics view.
